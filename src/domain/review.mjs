// F2 错题本＋简化 FSRS 间隔复习。
//
// 设计：
// - 每个 (learner, kp) 一条复习项，错题按知识点聚合；源题记录最近一次失败题。
// - 复习不能重做“已首答过的题”（首答不可覆盖），所以到期后从同知识点里挑一道**没做过**的训练题
//   （优先 pair_code 兄弟题）；题池耗尽时把该项标 blocked，顺延 7 天，不阻塞其它复习。
// - 间隔阶梯 1/3/7/14/30 天；rating 1（又错）重置到 1 天并记 lapse。
// - 复习仍走现有“首答→追问→订正”流程：attempts.review_item_id 关联，训练统计里要排除它。

import { nowIso } from '../db.mjs';
import { kpsForExercise } from './mastery.mjs';

export const REVIEW_INTERVALS = [1, 3, 7, 14, 30];
export const REVIEW_BLOCK_DAYS = 7;

function addDays(iso, days) {
  return new Date(new Date(iso).getTime() + days * 24 * 3600 * 1000).toISOString();
}

/** 纯函数：根据当前稳定度与评分计算下一次间隔（供测试直接调用）。 */
export function scheduleReview({ stability = 0, difficulty = 0.3, rating = 3 } = {}) {
  const safeRating = [1, 2, 3, 4].includes(Number(rating)) ? Number(rating) : 3;
  let nextStability = Math.max(0, Math.min(REVIEW_INTERVALS.length - 1, Number(stability) || 0));
  let lapses = 0;
  if (safeRating === 1) {
    nextStability = 0;
    lapses = 1;
  } else if (safeRating === 2) {
    nextStability = Math.max(0, nextStability);
  } else if (safeRating === 3) {
    nextStability = Math.min(REVIEW_INTERVALS.length - 1, nextStability + 1);
  } else {
    nextStability = Math.min(REVIEW_INTERVALS.length - 1, nextStability + 2);
  }
  const base = REVIEW_INTERVALS[nextStability];
  const factor = safeRating === 2 ? 0.7 : safeRating === 4 ? 1.3 : 1;
  const intervalDays = Math.max(1, Math.round(base * factor));
  const nextDifficulty = Math.round(Math.max(0.1, Math.min(1, (Number(difficulty) || 0.3) + (safeRating === 1 ? 0.15 : safeRating === 2 ? 0.05 : safeRating === 4 ? -0.05 : -0.01))) * 100) / 100;
  return { stability: nextStability, difficulty: nextDifficulty, intervalDays, lapses };
}

/** 给一次训练失败（或提示后才订正）挂复习项。已有项只更新源题，不重置到期日；若为高自信错题（hyperCorrection），立即进入今日优先复习。 */
export function ensureReviewItems(db, { learnerId, exerciseId, reason = 'wrong', hyperCorrection = false } = {}) {
  const kps = kpsForExercise(db, exerciseId);
  if (!kps.length) return 0;
  const now = nowIso();
  const dueAt = hyperCorrection ? now : addDays(now, REVIEW_INTERVALS[0]);
  const initDifficulty = hyperCorrection ? 0.55 : 0.3;
  let created = 0;
  for (const kp of kps) {
    const existing = db.prepare('SELECT * FROM review_items WHERE learner_id = ? AND kp_id = ?').get(learnerId, kp.kp_id);
    if (existing) {
      if (hyperCorrection && existing.state !== 'paused') {
        const nextDiff = Math.max(Number(existing.difficulty || 0.3), initDifficulty);
        db.prepare("UPDATE review_items SET source_exercise_id = ?, difficulty = ?, due_at = CASE WHEN due_at > ? THEN ? ELSE due_at END, updated_at = ? WHERE id = ?")
          .run(exerciseId, nextDiff, now, now, now, existing.id);
      } else {
        db.prepare('UPDATE review_items SET source_exercise_id = ?, updated_at = ? WHERE id = ?').run(exerciseId, now, existing.id);
      }
      continue;
    }
    db.prepare(`INSERT INTO review_items (learner_id, kp_id, source_exercise_id, due_at, stability, difficulty, reps, lapses, state, created_at, updated_at)
                VALUES (?, ?, ?, ?, 0, ?, 0, 0, 'due', ?, ?)`)
      .run(learnerId, kp.kp_id, exerciseId, dueAt, initDifficulty, now, now);
    created += 1;
  }
  return created;
}

/** 按知识点直接建立或刷新复习项（用于“问自己的题”归档沉淀为间隔复习卡）。 */
export function ensureReviewItemByKp(db, { learnerId, kpId, days = REVIEW_INTERVALS[0] } = {}) {
  const kp = db.prepare('SELECT id FROM knowledge_points WHERE id = ?').get(Number(kpId));
  if (!kp) return { ok: false, reason: '知识点不存在' };
  const now = nowIso();
  const dueAt = addDays(now, Math.max(0, Number(days) || 0));
  const existing = db.prepare('SELECT * FROM review_items WHERE learner_id = ? AND kp_id = ?').get(learnerId, kp.id);
  if (existing) {
    if (existing.state === 'blocked' || existing.state === 'paused') {
      db.prepare("UPDATE review_items SET state = 'due', due_at = ?, updated_at = ? WHERE id = ?").run(dueAt, now, existing.id);
      return { ok: true, id: existing.id, created: false, dueAt };
    }
    if (existing.state === 'due' && existing.due_at > dueAt) {
      db.prepare('UPDATE review_items SET due_at = ?, updated_at = ? WHERE id = ?').run(dueAt, now, existing.id);
      return { ok: true, id: existing.id, created: false, dueAt };
    }
    db.prepare('UPDATE review_items SET updated_at = ? WHERE id = ?').run(now, existing.id);
    return { ok: true, id: existing.id, created: false, dueAt: existing.due_at };
  }
  const info = db.prepare(`INSERT INTO review_items (learner_id, kp_id, source_exercise_id, due_at, stability, difficulty, reps, lapses, state, created_at, updated_at)
                           VALUES (?, ?, NULL, ?, 0, 0.35, 0, 0, 'due', ?, ?)`)
    .run(learnerId, kp.id, dueAt, now, now);
  return { ok: true, id: Number(info.lastInsertRowid), created: true, dueAt };
}

/** 将处于 blocked 且确实已有未做新题的复习项唤醒回 due（避免发布题包后虚假唤醒导致学生点击撞 409）。 */
export function unblockReviewItemsForKp(db, { kpId = null, courseCode = null } = {}) {
  const now = nowIso();
  const candidates = kpId
    ? db.prepare("SELECT id, learner_id, kp_id, source_exercise_id FROM review_items WHERE kp_id = ? AND state = 'blocked'").all(Number(kpId))
    : courseCode
      ? db.prepare(`
        SELECT id, learner_id, kp_id, source_exercise_id FROM review_items
        WHERE state = 'blocked' AND kp_id IN (SELECT id FROM knowledge_points WHERE course_id = ?)
      `).all(courseCode)
      : [];
  let unblocked = 0;
  for (const row of candidates) {
    const ex = chooseReviewExercise(db, { learnerId: row.learner_id, kpId: row.kp_id, sourceExerciseId: row.source_exercise_id });
    if (!ex) continue;
    db.prepare("UPDATE review_items SET state = 'due', due_at = ?, updated_at = ? WHERE id = ?")
      .run(now, now, row.id);
    unblocked += 1;
  }
  return unblocked;
}

/** 选一道同知识点、该学生还没做过首答的训练题（优先 pair_code 兄弟题）。 */
export function chooseReviewExercise(db, { learnerId, kpId, sourceExerciseId = null }) {
  const source = sourceExerciseId
    ? db.prepare('SELECT pair_code FROM exercises WHERE id = ?').get(sourceExerciseId)
    : null;
  if (source?.pair_code) {
    const sibling = db.prepare(`
      SELECT e.id, e.code, e.title FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
      JOIN exercise_kc ek ON ek.exercise_id = e.id
      WHERE p.status = 'published' AND e.role = 'training' AND ek.kp_id = ? AND e.pair_code = ?
        AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
      ORDER BY e.sort_order, e.id LIMIT 1
    `).get(kpId, source.pair_code, learnerId);
    if (sibling) return sibling;
  }
  return db.prepare(`
    SELECT e.id, e.code, e.title FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
    JOIN exercise_kc ek ON ek.exercise_id = e.id
    WHERE p.status = 'published' AND e.role = 'training' AND ek.kp_id = ?
      AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
    ORDER BY e.sort_order, e.id LIMIT 1
  `).get(kpId, learnerId) || null;
}

/**
 * 开始一次复习：选目标题、置 in_progress。
 * @returns {{ok:boolean, reason?:string, item?:object, exercise?:object}}
 */
export function startReview(db, { learnerId, itemId, now = new Date() } = {}) {
  const item = db.prepare('SELECT * FROM review_items WHERE id = ? AND learner_id = ?').get(Number(itemId), learnerId);
  if (!item) return { ok: false, reason: '没有这条复习' };
  if (item.state === 'paused') return { ok: false, reason: '这条知识点复习已暂停' };
  const iso = now.toISOString();
  if (item.chosen_exercise_id) {
    const exercise = db.prepare(`
      SELECT e.id, e.code, e.title
      FROM exercises e
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE e.id = ? AND p.status = 'published' AND e.role = 'training'
        AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
    `).get(item.chosen_exercise_id, learnerId);
    if (exercise) {
      db.prepare("UPDATE review_items SET state = 'in_progress', started_at = ?, updated_at = ? WHERE id = ?").run(iso, iso, item.id);
      return { ok: true, item: db.prepare('SELECT * FROM review_items WHERE id = ?').get(item.id), exercise };
    }
    // 已选题目因跨入口首答或题包下架而失效：清空 chosen_exercise_id 并重选新题，杜绝死锁
    db.prepare('UPDATE review_items SET chosen_exercise_id = NULL, updated_at = ? WHERE id = ?').run(iso, item.id);
  }
  const exercise = chooseReviewExercise(db, { learnerId, kpId: item.kp_id, sourceExerciseId: item.source_exercise_id });
  if (!exercise) {
    db.prepare("UPDATE review_items SET chosen_exercise_id = NULL, state = 'blocked', due_at = ?, updated_at = ? WHERE id = ?")
      .run(addDays(iso, REVIEW_BLOCK_DAYS), iso, item.id);
    return { ok: false, reason: '这个知识点暂时没有没做过的题，已顺延 7 天，等教师补充题目', blocked: true };
  }
  db.prepare("UPDATE review_items SET chosen_exercise_id = ?, state = 'in_progress', started_at = ?, updated_at = ? WHERE id = ?")
    .run(exercise.id, iso, iso, item.id);
  return { ok: true, item: db.prepare('SELECT * FROM review_items WHERE id = ?').get(item.id), exercise };
}

/** 跨入口（课程题单 / 限时自测）首次作答命中正在进行的复习题时，自动结案对应复习项，防止死锁。 */
export function completeMatchingInProgressReview(db, { learnerId, exerciseId, attemptId, verdict } = {}) {
  const hit = db.prepare(`
    SELECT id FROM review_items
    WHERE learner_id = ? AND state = 'in_progress' AND chosen_exercise_id = ?
    LIMIT 1
  `).get(learnerId, exerciseId);
  if (!hit) return null;
  db.prepare('UPDATE attempts SET review_item_id = ? WHERE id = ? AND review_item_id IS NULL').run(hit.id, attemptId);
  return completeReviewFromAttempt(db, { attemptId, verdict });
}

/** 复习作答提交后更新间隔并留日志。 */
export function completeReviewFromAttempt(db, { attemptId, verdict, hintCount = 0 } = {}) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  if (!attempt?.review_item_id) return { updated: false };
  const item = db.prepare('SELECT * FROM review_items WHERE id = ?').get(attempt.review_item_id);
  if (!item) return { updated: false };
  const rating = verdict !== 'accept' ? 1 : hintCount > 0 ? 2 : 3;
  const next = scheduleReview({ stability: item.stability, difficulty: item.difficulty, rating });
  const iso = nowIso();
  const dueAt = addDays(iso, next.intervalDays);
  db.prepare(`UPDATE review_items SET stability = ?, difficulty = ?, reps = reps + 1, lapses = lapses + ?,
              due_at = ?, chosen_exercise_id = NULL, state = 'due', started_at = NULL, last_review_at = ?, updated_at = ? WHERE id = ?`)
    .run(next.stability, next.difficulty, next.lapses, dueAt, iso, iso, item.id);
  db.prepare(`INSERT INTO review_logs (review_item_id, attempt_id, rating, interval_days, due_at_after, created_at)
              VALUES (?, ?, ?, ?, ?, ?)`)
    .run(item.id, attemptId, rating, next.intervalDays, dueAt, iso);
  return { updated: true, rating, dueAt, intervalDays: next.intervalDays };
}

export function setReviewPaused(db, { learnerId, itemId, paused = true } = {}) {
  const item = db.prepare('SELECT * FROM review_items WHERE id = ? AND learner_id = ?').get(Number(itemId), learnerId);
  if (!item) return { ok: false, reason: '没有这条复习' };
  const iso = nowIso();
  if (paused) {
    db.prepare("UPDATE review_items SET state = 'paused', chosen_exercise_id = NULL, updated_at = ? WHERE id = ?").run(iso, item.id);
  } else {
    db.prepare("UPDATE review_items SET state = 'due', due_at = ?, updated_at = ? WHERE id = ?").run(iso, iso, item.id);
  }
  return { ok: true, paused: Boolean(paused) };
}

/** 学生复习队列：到期项 + 近期到期数量。 */
export function studentReviewQueue(db, learnerId, now = new Date()) {
  const iso = now.toISOString();
  const rows = db.prepare(`
    SELECT r.*, k.name AS kp_name, k.course_id, c.name AS course_name,
           e.code AS source_code, e.title AS source_title
    FROM review_items r
    JOIN knowledge_points k ON k.id = r.kp_id
    JOIN courses c ON c.code = k.course_id
    LEFT JOIN exercises e ON e.id = r.source_exercise_id
    WHERE r.learner_id = ?
    ORDER BY r.state = 'paused', r.due_at, r.id
  `).all(learnerId);
  // 自动唤醒与失效清理：blocked 有新题时唤醒；in_progress 若所绑旧版题已下架或已被首答则清理指针
  for (const row of rows) {
    if (row.state === 'blocked') {
      const candidate = chooseReviewExercise(db, { learnerId, kpId: row.kp_id, sourceExerciseId: row.source_exercise_id });
      if (candidate) {
        const nextDue = row.due_at > iso ? iso : row.due_at;
        db.prepare("UPDATE review_items SET state = 'due', due_at = ?, updated_at = ? WHERE id = ?").run(nextDue, iso, row.id);
        row.state = 'due';
        row.due_at = nextDue;
      }
    } else if (row.state === 'in_progress' && row.chosen_exercise_id) {
      const stillValid = db.prepare(`
        SELECT 1 AS ok FROM exercises e
        JOIN pack_versions p ON p.id = e.pack_version_id
        WHERE e.id = ? AND p.status = 'published' AND e.role = 'training'
          AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.learner_id = ? AND a.exercise_id = e.id AND a.stage = 'first')
      `).get(row.chosen_exercise_id, learnerId);
      if (!stillValid) {
        const nextDue = row.due_at > iso ? iso : row.due_at;
        db.prepare("UPDATE review_items SET chosen_exercise_id = NULL, state = 'due', due_at = ?, started_at = NULL, updated_at = ? WHERE id = ?")
          .run(nextDue, iso, row.id);
        row.chosen_exercise_id = null;
        row.state = 'due';
        row.due_at = nextDue;
      }
    }
  }
  const due = rows.filter((row) => row.state === 'in_progress' || (row.state === 'due' && row.due_at <= iso));
  const upcoming = rows.filter((row) => row.state === 'due' && row.due_at > iso);
  const paused = rows.filter((row) => row.state === 'paused');
  const blocked = rows.filter((row) => row.state === 'blocked');

  // 未来 14 天每日记忆复习负荷分布（统计全量活跃项，不受 upcoming 截断限制）
  const forecast14d = [];
  const bucketByDate = new Map();
  const baseUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let i = 0; i < 14; i += 1) {
    const date = new Date(baseUtcMs + i * 86400_000).toISOString().slice(0, 10);
    const entry = { date, label: i === 0 ? '今日' : i === 1 ? '明日' : date.slice(5), count: 0 };
    forecast14d.push(entry);
    bucketByDate.set(date, entry);
  }
  forecast14d[0].count = due.length;
  for (const row of upcoming) {
    const key = String(row.due_at || '').slice(0, 10);
    const bucket = bucketByDate.get(key);
    if (bucket) bucket.count += 1;
  }

  const shape = (row) => ({
    id: row.id,
    kpId: row.kp_id,
    kpName: row.kp_name,
    courseId: row.course_id,
    courseName: row.course_name,
    sourceCode: row.source_code,
    sourceTitle: row.source_title,
    dueAt: row.due_at,
    state: row.state,
    reps: row.reps,
    lapses: row.lapses,
    stability: row.stability,
    resumable: Boolean(row.chosen_exercise_id),
  });
  return {
    due: due.map(shape),
    upcoming: upcoming.slice(0, 20).map(shape),
    paused: paused.map(shape),
    blocked: blocked.slice(0, 20).map(shape),
    counts: { due: due.length, upcoming: upcoming.length, paused: paused.length, blocked: blocked.length },
    forecast14d,
  };
}

/** 教师：班级复习到期情况。 */
export function teacherReviewDue(db, courseCode, now = new Date()) {
  const iso = now.toISOString();
  const rows = db.prepare(`
    SELECT r.*, k.name AS kp_name, l.anon_code
    FROM review_items r
    JOIN knowledge_points k ON k.id = r.kp_id
    JOIN learners l ON l.id = r.learner_id
    WHERE k.course_id = ?
  `).all(courseCode);
  const due = rows.filter((row) => row.state === 'in_progress' || (row.state === 'due' && row.due_at <= iso));
  const upcoming = rows.filter((row) => row.state === 'due' && row.due_at > iso);
  const blocked = rows.filter((row) => row.state === 'blocked');
  const paused = rows.filter((row) => row.state === 'paused');
  const byKp = new Map();
  for (const row of due) byKp.set(row.kp_name, (byKp.get(row.kp_name) || 0) + 1);
  return {
    counts: { due: due.length, upcoming: upcoming.length, blocked: blocked.length, paused: paused.length },
    learnersDue: new Set(due.map((row) => row.learner_id)).size,
    byKp: [...byKp.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    blockedSample: blocked.slice(0, 10).map((row) => ({ learnerCode: row.anon_code, kpName: row.kp_name })),
  };
}
