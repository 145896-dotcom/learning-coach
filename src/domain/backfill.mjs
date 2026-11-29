// 学习闭环历史回填（可被 CLI 与测试复用）。
// 幂等：逐条 upsert attempt_metrics / mastery_events，再全量重放掌握度快照。

import { nowIso } from '../db.mjs';
import { assess } from './checker.mjs';
import { upsertAttemptMetrics } from './metrics.mjs';
import { recordScaffoldedEvidence, recordIndependentEvidence, recomputeMastery } from './mastery.mjs';

function verdictOf(attempt) {
  try {
    const checker = JSON.parse(attempt.checker_json || '{}');
    return assess({ checker, kind: attempt.kind }, attempt.body)?.verdict ?? null;
  } catch {
    return null;
  }
}

/**
 * @returns {{metricsWritten:number, scaffoldEvents:number, independentEvents:number, skippedRetests:number, masteryRows:number}}
 */
export function backfillLearning(db) {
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

  const stats = { metricsWritten: 0, scaffoldEvents: 0, independentEvents: 0, skippedRetests: 0, masteryRows: 0 };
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
        const result = recordIndependentEvidence(db, attempt.id);
        stats.independentEvents += result.recorded;
        if (!result.recorded) stats.skippedRetests += 1;
      }
    }

    // 清掉“题已不再挂知识点”的陈旧事件（例如教师取消了标签）
    const stalePairs = db.prepare(`
      SELECT DISTINCT me.learner_id, me.kp_id
      FROM mastery_events me
      JOIN attempts a ON a.id = me.attempt_id
      WHERE NOT EXISTS (SELECT 1 FROM exercise_kc ek WHERE ek.exercise_id = a.exercise_id)
    `).all();
    if (stalePairs.length) {
      const del = db.prepare('DELETE FROM mastery_events WHERE learner_id = ? AND kp_id = ?');
      for (const pair of stalePairs) del.run(pair.learner_id, pair.kp_id);
    }

    const pairs = db.prepare('SELECT DISTINCT learner_id, kp_id FROM mastery_events').all();
    for (const pair of pairs) recomputeMastery(db, pair.learner_id, pair.kp_id);
    db.prepare(`
      DELETE FROM mastery
      WHERE NOT EXISTS (
        SELECT 1 FROM mastery_events me WHERE me.learner_id = mastery.learner_id AND me.kp_id = mastery.kp_id
      )
    `).run();
    stats.masteryRows = db.prepare('SELECT COUNT(*) AS n FROM mastery').get().n;
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  stats.ranAt = nowIso();
  return stats;
}
