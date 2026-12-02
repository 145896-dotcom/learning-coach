// 双轨掌握度：独立轨只吃“按时、非提前、已锁定”的复测证据；支架轨吃训练首答与订正证据。
// 用简化 Elo/BKT：p = sigmoid(theta - b)，theta += lr * (score - p)，两轨分开维护。
// 快照表 mastery 由事件全量重放得到，改判/重复导入都幂等。

import { nowIso } from '../db.mjs';
import { assess } from './checker.mjs';

export const MASTERY = {
  learningRate: 0.4,
  thetaMin: -4,
  thetaMax: 4,
  independentMinEvidence: 3,
  masteredTheta: 0,
  smallSample: 5,
};

export function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}

/** 题的难度 b：教师按 1..5 录入，存 -1..1；默认 0。 */
export function difficultyFromWeight(weight) {
  const n = Number(weight) || 0;
  if (n >= 1 && n <= 5) return ((n - 3) / 2);
  return Math.max(-1, Math.min(1, n));
}

export function kpsForExercise(db, exerciseId) {
  return db.prepare(`
    SELECT k.id AS kp_id, k.name, k.course_id, ek.rubric_key, ek.weight
    FROM exercise_kc ek JOIN knowledge_points k ON k.id = ek.kp_id
    WHERE ek.exercise_id = ?
    ORDER BY k.sort_order, k.id
  `).all(exerciseId);
}

function stepTheta(theta, score, difficulty) {
  const p = sigmoid(theta - difficulty);
  const next = theta + MASTERY.learningRate * (score - p);
  return Math.max(MASTERY.thetaMin, Math.min(MASTERY.thetaMax, next));
}

/** 从事件全量重放，重算某个 (learner, kp) 的快照。 */
export function recomputeMastery(db, learnerId, kpId) {
  const events = db.prepare('SELECT kind, score FROM mastery_events WHERE learner_id = ? AND kp_id = ? ORDER BY id')
    .all(learnerId, kpId);
  let independentTheta = 0;
  let scaffoldTheta = 0;
  let independentCount = 0;
  let scaffoldCount = 0;
  let lastEventAt = null;
  const exerciseKc = db.prepare(`
    SELECT ek.weight FROM mastery_events e
    JOIN attempts a ON a.id = e.attempt_id
    JOIN exercise_kc ek ON ek.exercise_id = a.exercise_id AND ek.kp_id = e.kp_id
    WHERE e.learner_id = ? AND e.kp_id = ? AND e.kind = ?
    ORDER BY e.id
  `);
  for (const kind of ['independent', 'scaffolded']) {
    let theta = 0;
    let count = 0;
    const difficulties = exerciseKc.all(learnerId, kpId, kind).map((row) => difficultyFromWeight(row.weight));
    const kindEvents = events.filter((e) => e.kind === kind);
    for (let i = 0; i < kindEvents.length; i += 1) {
      theta = stepTheta(theta, kindEvents[i].score, difficulties[i] ?? 0);
      count += 1;
    }
    if (kind === 'independent') { independentTheta = theta; independentCount = count; } else { scaffoldTheta = theta; scaffoldCount = count; }
  }
  const lastRow = db.prepare("SELECT MAX(created_at) AS at FROM mastery_events WHERE learner_id = ? AND kp_id = ?").get(learnerId, kpId);
  lastEventAt = lastRow?.at || null;
  const mastered = independentCount >= MASTERY.independentMinEvidence && independentTheta >= MASTERY.masteredTheta ? 1 : 0;
  db.prepare(`INSERT INTO mastery (learner_id, kp_id, independent_theta, scaffold_theta, independent_count, scaffold_count,
              independently_mastered, last_event_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(learner_id, kp_id) DO UPDATE SET
                independent_theta = excluded.independent_theta,
                scaffold_theta = excluded.scaffold_theta,
                independent_count = excluded.independent_count,
                scaffold_count = excluded.scaffold_count,
                independently_mastered = excluded.independently_mastered,
                last_event_at = excluded.last_event_at,
                updated_at = excluded.updated_at`)
    .run(learnerId, kpId, independentTheta, scaffoldTheta, independentCount, scaffoldCount, mastered, lastEventAt, nowIso());
  return { learnerId, kpId, independentTheta, scaffoldTheta, independentCount, scaffoldCount, mastered: Boolean(mastered) };
}

function upsertEvent(db, { learnerId, kpId, attemptId, kind, score }) {
  db.prepare(`INSERT INTO mastery_events (learner_id, kp_id, attempt_id, kind, score, created_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(attempt_id, kp_id, kind) DO UPDATE SET score = excluded.score`)
    .run(learnerId, kpId, attemptId, kind, score === 1 ? 1 : 0, nowIso());
}

/**
 * 记录一次训练证据（首答或订正）。
 * @param {object} db
 * @param {number} attemptId
 * @param {number|null} score 1=可核对项满足，0=未满足；不传则现场用判定器重算
 */
export function recordScaffoldedEvidence(db, attemptId, score = null) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  if (!attempt || !['first', 'correction'].includes(attempt.stage)) return { recorded: 0 };
  let value = score;
  if (value === null || value === undefined) {
    const exercise = db.prepare('SELECT kind, checker_json FROM exercises WHERE id = ?').get(attempt.exercise_id);
    if (!exercise) return { recorded: 0 };
    try {
      const checker = JSON.parse(exercise.checker_json || '{}');
      const assessment = assess({ checker, kind: exercise.kind }, attempt.body);
      value = assessment.verdict === 'accept' ? 1 : 0;
    } catch {
      value = 0;
    }
  }
  const kps = kpsForExercise(db, attempt.exercise_id);
  for (const kp of kps) {
    upsertEvent(db, { learnerId: attempt.learner_id, kpId: kp.kp_id, attemptId: attempt.id, kind: 'scaffolded', score: value });
    recomputeMastery(db, attempt.learner_id, kp.kp_id);
  }
  return { recorded: kps.length };
}

/** 记录一次复测独立证据；提前／迟测／未锁定／判分未出结果时什么都不做。 */
export function recordIndependentEvidence(db, attemptId) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  if (!attempt || attempt.stage !== 'retest_first') return { recorded: 0 };
  // 独立轨只吃“按时、非提前、非迟测”的复测证据
  if (attempt.early || Number(attempt.late) === 1) return { recorded: 0 };
  const score = db.prepare('SELECT * FROM scores WHERE attempt_id = ?').get(attemptId);
  if (!score || !score.locked_at || !['pass', 'fail'].includes(score.verdict)) return { recorded: 0 };
  const kps = kpsForExercise(db, attempt.exercise_id);
  let recorded = 0;
  for (const kp of kps) {
    const itemValue = kp.rubric_key ? score[kp.rubric_key] : null;
    const value = (itemValue === 0 || itemValue === 1) ? itemValue : (score.verdict === 'pass' ? 1 : 0);
    upsertEvent(db, { learnerId: attempt.learner_id, kpId: kp.kp_id, attemptId: attempt.id, kind: 'independent', score: value });
    recomputeMastery(db, attempt.learner_id, kp.kp_id);
    recorded += 1;
  }
  return { recorded };
}

function masteryState(row) {
  if (!row || (row.independent_count || 0) < MASTERY.independentMinEvidence) return 'insufficient';
  return (row.independent_theta || 0) >= MASTERY.masteredTheta ? 'mastered' : 'learning';
}

function scorePct(theta) {
  return Math.round(sigmoid(theta || 0) * 1000) / 10;
}

/** 选一道“该知识点下还没做过”的训练题，作为推荐下一题。 */
export function recommendExercise(db, learnerId, courseCode, kpIds) {
  const kps = kpIds.length
    ? kpIds
    : db.prepare('SELECT id FROM knowledge_points WHERE course_id = ? ORDER BY sort_order').all(courseCode).map((row) => row.id);
  const picked = [];
  for (const kpId of kps) {
    const row = db.prepare(`
      SELECT e.id, e.code, e.title, k.name AS kp_name, k.id AS kp_id
      FROM knowledge_points k
      JOIN exercise_kc ek ON ek.kp_id = k.id
      JOIN exercises e ON e.id = ek.exercise_id
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE k.id = ? AND p.status = 'published' AND e.role = 'training'
        AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
      ORDER BY e.sort_order, e.id
      LIMIT 1
    `).get(kpId, learnerId);
    if (row) picked.push(row);
  }
  const masteryByKp = new Map(
    db.prepare(`SELECT m.kp_id, m.independent_theta, m.independent_count FROM mastery m WHERE m.learner_id = ?
                AND m.kp_id IN (${kps.map(() => '?').join(',') || 'NULL'})`).all(learnerId, ...kps)
      .map((row) => [row.kp_id, row]),
  );
  picked.sort((a, b) => {
    const ma = masteryByKp.get(a.kp_id)?.independent_theta ?? -4;
    const mb = masteryByKp.get(b.kp_id)?.independent_theta ?? -4;
    return ma - mb;
  });
  const best = picked[0];
  if (!best) return null;
  const row = masteryByKp.get(best.kp_id);
  const state = masteryState(row ? { independent_count: row.independent_count, independent_theta: row.independent_theta } : null);
  return {
    exerciseId: best.id,
    code: best.code,
    title: best.title,
    kpId: best.kp_id,
    kpName: best.kp_name,
    reason: state === 'insufficient' ? '这个知识点还没有独立复测证据，先做一道没做过的题' : '这个知识点目前最需要补强',
  };
}

/** 学生端：单课程掌握度详情。 */
export function studentMasteryDetail(db, learnerId, courseCode) {
  const kps = db.prepare('SELECT * FROM knowledge_points WHERE course_id = ? ORDER BY sort_order, id').all(courseCode);
  if (!kps.length) return { available: false, reason: '这门课的知识点还没整理，暂时只显示做题记录。', kps: [], recommend: null };
  const masteryRows = db.prepare(`
    SELECT m.* FROM mastery m JOIN knowledge_points k ON k.id = m.kp_id
    WHERE m.learner_id = ? AND k.course_id = ?
  `).all(learnerId, courseCode);
  const byKp = new Map(masteryRows.map((row) => [row.kp_id, row]));
  const latestEvidence = db.prepare(`
    SELECT kp_id, kind, score, stage FROM (
      SELECT m.kp_id, m.kind, m.score, a.stage,
             ROW_NUMBER() OVER (PARTITION BY m.kp_id, m.kind ORDER BY a.created_at DESC, a.id DESC) AS recency
      FROM mastery_events m
      JOIN attempts a ON a.id = m.attempt_id
      JOIN knowledge_points k ON k.id = m.kp_id
      WHERE m.learner_id = ? AND k.course_id = ?
    ) WHERE recency = 1
  `).all(learnerId, courseCode);
  const latestByKpAndKind = new Map(latestEvidence.map(({ kp_id, kind, score, stage }) => [`${kp_id}:${kind}`, { score, stage }]));
  const nextExStmt = db.prepare(`
    SELECT e.id FROM exercise_kc ek
    JOIN exercises e ON e.id = ek.exercise_id
    JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE ek.kp_id = ? AND p.status = 'published' AND e.role = 'training'
      AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
    ORDER BY e.sort_order, e.id LIMIT 1
  `);
  const items = kps.map((kp) => {
    const row = byKp.get(kp.id) || null;
    const independentCount = row?.independent_count || 0;
    const scaffoldCount = row?.scaffold_count || 0;
    const nextEx = nextExStmt.get(kp.id, learnerId);
    return {
      id: kp.id,
      code: kp.code,
      name: kp.name,
      source: kp.source,
      nextExerciseId: nextEx?.id || null,
      independent: {
        state: masteryState(row),
        latest: latestByKpAndKind.get(`${kp.id}:independent`) ?? null,
        // 没有证据时不显示“50%”这种看起来像结论的数字
        scorePct: independentCount > 0 ? scorePct(row.independent_theta) : null,
        evidenceCount: independentCount,
      },
      scaffold: {
        latest: latestByKpAndKind.get(`${kp.id}:scaffolded`) ?? null,
        scorePct: scaffoldCount > 0 ? scorePct(row.scaffold_theta) : null,
        evidenceCount: scaffoldCount,
      },
    };
  });
  const recommend = recommendExercise(db, learnerId, courseCode, kps.map((kp) => kp.id));
  return {
    available: true,
    masteredCount: items.filter((item) => item.independent.state === 'mastered').length,
    kpCount: items.length,
    independentMinEvidence: MASTERY.independentMinEvidence,
    kps: items,
    recommend,
  };
}

/** 学生端：跨课程掌握度概览（导航角标 / 课程选择用）。 */
export function studentMasteryOverview(db, learnerId) {
  const courses = db.prepare('SELECT code, name FROM courses ORDER BY sort_order').all();
  return courses.map((course) => {
    const kpCount = db.prepare('SELECT COUNT(*) AS n FROM knowledge_points WHERE course_id = ?').get(course.code).n;
    const row = db.prepare(`
      SELECT COUNT(*) AS withEvidence,
             SUM(CASE WHEN m.independently_mastered = 1 THEN 1 ELSE 0 END) AS mastered,
             SUM(m.independent_count) AS independentEvidence,
             SUM(m.scaffold_count) AS scaffoldEvidence
      FROM mastery m JOIN knowledge_points k ON k.id = m.kp_id
      WHERE m.learner_id = ? AND k.course_id = ?
    `).get(learnerId, course.code) || {};
    return {
      code: course.code,
      name: course.name,
      kpCount,
      masteredCount: Number(row.mastered) || 0,
      evidenceCount: (Number(row.independentEvidence) || 0) + (Number(row.scaffoldEvidence) || 0),
      configured: kpCount > 0,
    };
  });
}

/** 教师端：班级掌握度聚合（小样本只给计数，不给百分比）。 */
export function teacherMastery(db, courseCode) {
  const kps = db.prepare('SELECT * FROM knowledge_points WHERE course_id = ? ORDER BY sort_order, id').all(courseCode);
  const learnerGroup = new Map();
  for (const row of db.prepare(`
    SELECT l.id, p.group_code FROM learners l
    LEFT JOIN participants p ON p.id = l.participant_id
  `).all()) {
    learnerGroup.set(row.id, row.group_code || null);
  }
  const rows = db.prepare(`
    SELECT m.* FROM mastery m JOIN knowledge_points k ON k.id = m.kp_id WHERE k.course_id = ?
  `).all(courseCode);
  const byKp = new Map();
  for (const row of rows) {
    if (!byKp.has(row.kp_id)) {
      byKp.set(row.kp_id, { learners: 0, independentEvidence: 0, scaffoldEvidence: 0, thetaSum: 0, thetaCount: 0, mastered: 0, groups: { coach: { learners: 0, mastered: 0 }, commentary: { learners: 0, mastered: 0 } } });
    }
    const agg = byKp.get(row.kp_id);
    agg.learners += 1;
    agg.independentEvidence += row.independent_count || 0;
    agg.scaffoldEvidence += row.scaffold_count || 0;
    if ((row.independent_count || 0) > 0) {
      agg.thetaSum += row.independent_theta || 0;
      agg.thetaCount += 1;
    }
    if (row.independently_mastered) agg.mastered += 1;
    const group = learnerGroup.get(row.learner_id);
    if (group === 'coach' || group === 'commentary') {
      agg.groups[group].learners += 1;
      if (row.independently_mastered) agg.groups[group].mastered += 1;
    }
  }
  const items = kps.map((kp) => {
    const agg = byKp.get(kp.id) || { learners: 0, independentEvidence: 0, scaffoldEvidence: 0, thetaSum: 0, thetaCount: 0, mastered: 0, groups: { coach: { learners: 0, mastered: 0 }, commentary: { learners: 0, mastered: 0 } } };
    const enoughSample = agg.learners >= MASTERY.smallSample;
    return {
      id: kp.id,
      code: kp.code,
      name: kp.name,
      source: kp.source,
      learners: agg.learners,
      independentEvidence: agg.independentEvidence,
      scaffoldEvidence: agg.scaffoldEvidence,
      mastered: agg.mastered,
      independentAvgPct: enoughSample && agg.thetaCount ? scorePct(agg.thetaSum / agg.thetaCount) : null,
      smallSample: !enoughSample,
      groups: agg.groups,
    };
  });
  const taggedExercises = db.prepare(`
    SELECT COUNT(DISTINCT ek.exercise_id) AS n FROM exercise_kc ek
    JOIN knowledge_points k ON k.id = ek.kp_id
    JOIN exercises e ON e.id = ek.exercise_id
    JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE k.course_id = ? AND p.status = 'published'
  `).get(courseCode).n;
  const totalExercises = db.prepare(`
    SELECT COUNT(*) AS n FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE p.status = 'published' AND p.course_id = ?
  `).get(courseCode).n;
  return {
    kps: items,
    coverage: {
      tagged: taggedExercises,
      total: totalExercises,
      ratio: totalExercises ? Math.round((taggedExercises / totalExercises) * 1000) / 1000 : 0,
    },
    smallSample: MASTERY.smallSample,
  };
}

/**
 * 教师改完某道题的知识点标签后，立即同步该题历史作答的证据：
 * - 删掉已取消标签产生的事件（只删这条题的事件，不动同知识点的其它题）；
 * - 为新增标签补记历史证据（首答/订正→支架；elegible 复测→独立）；
 * - 对所有受影响 (learner, kp) 做定向重算。
 * 返回受影响事件与重算数量，便于写审计。
 */
export function syncExerciseKcEvidence(db, exerciseId) {
  const kps = kpsForExercise(db, exerciseId);
  const kpIds = kps.map((kp) => kp.kp_id);
  const attempts = db.prepare('SELECT * FROM attempts WHERE exercise_id = ? ORDER BY id').all(exerciseId);
  const affected = new Set();
  let deletedEvents = 0;
  let recorded = 0;

  const recordPair = (event) => affected.add(String(event.learner_id) + ':' + String(event.kp_id));
  const deleteIndependent = db.prepare("DELETE FROM mastery_events WHERE attempt_id = ? AND kind = 'independent'");

  for (const attempt of attempts) {
    const existing = db.prepare('SELECT id, learner_id, kp_id FROM mastery_events WHERE attempt_id = ?').all(attempt.id);
    for (const event of existing) {
      if (!kpIds.includes(event.kp_id)) {
        db.prepare('DELETE FROM mastery_events WHERE id = ?').run(event.id);
        deletedEvents += 1;
        recordPair(event);
      }
    }
    if (attempt.stage === 'first' || attempt.stage === 'correction') {
      const result = recordScaffoldedEvidence(db, attempt.id);
      recorded += result.recorded;
    } else if (attempt.stage === 'retest_first') {
      if (attempt.early || Number(attempt.late) === 1) {
        const old = db.prepare("SELECT learner_id, kp_id FROM mastery_events WHERE attempt_id = ? AND kind = 'independent'").all(attempt.id);
        for (const event of old) recordPair(event);
        deletedEvents += deleteIndependent.run(attempt.id).changes;
      } else {
        const result = recordIndependentEvidence(db, attempt.id);
        recorded += result.recorded;
      }
    }
    for (const kpId of kpIds) affected.add(String(attempt.learner_id) + ':' + String(kpId));
  }

  for (const key of affected) {
    const parts = key.split(':');
    recomputeMastery(db, Number(parts[0]), Number(parts[1]));
  }
  return { attempts: attempts.length, kps: kpIds.length, recomputed: affected.size, deletedEvents, recorded };
}
