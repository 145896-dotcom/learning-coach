// 旧数据 late 回填（可被 CLI 与测试复用）。
// 迁移新增 attempts.late 时，历史行默认是 0；其中有些提交其实发生在应测时刻之后。
// 按当前复测口径重新判定每条历史复测，只写 late 标记，不改判分。幂等。

import { nowIso } from '../db.mjs';
import { classifyRetest } from './retest.mjs';
import { config } from '../config.mjs';

export function backfillLate(db, { dryRun = false, configOverride = null } = {}) {
  const effective = configOverride || {
    delayHours: config.retestDelayHours,
    onTimeGraceHours: config.retestOnTimeGraceHours,
    lateHours: config.retestLateHours,
  };
  const rows = db.prepare(`
    SELECT a.id, a.created_at, a.late, a.participant_id, a.course_id,
           ps.training_end_at
    FROM attempts a
    LEFT JOIN pilot_sessions ps ON ps.participant_id = a.participant_id
    WHERE a.stage = 'retest_first'
    ORDER BY a.id
  `).all();

  const stats = { total: rows.length, onTime: 0, late: 0, early: 0, expired: 0, unknown: 0, updated: 0, already: 0 };
  const update = db.prepare('UPDATE attempts SET late = ? WHERE id = ?');
  if (!dryRun) db.exec('BEGIN');
  try {
    for (const row of rows) {
      if (!row.training_end_at) { stats.unknown += 1; continue; }
      const dueAt = new Date(new Date(row.training_end_at).getTime() + effective.delayHours * 3600 * 1000).toISOString();
      const timing = classifyRetest({
        submittedAt: row.created_at,
        dueAt,
        onTimeGraceHours: effective.onTimeGraceHours,
        lateHours: effective.lateHours,
      });
      if (timing.early) stats.early += 1;
      else if (timing.late) stats.late += 1;
      else if (timing.expired) stats.expired += 1;
      else stats.onTime += 1;

      const nextLate = timing.late ? 1 : 0;
      if (Number(row.late) === nextLate) { stats.already += 1; continue; }
      stats.updated += 1;
      if (!dryRun) update.run(nextLate, row.id);
    }
    if (!dryRun) db.exec('COMMIT');
  } catch (error) {
    if (!dryRun) db.exec('ROLLBACK');
    throw error;
  }
  stats.ranAt = nowIso();
  stats.config = effective;
  stats.dryRun = dryRun;
  return stats;
}
