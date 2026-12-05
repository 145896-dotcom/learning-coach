import { HttpError } from '../http.mjs';
import { transaction } from '../db.mjs';
import { assess, chooseOption } from '../domain/checker.mjs';
import { ruleFirstTurn } from '../domain/coach.mjs';
import { recordFirstAttemptMetrics } from '../domain/metrics.mjs';
import { recordScaffoldedEvidence } from '../domain/mastery.mjs';
import { ensureReviewItems, completeMatchingInProgressReview } from '../domain/review.mjs';
import { recordCourseMilestone } from '../domain/ai-teacher.mjs';
import { activePack, appendTurn, getLearner, parseExercise } from './shared.mjs';

const DURATION_MS = 15 * 60_000;

function consentingLearner(ctx) {
  const learner = getLearner(ctx);
  if (!learner.consent_share) throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录');
  return learner;
}

function getExam(ctx, learner) {
  const exam = ctx.db.prepare('SELECT * FROM exam_sessions WHERE id = ? AND learner_id = ?')
    .get(Number(ctx.body?.examId) || 0, learner.id);
  if (!exam) throw new HttpError(404, 'exam_not_found', '找不到这轮自测，请返回题单重新进入');
  return exam;
}

function examExercises(db, exam) {
  const find = db.prepare('SELECT * FROM exercises WHERE id = ? AND pack_version_id = ?');
  return JSON.parse(exam.exercise_ids).map((id) => {
    const row = find.get(id, exam.pack_version_id);
    if (!row) throw new HttpError(409, 'exam_item_unavailable', '本轮题目已更新，请重新开始自测');
    return parseExercise(row);
  });
}

function normalizeAnswers(exercises, answers) {
  if (!Array.isArray(answers) || answers.length > exercises.length) {
    throw new HttpError(400, 'invalid_exam_answers', '自测作答格式有误');
  }
  const byId = new Map(exercises.map((item) => [item.id, item]));
  const normalized = Object.create(null);
  for (const answer of answers) {
    const id = Number(answer?.exerciseId);
    const exercise = byId.get(id);
    if (!exercise || Object.hasOwn(normalized, id)) {
      throw new HttpError(400, 'invalid_exam_item', '作答包含重复题目或本轮题单以外的题目');
    }
    const body = String(answer?.body ?? '').trim();
    if (body.length > 4000) throw new HttpError(400, 'too_long', '单题自测作答不要超过 4000 字');
    normalized[id] = body && exercise.kind === 'choice' ? chooseOption(exercise, body) : body;
    if (body && !normalized[id]) throw new HttpError(400, 'invalid_choice', '请选择本题的一个有效选项');
  }
  return normalized;
}

function pickExamIds(db, packId, learnerId, count) {
  const rows = db.prepare(`
    SELECT e.id, EXISTS (
      SELECT 1 FROM attempts a WHERE a.exercise_id = e.id AND a.learner_id = ? AND a.stage = 'first'
    ) AS done
    FROM exercises e
    WHERE e.pack_version_id = ? AND e.role = 'training' AND e.kind IN ('choice', 'numeric', 'program')
    ORDER BY e.sort_order, e.id
  `).all(learnerId, packId);
  if (!rows.length) throw new HttpError(409, 'no_exam_items', '该课程暂无可用于限时自测的客观题');
  function sample(pool, limit) {
    const step = Math.max(1, Math.floor(pool.length / limit));
    return pool.filter((_, index) => index % step === 0).slice(0, limit).map((row) => row.id);
  }
  const picked = sample(rows.filter((row) => !row.done), count);
  return picked.length === count ? picked : picked.concat(sample(rows.filter((row) => row.done), count - picked.length));
}

function finishExam(db, learner, exam, exercises, drafts, now) {
  const elapsedSec = Math.floor((Math.min(now, exam.deadline_at_ms) - exam.started_at_ms) / 1000);
  const createdAt = new Date(Math.min(now, exam.deadline_at_ms)).toISOString();
  const participant = db.prepare('SELECT id FROM participants WHERE id = ? AND course_id = ?')
    .get(learner.participant_id ?? null, exam.course_id);
  const answered = exercises.filter((item) => drafts[item.id]).length;
  let correct = 0;
  let reviewQueued = 0;
  const results = exercises.map((exercise) => {
    const { id, code, title } = exercise;
    const body = drafts[id];
    if (!body) return { exerciseId: id, code, title, verdict: 'unanswered' };
    const assessment = assess(exercise, body);
    if (assessment.verdict === 'accept') correct += 1;
    const existing = db.prepare("SELECT id FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'first'")
      .get(learner.id, id);
    if (assessment.verdict !== 'accept') {
      ensureReviewItems(db, { learnerId: learner.id, exerciseId: id, reason: 'exam_deny' });
      if (db.prepare('SELECT 1 FROM exercise_kc WHERE exercise_id = ? LIMIT 1').get(id)) reviewQueued += 1;
    }
    let attemptId = existing?.id ?? null;
    if (!existing) {
      const info = db.prepare(`
        INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, created_at)
        VALUES (?, ?, ?, ?, ?, 'first', ?, 'rule', ?)
      `).run(learner.id, participant?.id ?? null, exam.course_id, exam.pack_version_id, id, body, createdAt);
      attemptId = Number(info.lastInsertRowid);
      recordFirstAttemptMetrics(db, attemptId, assessment, Math.round(elapsedSec / answered));
      recordScaffoldedEvidence(db, attemptId, assessment.verdict === 'accept' ? 1 : 0);
      completeMatchingInProgressReview(db, { learnerId: learner.id, exerciseId: id, attemptId, verdict: assessment.verdict });
      const turn = ruleFirstTurn(exercise, assessment);
      appendTurn(db, attemptId, { kind: 'feedback', observation: turn.observation, question: turn.question, source: 'rule' });
    }
    return {
      exerciseId: id, code, title, attemptId, firstAttemptThisRound: !existing, verdict: assessment.verdict,
      findings: (assessment.findings || []).map((item) => item.message),
    };
  });
  if (answered) recordCourseMilestone(db, { learnerId: learner.id, courseCode: exam.course_id });
  const total = exercises.length;
  const result = {
    total, correct, answered, unanswered: total - answered, reviewQueued, elapsedSec,
    timedOut: now >= exam.deadline_at_ms,
    accuracyPct: Math.round((correct / total) * 100), results,
  };
  db.prepare('UPDATE exam_sessions SET drafts_json = ?, result_json = ? WHERE id = ?')
    .run(JSON.stringify(drafts), JSON.stringify(result), exam.id);
  return result;
}

export default function registerExam(router) {
  router.post('/api/student/exam/start', (ctx) => {
    const learner = consentingLearner(ctx);
    const courseCode = String(ctx.body?.course ?? '').trim();
    return transaction(ctx.db, (db) => {
      const pack = activePack(db, courseCode);
      if (!pack || pack.status !== 'published') throw new HttpError(404, 'pack_not_found', '这门课还没有已发布题包');
      const now = Date.now();
      let exam = db.prepare('SELECT * FROM exam_sessions WHERE learner_id = ? AND course_id = ?').get(learner.id, courseCode);
      if (!exam || exam.pack_version_id !== pack.id || (exam.result_json && ctx.body?.restart === true)) {
        const count = Math.max(1, Math.min(15, Math.trunc(Number(ctx.body?.count)) || 10));
        const ids = pickExamIds(db, pack.id, learner.id, count);
        if (exam) db.prepare('DELETE FROM exam_sessions WHERE id = ?').run(exam.id);
        exam = db.prepare(`
          INSERT INTO exam_sessions (learner_id, course_id, pack_version_id, exercise_ids, started_at_ms, deadline_at_ms)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING *
        `).get(learner.id, courseCode, pack.id, JSON.stringify(ids), now, now + DURATION_MS);
      }
      const exercises = examExercises(db, exam);
      const drafts = JSON.parse(exam.drafts_json);
      const result = exam.result_json ? JSON.parse(exam.result_json)
        : now >= exam.deadline_at_ms ? finishExam(db, learner, exam, exercises, drafts, now) : null;
      return {
        examId: exam.id, course: courseCode, remainingMs: Math.max(0, exam.deadline_at_ms - now), drafts, result,
        items: exercises.map(({ id, code, kind, title, material, question, requirement, checker }) => ({
          id, code, kind, title, material, question, requirement,
          options: kind === 'choice' ? (checker?.options || []).map(({ id, text }) => ({ id, text })) : null,
        })),
      };
    });
  });

  router.patch('/api/student/exam', (ctx) => {
    const learner = consentingLearner(ctx);
    return transaction(ctx.db, (db) => {
      const exam = getExam(ctx, learner);
      if (exam.result_json || Date.now() >= exam.deadline_at_ms) {
        throw new HttpError(409, 'exam_closed', '自测已结束，将按截止前保存的答案判分');
      }
      const updates = normalizeAnswers(examExercises(db, exam), ctx.body?.answers);
      const drafts = { ...JSON.parse(exam.drafts_json), ...updates };
      db.prepare('UPDATE exam_sessions SET drafts_json = ? WHERE id = ?').run(JSON.stringify(drafts), exam.id);
      return { saved: true };
    });
  });

  router.post('/api/student/exam', (ctx) => {
    const learner = consentingLearner(ctx);
    return transaction(ctx.db, (db) => {
      const exam = getExam(ctx, learner);
      if (exam.result_json) return JSON.parse(exam.result_json);
      const now = Date.now();
      const exercises = examExercises(db, exam);
      const savedDrafts = JSON.parse(exam.drafts_json || '{}');
      const drafts = now >= exam.deadline_at_ms || ctx.body?.answers === undefined
        ? savedDrafts : { ...savedDrafts, ...normalizeAnswers(exercises, ctx.body.answers) };
      return finishExam(db, learner, exam, exercises, drafts, now);
    });
  });
}
