// 训练卡点指标：把“首答判定、提示依赖、追问轮次、订正、耗时”聚合成教师能看懂的报表。
// 只聚合数字与判定，**不返回学生作答原文**；耗时来自前端计时，仅作参考。

import { nowIso } from '../db.mjs';
import { assess } from './checker.mjs';

export const MAX_DURATION_SEC = 7200;

/** 前端上报的耗时不可信，只做范围裁剪；非法值记 null。 */
export function clampDurationSec(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(Math.round(n), MAX_DURATION_SEC);
}

/** 写入/更新一次训练（首答或订正）的指标。按 attempt_id UPSERT，可重复调用。 */
export function upsertAttemptMetrics(db, attemptId, { verdict = null, findings = [], hintCount = 0, rounds = 0, durationSec = null } = {}) {
  db.prepare(`INSERT INTO attempt_metrics (attempt_id, verdict, findings_json, hint_count, rounds, duration_sec, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(attempt_id) DO UPDATE SET
                verdict = COALESCE(excluded.verdict, attempt_metrics.verdict),
                findings_json = CASE WHEN excluded.findings_json = '[]' THEN attempt_metrics.findings_json ELSE excluded.findings_json END,
                hint_count = MAX(attempt_metrics.hint_count, excluded.hint_count),
                rounds = MAX(attempt_metrics.rounds, excluded.rounds),
                duration_sec = COALESCE(excluded.duration_sec, attempt_metrics.duration_sec),
                updated_at = excluded.updated_at`)
    .run(
      Number(attemptId),
      verdict,
      JSON.stringify((findings || []).map((f) => (typeof f === 'string' ? f : f?.message)).filter(Boolean).slice(0, 10)),
      Math.max(0, Number(hintCount) || 0),
      Math.max(0, Number(rounds) || 0),
      durationSec == null ? null : clampDurationSec(durationSec),
      nowIso(),
    );
}

/** 首次作答后写入完整指标。 */
export function recordFirstAttemptMetrics(db, attemptId, assessment, durationSec = null) {
  upsertAttemptMetrics(db, attemptId, {
    verdict: assessment?.verdict ?? null,
    findings: assessment?.findings || [],
    hintCount: 0,
    rounds: 0,
    durationSec,
  });
}

/** 自增某个计数（提示数 / 追问轮次），没有指标行时先补一行。 */
export function bumpAttemptMetric(db, attemptId, field, delta = 1) {
  if (field !== 'hint_count' && field !== 'rounds') throw new Error(`unsupported metric field: ${field}`);
  upsertAttemptMetrics(db, attemptId, {});
  db.prepare(`UPDATE attempt_metrics SET ${field} = MAX(0, ${field} + ?), updated_at = ? WHERE attempt_id = ?`)
    .run(Number(delta) || 0, nowIso(), Number(attemptId));
}

/** 缺指标的历史尝试：用 coach_turns 兜底提示数/轮次。 */
function fallbackCountsFromTurns(db, attemptIds) {
  const map = new Map();
  if (!attemptIds.length) return map;
  const placeholders = attemptIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT attempt_id,
           SUM(CASE WHEN kind = 'hint' THEN 1 ELSE 0 END) AS hints,
           SUM(CASE WHEN kind IN ('feedback','question') THEN 1 ELSE 0 END) AS rounds
    FROM coach_turns WHERE attempt_id IN (${placeholders})
    GROUP BY attempt_id
  `).all(...attemptIds);
  for (const row of rows) {
    map.set(row.attempt_id, {
      hints: Number(row.hints) || 0,
      // 首答那条 feedback 不算“追问轮次”，其余 ai/规则往返才是
      rounds: Math.max(0, (Number(row.rounds) || 0) - 1),
    });
  }
  return map;
}

function verdictFallback(exerciseRow, body) {
  if (!exerciseRow || !body) return null;
  try {
    const checker = JSON.parse(exerciseRow.checker_json || '{}');
    return assess({ checker, kind: exerciseRow.kind }, body)?.verdict ?? null;
  } catch {
    return null;
  }
}

/** 按课程聚合训练卡点；只统计 stage='first' 的作答。 */
export function trainingInsights(db, courseCode) {
  const firstAttempts = db.prepare(`
    SELECT a.id, a.exercise_id, a.learner_id, a.body, a.created_at,
           e.code, e.title, e.kind, e.material, e.question, e.checker_json,
           m.verdict AS m_verdict, m.hint_count, m.rounds, m.duration_sec
    FROM attempts a
    JOIN exercises e ON e.id = a.exercise_id
    LEFT JOIN attempt_metrics m ON m.attempt_id = a.id
    WHERE a.course_id = ? AND a.stage = 'first' AND a.review_item_id IS NULL
    ORDER BY a.id
  `).all(courseCode);

  const corrections = new Map();
  for (const row of db.prepare(`
    SELECT a.learner_id, a.exercise_id, COUNT(*) AS n
    FROM attempts a
    WHERE a.course_id = ? AND a.stage = 'correction'
    GROUP BY a.learner_id, a.exercise_id
  `).all(courseCode)) {
    corrections.set(`${row.learner_id}:${row.exercise_id}`, Number(row.n) || 0);
  }

  const missingMetrics = firstAttempts.filter((r) => r.m_verdict == null || r.hint_count == null);
  const turnFallback = fallbackCountsFromTurns(db, missingMetrics.map((r) => r.id));

  const byExercise = new Map();
  for (const row of firstAttempts) {
    const fb = turnFallback.get(row.id) || { hints: 0, rounds: 0 };
    const verdict = row.m_verdict ?? verdictFallback(row, row.body);
    const hints = row.m_verdict == null ? fb.hints : Number(row.hint_count) || 0;
    const rounds = row.m_verdict == null ? fb.rounds : Number(row.rounds) || 0;
    const duration = row.duration_sec == null ? null : Number(row.duration_sec);
    const corrected = (corrections.get(`${row.learner_id}:${row.exercise_id}`) || 0) > 0;

    if (!byExercise.has(row.exercise_id)) {
      byExercise.set(row.exercise_id, {
        exerciseId: row.exercise_id,
        code: row.code,
        title: row.title,
        kind: row.kind,
        material: String(row.material || '').slice(0, 360),
        question: String(row.question || '').slice(0, 260),
        attempted: 0,
        firstPass: 0,
        firstDeny: 0,
        firstAsk: 0,
        withHints: 0,
        hintTotal: 0,
        roundTotal: 0,
        durationTotal: 0,
        durationCount: 0,
        correctedRows: 0,
        needsHelp: 0,
      });
    }
    const agg = byExercise.get(row.exercise_id);
    agg.attempted += 1;
    if (verdict === 'accept') agg.firstPass += 1;
    else if (verdict === 'deny') agg.firstDeny += 1;
    else agg.firstAsk += 1;
    if (hints > 0) agg.withHints += 1;
    agg.hintTotal += hints;
    agg.roundTotal += rounds;
    if (duration != null) { agg.durationTotal += duration; agg.durationCount += 1; }
    if (corrected) agg.correctedRows += 1;
    if (hints >= 2 || rounds >= 3 || (verdict === 'deny' && !corrected)) agg.needsHelp += 1;
  }

  const exercises = [...byExercise.values()].map((agg) => ({
    ...agg,
    hintRate: agg.attempted ? Math.round((agg.withHints / agg.attempted) * 1000) / 1000 : 0,
    avgHints: agg.attempted ? Math.round((agg.hintTotal / agg.attempted) * 10) / 10 : 0,
    avgRounds: agg.attempted ? Math.round((agg.roundTotal / agg.attempted) * 10) / 10 : 0,
    avgDurationSec: agg.durationCount ? Math.round(agg.durationTotal / agg.durationCount) : null,
    correctionRate: agg.attempted ? Math.round((agg.correctedRows / agg.attempted) * 1000) / 1000 : 0,
  })).sort((a, b) => b.attempted - a.attempted || a.code.localeCompare(b.code));

  const pendingGrading = db.prepare(`
    SELECT COUNT(*) AS n FROM scores s JOIN attempts a ON a.id = s.attempt_id
    WHERE a.course_id = ? AND a.stage = 'retest_first' AND s.verdict = 'pending'
  `).get(courseCode).n;

  const ERROR_LABELS = {
    scope_missed: '审题漏限定词',
    concept_confused: '概念公式记混',
    boundary_missed: '临界值漏检',
    calc_typo: '计算或拼写笔误',
  };
  let errorBreakdown = [];
  try {
    errorBreakdown = db.prepare(`
      SELECT error_tag AS tag, COUNT(*) AS count
      FROM attempts
      WHERE course_id = ? AND stage = 'correction' AND error_tag != ''
      GROUP BY error_tag ORDER BY count DESC
    `).all(courseCode).map((r) => ({
      tag: r.tag,
      label: ERROR_LABELS[r.tag] || r.tag,
      count: Number(r.count) || 0,
    }));
  } catch { /* 老库兼容 */ }

  return {
    totals: {
      attempted: firstAttempts.length,
      exercises: exercises.length,
      needsHelp: exercises.reduce((sum, item) => sum + item.needsHelp, 0),
      pendingGrading,
    },
    exercises,
    errorBreakdown,
  };
}

/** 单题下钻：匿名编号级别的指标（不含作答正文）。 */
export function exerciseDrilldown(db, courseCode, exerciseId) {
  const rows = db.prepare(`
    SELECT a.id, a.learner_id, a.created_at, l.anon_code,
           m.verdict AS m_verdict, m.hint_count, m.rounds, m.duration_sec,
           a.body, e.checker_json, e.kind
    FROM attempts a
    JOIN learners l ON l.id = a.learner_id
    LEFT JOIN attempt_metrics m ON m.attempt_id = a.id
    JOIN exercises e ON e.id = a.exercise_id
    WHERE a.course_id = ? AND a.exercise_id = ? AND a.stage = 'first' AND a.review_item_id IS NULL
    ORDER BY a.id DESC
  `).all(courseCode, exerciseId);

  const corrections = new Map();
  for (const row of db.prepare(`
    SELECT learner_id, COUNT(*) AS n FROM attempts
    WHERE course_id = ? AND exercise_id = ? AND stage = 'correction'
    GROUP BY learner_id
  `).all(courseCode, exerciseId)) {
    corrections.set(row.learner_id, Number(row.n) || 0);
  }

  const turnFallback = fallbackCountsFromTurns(db, rows.filter((r) => r.m_verdict == null || r.hint_count == null).map((r) => r.id));

  return rows.map((row) => {
    const fb = turnFallback.get(row.id) || { hints: 0, rounds: 0 };
    const hints = row.m_verdict == null ? fb.hints : Number(row.hint_count) || 0;
    const rounds = row.m_verdict == null ? fb.rounds : Number(row.rounds) || 0;
    const verdict = row.m_verdict ?? verdictFallback({ checker_json: row.checker_json, kind: row.kind }, row.body);
    const corrected = (corrections.get(row.learner_id) || 0) > 0;
    return {
      learnerCode: row.anon_code,
      firstVerdict: verdict,
      hints,
      rounds,
      durationSec: row.duration_sec == null ? null : Number(row.duration_sec),
      corrected,
      lastAt: row.created_at,
      needsHelp: hints >= 2 || rounds >= 3 || (verdict === 'deny' && !corrected),
    };
  });
}
