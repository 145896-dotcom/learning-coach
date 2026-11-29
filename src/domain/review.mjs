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

/** 给一次训练失败（或提示后才订正）挂复习项。已有项只更新源题，不重置到期日。 */
export function ensureReviewItems(db, { learnerId, exerciseId, reason = 'wrong' } = {}) {
  const kps = kpsForExercise(db, exerciseId);
  if (!kps.length) return 0;
  const now = nowIso();
  const dueAt = addDays(now, REVIEW_INTERVALS[0]);
  let created = 0;
  for (const kp of kps) {
    const existing = db.prepare('SELECT * FROM review_items WHERE learner_id = ? AND kp_id = ?').get(learnerId, kp.kp_id);
    if (existing) {
      db.prepare('UPDATE review_items SET source_exercise_id = ?, updated_at = ? WHERE id = ?').run(exerciseId, now, existing.id);
      continue;
    }
    db.prepare(`INSERT INTO review_items (learner_id, kp_id, source_exercise_id, due_at, stability, difficulty, reps, lapses, state, created_at, updated_at)
                VALUES (?, ?, ?, ?, 0, 0.3, 0, 0, 'due', ?, ?)`)
      .run(learnerId, kp.kp_id, exerciseId, dueAt, now, now);
    created += 1;
  }
  return created;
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
    const exercise = db.prepare('SELECT id, code, title FROM exercises WHERE id = ?').get(item.chosen_exercise_id);
    if (exercise) {
      db.prepare("UPDATE review_items SET state = 'in_progress', started_at = ?, updated_at = ? WHERE id = ?").run(iso, iso, item.id);
      return { ok: true, item, exercise };
    }
  }
  const exercise = chooseReviewExercise(db, { learnerId, kpId: item.kp_id, sourceExerciseId: item.source_exercise_id });
  if (!exercise) {
    db.prepare("UPDATE review_items SET state = 'blocked', due_at = ?, updated_at = ? WHERE id = ?")
      .run(addDays(iso, REVIEW_BLOCK_DAYS), iso, item.id);
    return { ok: false, reason: '这个知识点暂时没有没做过的题，已顺延 7 天，等教师补充题目', blocked: true };
  }
  db.prepare("UPDATE review_items SET chosen_exercise_id = ?, state = 'in_progress', started_at = ?, updated_at = ? WHERE id = ?")
    .run(exercise.id, iso, iso, item.id);
  return { ok: true, item: db.prepare('SELECT * FROM review_items WHERE id = ?').get(item.id), exercise };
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
  const due = rows.filter((row) => ['due', 'in_progress'].includes(row.state) && row.due_at <= iso);
  const upcoming = rows.filter((row) => row.state === 'due' && row.due_at > iso);
  const paused = rows.filter((row) => row.state === 'paused');
  const blocked = rows.filter((row) => row.state === 'blocked');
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
  const due = rows.filter((row) => ['due', 'in_progress'].includes(row.state) && row.due_at <= iso);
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
