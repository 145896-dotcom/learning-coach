// 学习闭环历史回填（可被 CLI 与测试复用）。
// 幂等：逐条 upsert attempt_metrics / mastery_events，再全量重放掌握度快照。

import { nowIso } from '../db.mjs';
import { assess } from './checker.mjs';
import { upsertAttemptMetrics } from './metrics.mjs';
import { recordScaffoldedEvidence, recordIndependentEvidence, recomputeMastery } from './mastery.mjs';
import { backfillLate } from './late-backfill.mjs';

function verdictOf(attempt) {
  try {
    const checker = JSON.parse(attempt.checker_json || '{}');
    return assess({ checker, kind: attempt.kind }, attempt.body)?.verdict ?? null;
  } catch {
    return null;
  }
}

/**
 * @returns {{metricsWritten:number, scaffoldEvents:number, independentEvents:number, skippedRetests:number, masteryRows:number, lateUpdated:number}}
 */
export function backfillLearning(db) {
  // 先按当前口径补旧数据的 late 标记，独立轨才不会把历史迟测当按时证据
  const lateStats = backfillLate(db);

  const attempts = db.prepare(`
    SELECT a.*, e.kind, e.checker_json
    FROM attempts a JOIN exercises e ON e.id = a.exercise_id
    WHERE a.stage IN ('first', 'correction', 'retest_first')
    ORDER BY a.id
  `).all();

  const turnCounts = new Map();
  for (const row of db.prepare(`
    SELECT attempt_id,
           SUM(CASE WHEN kind = 'hint' THEN 1 ELSE 0 END) AS hints,
           SUM(CASE WHEN kind IN ('feedback','question') THEN 1 ELSE 0 END) AS rounds
    FROM coach_turns GROUP BY attempt_id
  `).all()) {
    turnCounts.set(row.attempt_id, { hints: Number(row.hints) || 0, rounds: Math.max(0, (Number(row.rounds) || 0) - 1) });
  }

  const stats = { metricsWritten: 0, scaffoldEvents: 0, independentEvents: 0, skippedRetests: 0, masteryRows: 0, lateUpdated: lateStats.updated };
  const affectedPairs = new Set();
  db.exec('BEGIN');
  try {
    for (const attempt of attempts) {
      if (attempt.stage === 'first' || attempt.stage === 'correction') {
        const turns = turnCounts.get(attempt.id) || { hints: 0, rounds: 0 };
        const verdict = verdictOf(attempt);
        upsertAttemptMetrics(db, attempt.id, {
          verdict,
          findings: [],
          hintCount: turns.hints,
          rounds: turns.rounds,
          durationSec: null,
        });
        stats.metricsWritten += 1;
        const result = recordScaffoldedEvidence(db, attempt.id, verdict === 'accept' ? 1 : 0);
        stats.scaffoldEvents += result.recorded;
      } else {
        // 提前/迟测的旧事件必须清掉；按时且已锁定的才重新记独立证据
        if (attempt.early || Number(attempt.late) === 1) {
          const stale = db.prepare("SELECT learner_id, kp_id FROM mastery_events WHERE attempt_id = ? AND kind = 'independent'").all(attempt.id);
          for (const event of stale) {
            db.prepare('DELETE FROM mastery_events WHERE attempt_id = ? AND kp_id = ? AND kind = ?').run(attempt.id, event.kp_id, 'independent');
            affectedPairs.add(`${event.learner_id}:${event.kp_id}`);
          }
          stats.skippedRetests += 1;
          continue;
        }
        const result = recordIndependentEvidence(db, attempt.id);
        stats.independentEvents += result.recorded;
        if (!result.recorded) stats.skippedRetests += 1;
      }
    }

    // 精确清掉“该事件对应的题已不再挂这个知识点”的陈旧事件。
    // 注意不能按 (learner, kp) 整组删：同一知识点可能还挂着另外的题，那些事件仍然有效。
    const staleEvents = db.prepare(`
      SELECT me.id, me.learner_id, me.kp_id
      FROM mastery_events me
      JOIN attempts a ON a.id = me.attempt_id
      WHERE NOT EXISTS (
        SELECT 1 FROM exercise_kc ek WHERE ek.exercise_id = a.exercise_id AND ek.kp_id = me.kp_id
      )
    `).all();
    const deleteEvent = db.prepare('DELETE FROM mastery_events WHERE id = ?');
    for (const event of staleEvents) {
      deleteEvent.run(event.id);
      affectedPairs.add(`${event.learner_id}:${event.kp_id}`);
    }

    const pairs = db.prepare('SELECT DISTINCT learner_id, kp_id FROM mastery_events').all();
    for (const pair of pairs) recomputeMastery(db, pair.learner_id, pair.kp_id);
    for (const key of affectedPairs) {
      const [learnerId, kpId] = key.split(':').map(Number);
      recomputeMastery(db, learnerId, kpId);
    }
    db.prepare(`
      DELETE FROM mastery
      WHERE NOT EXISTS (
        SELECT 1 FROM mastery_events me WHERE me.learner_id = mastery.learner_id AND me.kp_id = mastery.kp_id
      )
    `).run();
    stats.staleEventsDeleted = staleEvents.length;
    stats.masteryRows = db.prepare('SELECT COUNT(*) AS n FROM mastery').get().n;
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  stats.ranAt = nowIso();
  return stats;
}
