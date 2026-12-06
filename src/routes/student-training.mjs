import { HttpError } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { assess, chooseOption, isPass } from '../domain/checker.mjs';
import { recordFirstAttemptMetrics, bumpAttemptMetric, upsertAttemptMetrics } from '../domain/metrics.mjs';
import { recordScaffoldedEvidence } from '../domain/mastery.mjs';
import { ensureReviewItems, completeReviewFromAttempt, completeMatchingInProgressReview } from '../domain/review.mjs';
import { recordCourseMilestone } from '../domain/ai-teacher.mjs';
import { coachReply, summaryFor } from '../domain/coach.mjs';
import { withAiContext } from '../ai/client.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { resolveLearnerAiConfig } from '../domain/learner-ai-config.mjs';
import { appendTurn, getLearner, listTurns, parseExercise, activePack, revealFor } from './shared.mjs';
import { booksForCourse } from '../seed/books.mjs';

function exerciseWithPack(db, id) {
  const row = db.prepare(`
    SELECT e.*, p.status AS pack_status, p.course_id AS course_code, p.version_no AS pack_version_no, p.label AS pack_label
    FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE e.id = ?
  `).get(id);
  if (!row) throw new HttpError(404, 'exercise_not_found', '没有这道练习');
  return parseExercise(row, {
    packStatus: row.pack_status,
    courseCode: row.course_code,
    packVersionNo: row.pack_version_no,
    packLabel: row.pack_label,
  });
}

function ownAttempt(ctx, id) {
  const learner = getLearner(ctx);
  const attempt = ctx.db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(id));
  if (!attempt) throw new HttpError(404, 'attempt_not_found', '没有这次作答');
  if (attempt.learner_id !== learner.id) throw new HttpError(403, 'forbidden', '不能查看他人的作答');
  return attempt;
}

function ownTrainingAttempt(ctx, id) {
  const attempt = ownAttempt(ctx, id);
  const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
  if (attempt.stage !== 'first' || exercise.role !== 'training') {
    throw new HttpError(403, 'retest_locked', '复测记录不提供提示、追问或参考答案');
  }
  return { attempt, exercise };
}

function participantFor(db, learner, courseCode) {
  if (!learner.participant_id) return null;
  const row = db.prepare('SELECT * FROM participants WHERE id = ?').get(learner.participant_id);
  if (!row || row.course_id !== courseCode) return null;
  return row;
}

const CHOICE_INPUT_HINT = '这道题是单选题：请从 A/B/C/D 里选一个再提交，不要附加其他文字。';

/**
 * 选择题只接受恰好一个选项 id（大小写不敏感）；自由文本一律 400。
 * 否则“A，因为……”这类内容会被当成选项 id 存下来，回看和判分都会出问题。
 */
function normalizeChoiceBody(exercise, body) {
  if (exercise.kind !== 'choice') return body;
  const options = exercise.checker?.options;
  if (!Array.isArray(options) || options.length === 0) return body;
  const picked = chooseOption(exercise, body);
  if (!picked) throw new HttpError(400, 'invalid_choice', CHOICE_INPUT_HINT);
  return picked;
}

function coachLogger(ctx) {
  return (payload) => {
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'system', 'coach', payload.event || 'log', 'ai', JSON.stringify(payload));
  };
}

function isUniqueConstraintError(error) {
  return Boolean(error && (/UNIQUE constraint failed/i.test(String(error.message || '')) || error.errcode === 2067));
}

function loadCourseBooks(db, courseCode) {
  const dbBooks = db.prepare(`
    SELECT id, title, authors, edition, publisher, kind, chapters, summary
    FROM books WHERE (',' || courses || ',') LIKE ? ORDER BY sort_order, id
  `).all(`%,${courseCode},%`);
  return dbBooks.length
    ? dbBooks.map((b) => ({
      id: b.id,
      title: b.title,
      author: b.authors,
      tag: b.kind || '参考书',
      note: b.chapters || b.summary || '',
      publisher: b.publisher,
      edition: b.edition,
    }))
    : booksForCourse(courseCode);
}

/** 查询随题备忘贴：优先当前 exercise_id；题包升级后自动继承同课程同题号的最新备忘贴。 */
function lookupPersonalNote(db, learnerId, exercise) {
  if (!learnerId || !exercise) return '';
  const direct = db.prepare('SELECT note FROM exercise_notes WHERE learner_id = ? AND exercise_id = ?').get(learnerId, exercise.id);
  if (direct?.note) return direct.note;
  if (exercise.courseCode && exercise.code) {
    const inherited = db.prepare(`
      SELECT en.note FROM exercise_notes en
      JOIN exercises e ON e.id = en.exercise_id
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE en.learner_id = ? AND p.course_id = ? AND e.code = ?
      ORDER BY en.updated_at DESC, en.id DESC LIMIT 1
    `).get(learnerId, exercise.courseCode, exercise.code);
    if (inherited?.note) return inherited.note;
  }
  return '';
}

export default function registerTraining(router) {
  // 跨全部 17 门课程全局搜题（仅限已发布训练题，零答案泄露，供 Cmd+K 面板使用）
  router.get('/api/student/exercises/search', async (ctx) => {
    const q = String(ctx.query.get('q') || '').trim();
    if (!q) return { items: [] };
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const rows = ctx.db.prepare(`
      SELECT e.id, e.code, e.kind, e.title, p.course_id, c.name AS course_name
      FROM exercises e
      JOIN pack_versions p ON p.id = e.pack_version_id
      JOIN courses c ON c.code = p.course_id
      WHERE p.status = 'published' AND e.role = 'training'
        AND (e.title LIKE ? OR e.code LIKE ? OR c.name LIKE ?)
      ORDER BY c.sort_order, e.sort_order, e.id
      LIMIT 12
    `).all(like, like, like);
    return {
      items: rows.map((r) => ({
        id: r.id,
        code: r.code,
        kind: r.kind,
        title: r.title,
        courseCode: r.course_id,
        courseName: r.course_name,
      })),
    };
  });

  router.get('/api/student/exercises', async (ctx) => {
    const courseCode = ctx.query.get('course');
    const pack = activePack(ctx.db, courseCode);
    if (!pack) throw new HttpError(404, 'pack_not_found', '这门课还没有发布题包');
    const learner = getLearner(ctx, { required: false });
    const rows = ctx.db.prepare("SELECT id, code, kind, title FROM exercises WHERE pack_version_id = ? AND role = 'training' ORDER BY sort_order").all(pack.id);
    const attemptByExercise = new Map();
    const priorAttemptedCodes = new Set();
    if (learner) {
      const attemptRows = ctx.db.prepare("SELECT exercise_id, id FROM attempts WHERE learner_id = ? AND pack_version_id = ? AND stage = 'first'")
        .all(learner.id, pack.id);
      for (const a of attemptRows) attemptByExercise.set(a.exercise_id, a.id);
      const priorRows = ctx.db.prepare(`
        SELECT DISTINCT e.code FROM attempts a
        JOIN exercises e ON e.id = a.exercise_id
        WHERE a.learner_id = ? AND a.course_id = ? AND a.pack_version_id <> ? AND a.stage = 'first'
      `).all(learner.id, courseCode, pack.id);
      for (const pr of priorRows) priorAttemptedCodes.add(pr.code);
    }
    const books = loadCourseBooks(ctx.db, courseCode);
    const kpsByExercise = new Map();
    for (const kr of ctx.db.prepare(`
      SELECT ek.exercise_id, ek.kp_id FROM exercise_kc ek
      JOIN exercises e ON e.id = ek.exercise_id
      WHERE e.pack_version_id = ? AND e.role = 'training'
    `).all(pack.id)) {
      if (!kpsByExercise.has(kr.exercise_id)) kpsByExercise.set(kr.exercise_id, []);
      kpsByExercise.get(kr.exercise_id).push(kr.kp_id);
    }
    return {
      pack: { versionId: pack.id, versionNo: pack.version_no, label: pack.label, requiresSignoff: Boolean(pack.requires_signoff) },
      books,
      exercises: rows.map((row) => {
        const attemptId = attemptByExercise.get(row.id) ?? null;
        return {
          id: row.id, code: row.code, kind: row.kind, title: row.title,
          attempted: attemptId !== null, attemptId,
          priorAttempted: attemptId === null && priorAttemptedCodes.has(row.code),
          kpIds: kpsByExercise.get(row.id) || [],
        };
      }),
    };
  });

  router.get('/api/student/exercise/:id', async (ctx) => {
    const exercise = exerciseWithPack(ctx.db, ctx.params.id);
    if (exercise.packStatus !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    if (exercise.role === 'retest') throw new HttpError(403, 'retest_locked', '复测题只能通过复测入口打开');
    const learner = getLearner(ctx, { required: false });
    const personalNote = lookupPersonalNote(ctx.db, learner?.id, exercise);
    const checker = exercise.checker || {};
    return {
      exercise: {
        id: exercise.id,
        courseId: exercise.courseCode,
        code: exercise.code,
        kind: exercise.kind,
        title: exercise.title,
        material: exercise.material,
        question: exercise.question,
        requirement: exercise.requirement,
        pairCode: exercise.pairCode,
        packVersionNo: exercise.packVersionNo,
        packLabel: exercise.packLabel,
        // 单选题只给选项文本，绝不下发答案
        options: exercise.kind === 'choice'
          ? (checker.options || []).map((o) => ({ id: o.id, text: o.text }))
          : null,
      },
      books: loadCourseBooks(ctx.db, exercise.courseCode),
      personalNote,
      hintsAvailable: 2,
    };
  });

  // 未同意留存时的本机自查：只计算、不落库
  router.post('/api/student/preview', async (ctx) => {
    const exercise = exerciseWithPack(ctx.db, ctx.body?.exerciseId);
    if (exercise.packStatus !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    if (exercise.role === 'retest') throw new HttpError(403, 'retest_locked', '复测题不支持自查预览');
    const body = String(ctx.body?.body ?? '');
    if (!body.trim()) throw new HttpError(400, 'empty_body', '请先写下你的尝试');
    if (body.length > 4000) throw new HttpError(400, 'too_long', '一次作答不要超过 4000 字');
    const assessment = assess(exercise, body);
    const turn = await coachReply({ exercise, assessment, attempt: { body }, history: [], mode: 'rule', round: 0 });
    return {
      persisted: false,
      assessment: {
        kind: assessment.kind,
        verdict: assessment.verdict,
        findings: (assessment.findings || []).map((f) => f.message),
        detail: assessment.detail,
      },
      turn: { observation: turn.observation, question: turn.question, source: turn.source, note: turn.note || null },
    };
  });

  router.post('/api/student/attempts', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) {
      throw new HttpError(409, 'consent_required', '需要先同意“把这次匿名作答计入试点记录”，才能保存首次作答');
    }
    const exerciseId = Number(ctx.body?.exerciseId);
    let body = String(ctx.body?.body ?? '').trim();
    if (!exerciseId) throw new HttpError(400, 'invalid_exercise', '缺少练习题');
    if (!body) throw new HttpError(400, 'empty_body', '请先写下你的尝试');
    if (body.length > 4000) throw new HttpError(400, 'too_long', '一次作答不要超过 4000 字');

    const exercise = exerciseWithPack(ctx.db, exerciseId);
    if (exercise.packStatus !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    if (exercise.role !== 'training') throw new HttpError(403, 'retest_locked', '复测题请从复测入口进入');
    body = normalizeChoiceBody(exercise, body);

    // F2 复习：必须与“开始复习”时选中的题一致，且复习项属于本人
    const reviewItemId = Number(ctx.body?.reviewItemId) || null;
    if (reviewItemId) {
      const item = ctx.db.prepare('SELECT * FROM review_items WHERE id = ? AND learner_id = ?').get(reviewItemId, learner.id);
      if (!item) throw new HttpError(404, 'review_not_found', '没有这条复习');
      if (item.state !== 'in_progress' || item.chosen_exercise_id !== exerciseId) {
        throw new HttpError(409, 'review_mismatch', '这次复习与当前题目不匹配，请从「复习」页重新开始');
      }
    }

    const loadExisting = () => ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'first'")
      .get(learner.id, exerciseId);
    const formatExisting = (existing) => {
      const existingAssessment = assess(exercise, existing.body);
      const existingCorrections = ctx.db.prepare("SELECT id, body, error_tag, created_at FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'correction' ORDER BY id")
        .all(learner.id, exerciseId)
        .map((c) => ({ id: c.id, body: c.body, errorTag: c.error_tag || '', createdAt: c.created_at }));
      const noteRow = ctx.db.prepare('SELECT note FROM exercise_notes WHERE learner_id = ? AND exercise_id = ?')
        .get(learner.id, exerciseId);
      return {
        attempt: { id: existing.id, body: existing.body, stage: existing.stage, createdAt: existing.created_at, alreadySubmitted: true },
        assessment: {
          verdict: existingAssessment.verdict,
          findings: (existingAssessment.findings || []).map((f) => f.message),
          detail: existingAssessment.detail,
        },
        turns: listTurns(ctx.db, existing.id),
        corrections: existingCorrections,
        personalNote: noteRow?.note || '',
        reference: existingCorrections.length > 0 ? revealFor(exercise) : null,
        alreadySubmitted: true,
      };
    };

    const existing = loadExisting();
    if (existing) return formatExisting(existing);

    const VALID_CONFIDENCE = new Set(['sure', 'unsure', 'guess']);
    const rawConfidence = String(ctx.body?.confidence ?? '').trim();
    const confidence = VALID_CONFIDENCE.has(rawConfidence) ? rawConfidence : '';

    const participant = participantFor(ctx.db, learner, exercise.courseCode);
    const createdAt = nowIso();
    let attemptId;
    try {
      const info = ctx.db.prepare(`INSERT INTO attempts
        (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, confidence, review_item_id, created_at)
        VALUES (?, ?, ?, ?, ?, 'first', ?, ?, 0, ?, ?, ?)`)
        .run(
          learner.id,
          participant?.id ?? null,
          exercise.courseCode,
          exercise.packVersionId,
          exerciseId,
          body,
          ctx.body?.mode === 'model' && learner.consent_model ? 'model' : 'rule',
          confidence,
          reviewItemId,
          createdAt,
        );
      attemptId = Number(info.lastInsertRowid);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = loadExisting();
        if (raced) return formatExisting(raced);
      }
      throw error;
    }

    const assessment = assess(exercise, body);
    recordFirstAttemptMetrics(ctx.db, attemptId, assessment, ctx.body?.elapsedSec);
    recordScaffoldedEvidence(ctx.db, attemptId, assessment.verdict === 'accept' ? 1 : 0);
    recordCourseMilestone(ctx.db, { learnerId: learner.id, courseCode: exercise.courseCode });
    let reviewResult = null;
    if (reviewItemId) {
      // 复习作答：只更新复习间隔，不再生成新的错题项
      reviewResult = completeReviewFromAttempt(ctx.db, { attemptId, verdict: assessment.verdict });
    } else {
      // 若本次从课程题单直接作答了正在进行中的复习题，自动同步结案对应复习项，杜绝死锁
      reviewResult = completeMatchingInProgressReview(ctx.db, { learnerId: learner.id, exerciseId, attemptId, verdict: assessment.verdict });
      if (!reviewResult && assessment.verdict === 'deny') {
        ensureReviewItems(ctx.db, {
          learnerId: learner.id,
          exerciseId,
          reason: confidence === 'sure' ? 'hyper_correction' : 'first_deny',
          hyperCorrection: confidence === 'sure',
        });
      }
    }
    // 学生自配 BYOK 豁免服务端公用免费限额；仅使用服务端公用 Key 时扣减额度
    const wantsModel = ctx.body?.mode === 'model' && Boolean(learner.consent_model);
    const hasByok = Boolean(resolveLearnerAiConfig(ctx.db, learner.id));
    const budget = wantsModel ? (hasByok ? { ok: true } : reserveAiCall(ctx.ipHash)) : { ok: false };
    const useModel = wantsModel && budget.ok;
    const turn = await withAiContext({ db: ctx.db, purpose: 'coach_reply', learnerId: learner.id }, () => coachReply({
      exercise,
      assessment,
      attempt: { body },
      history: [],
      mode: useModel ? 'model' : 'rule',
      round: 0,
      logger: coachLogger(ctx),
    }));
    const saved = appendTurn(ctx.db, attemptId, {
      kind: 'feedback',
      observation: turn.observation,
      question: turn.question,
      reasoning: turn.reasoning || '',
      source: turn.source,
      note: turn.note || null,
    });

    const noteRow = ctx.db.prepare('SELECT note FROM exercise_notes WHERE learner_id = ? AND exercise_id = ?')
      .get(learner.id, exerciseId);

    return {
      attempt: { id: attemptId, body, stage: 'first', confidence, createdAt, alreadySubmitted: false, review: Boolean(reviewItemId || reviewResult?.updated) },
      assessment: {
        verdict: assessment.verdict,
        findings: (assessment.findings || []).map((f) => f.message),
        detail: assessment.detail,
      },
      review: reviewResult,
      personalNote: noteRow?.note || '',
      turn: saved,
    };
  });

  router.get('/api/student/attempts/:id', async (ctx) => {
    const attempt = ownAttempt(ctx, ctx.params.id);
    const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
    if (exercise.role === 'retest' || attempt.stage === 'retest_first' || attempt.stage === 'retest_repeat') {
      throw new HttpError(403, 'retest_locked', '复测记录不提供详情回看、判定或参考答案');
    }
    const assessment = attempt.stage === 'first' ? assess(exercise, attempt.body) : null;
    const corrections = ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'correction' ORDER BY id")
      .all(attempt.learner_id, attempt.exercise_id);
    const personalNote = lookupPersonalNote(ctx.db, attempt.learner_id, exercise);
    return {
      attempt: { id: attempt.id, body: attempt.body, stage: attempt.stage, confidence: attempt.confidence || '', createdAt: attempt.created_at, courseId: attempt.course_id },
      exercise: {
        id: exercise.id,
        courseId: exercise.courseCode,
        code: exercise.code,
        title: exercise.title,
        kind: exercise.kind,
        material: exercise.material,
        question: exercise.question,
        packVersionNo: exercise.packVersionNo,
        packLabel: exercise.packLabel,
        // 选择题回看时要把字母还原成选项内容，否则只看到一个 D
        options: exercise.kind === 'choice'
          ? (exercise.checker?.options || []).map((o) => ({ id: o.id, text: o.text }))
          : null,
      },
      books: loadCourseBooks(ctx.db, exercise.courseCode),
      assessment: assessment ? { verdict: assessment.verdict, findings: (assessment.findings || []).map((f) => f.message), detail: assessment.detail } : null,
      turns: listTurns(ctx.db, attempt.id),
      corrections: corrections.map((c) => ({ id: c.id, body: c.body, errorTag: c.error_tag || '', createdAt: c.created_at })),
      personalNote,
      // 已经订正过的，回看时也一并给出参考答案
      reference: corrections.length > 0 && attempt.stage === 'first' ? revealFor(exercise) : null,
    };
  });

  router.put('/api/student/exercise/:id/note', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再保存随题备忘贴');
    const exId = Number(ctx.params.id);
    const ex = ctx.db.prepare('SELECT id, role FROM exercises WHERE id = ?').get(exId);
    if (!ex) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    if (ex.role === 'retest') throw new HttpError(403, 'retest_locked', '复测题不支持随题备忘贴');
    const note = String(ctx.body?.note ?? '').trim().slice(0, 500);
    if (!note) {
      ctx.db.prepare('DELETE FROM exercise_notes WHERE learner_id = ? AND exercise_id = ?').run(learner.id, exId);
      return { ok: true, note: '' };
    }
    ctx.db.prepare(`
      INSERT INTO exercise_notes (learner_id, exercise_id, note, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(learner_id, exercise_id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at
    `).run(learner.id, exId, note, nowIso());
    return { ok: true, note };
  });

  router.post('/api/student/attempts/:id/hint', async (ctx) => {
    const { attempt, exercise } = ownTrainingAttempt(ctx, ctx.params.id);
    const level = Number(ctx.body?.level) === 2 ? 2 : 1;
    const entry = exercise.hints?.[`level${level}`];
    if (!entry) throw new HttpError(404, 'no_hint', '这道题没有这一级提示');
    const text = typeof entry === 'string' ? entry : entry.text || '';
    const question = typeof entry === 'object' ? entry.question || '看完提示，你打算先改哪一处？' : '看完提示，你打算先改哪一处？';
    const saved = appendTurn(ctx.db, attempt.id, { kind: 'hint', level, observation: text, question, source: 'rule' });
    bumpAttemptMetric(ctx.db, attempt.id, 'hint_count');
    // 若该作答属于复习且首答刚按 rating=3 结案，使用提示后将复习评分收紧为 rating=2（0.7 倍间隔，最少 1 天）
    if (attempt.review_item_id) {
      const log = ctx.db.prepare('SELECT id, interval_days, rating FROM review_logs WHERE attempt_id = ? ORDER BY id DESC LIMIT 1').get(attempt.id);
      if (log && Number(log.rating) === 3) {
        const nextDays = Math.max(1, Math.round(Number(log.interval_days || 1) * 0.7));
        const newDue = new Date(Date.now() + nextDays * 24 * 3600 * 1000).toISOString();
        ctx.db.prepare('UPDATE review_logs SET rating = 2, interval_days = ?, due_at_after = ? WHERE id = ?').run(nextDays, newDue, log.id);
        ctx.db.prepare('UPDATE review_items SET due_at = ?, updated_at = ? WHERE id = ?').run(newDue, nowIso(), attempt.review_item_id);
      }
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', ctx.learner.anon_code, 'hint', String(attempt.id), JSON.stringify({ level }));
    return { turn: saved, level };
  });

  router.post('/api/student/attempts/:id/message', async (ctx) => {
    const { attempt, exercise } = ownTrainingAttempt(ctx, ctx.params.id);
    const text = String(ctx.body?.text ?? '').trim();
    if (!text) throw new HttpError(400, 'empty_message', '请输入你的想法或改写后的句子');
    if (text.length > 2000) throw new HttpError(400, 'too_long', '一次输入不要超过 2000 字');
    const history = listTurns(ctx.db, attempt.id);
    const rounds = history.filter((t) => t.kind === 'feedback').length;

    // 选择题的追问问的是“你为什么选它”，学生回的是理由而不是新的选项：
    // 不能拿选项判定去读这段文字（否则会被判成“没选选项”）。
    const reflection = exercise.kind === 'choice' && !chooseOption(exercise, text);
    const assessment = reflection
      ? { verdict: 'ask', kind: 'choice', findings: [], detail: {}, reflection: true }
      : assess(exercise, text);
    const wantsModel = attempt.mode === 'model' && Boolean(ctx.learner.consent_model);
    const hasByok = Boolean(resolveLearnerAiConfig(ctx.db, ctx.learner.id));
    const budget = wantsModel ? (hasByok ? { ok: true } : reserveAiCall(ctx.ipHash)) : { ok: false };
    const mode = wantsModel && budget.ok ? 'model' : 'rule';
    const turn = await withAiContext({ db: ctx.db, purpose: 'coach_reply', learnerId: attempt.learner_id }, () => coachReply({
      exercise,
      assessment,
      attempt: { body: text },
      history,
      mode,
      round: rounds,
      logger: coachLogger(ctx),
    }));
    const saved = appendTurn(ctx.db, attempt.id, {
      kind: isPass(assessment) ? 'feedback' : 'question',
      observation: turn.observation,
      question: turn.question,
      reasoning: turn.reasoning || '',
      source: turn.source,
      note: turn.needsHuman ? '连续两轮仍未定位，可以生成求助摘要' : turn.note || null,
    });
    bumpAttemptMetric(ctx.db, attempt.id, 'rounds');
    return {
      turn: saved,
      assessment: { verdict: assessment.verdict, findings: (assessment.findings || []).map((f) => f.message) },
      suggestSummary: Boolean(turn.needsHuman) || rounds >= 2,
    };
  });

  const VALID_ERROR_TAGS = new Set(['scope_missed', 'concept_confused', 'boundary_missed', 'calc_typo']);

  router.post('/api/student/attempts/:id/correction', async (ctx) => {
    const { attempt, exercise } = ownTrainingAttempt(ctx, ctx.params.id);
    let body = String(ctx.body?.body ?? '').trim();
    if (!body) throw new HttpError(400, 'empty_body', '请先写下订正后的内容');
    if (body.length > 4000) throw new HttpError(400, 'too_long', '一次订正不要超过 4000 字');
    body = normalizeChoiceBody(exercise, body);
    const rawTag = String(ctx.body?.errorTag || '').trim();
    const errorTag = VALID_ERROR_TAGS.has(rawTag) ? rawTag : '';
    const info = ctx.db.prepare(`INSERT INTO attempts
      (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, error_tag, created_at)
      VALUES (?, ?, ?, ?, ?, 'correction', ?, 'rule', 0, ?, ?)`)
      .run(attempt.learner_id, attempt.participant_id, attempt.course_id, attempt.pack_version_id, attempt.exercise_id, body, errorTag, nowIso());
    const assessment = assess(exercise, body);
    const correctionId = Number(info.lastInsertRowid);
    upsertAttemptMetrics(ctx.db, correctionId, {
      verdict: assessment.verdict,
      findings: assessment.findings || [],
      durationSec: ctx.body?.elapsedSec,
    });
    recordScaffoldedEvidence(ctx.db, correctionId, assessment.verdict === 'accept' ? 1 : 0);
    // 依赖提示才订正的题也进错题本；复习作答的订正不再重复建项
    if (!attempt.review_item_id && assessment.verdict === 'accept') {
      const firstMetrics = ctx.db.prepare('SELECT verdict, hint_count FROM attempt_metrics WHERE attempt_id = ?').get(attempt.id);
      if (firstMetrics?.verdict === 'deny' || Number(firstMetrics?.hint_count) > 0) {
        ensureReviewItems(ctx.db, { learnerId: attempt.learner_id, exerciseId: attempt.exercise_id, reason: 'correction' });
      }
    }
    return {
      correction: { id: correctionId, body, errorTag, createdAt: nowIso() },
      original: { id: attempt.id, body: attempt.body, createdAt: attempt.created_at },
      assessment: { verdict: assessment.verdict, findings: (assessment.findings || []).map((f) => f.message) },
      // 已经订正过，这时给参考答案不算泄题
      reference: revealFor(exercise),
    };
  });

  router.post('/api/student/attempts/:id/summary', async (ctx) => {
    const { attempt, exercise } = ownTrainingAttempt(ctx, ctx.params.id);
    const pack = ctx.db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(attempt.pack_version_id);
    const turns = listTurns(ctx.db, attempt.id);
    const course = ctx.db.prepare('SELECT * FROM courses WHERE code = ?').get(attempt.course_id);
    const text = summaryFor({
      exercise,
      pack: { ...pack, course_name: course?.name },
      attempt,
      turns,
      learner: ctx.learner,
    });
    appendTurn(ctx.db, attempt.id, {
      kind: 'summary',
      observation: text,
      question: '把这段摘要交给助教之前，先确认里面没有你不想分享的内容。',
      source: 'rule',
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', ctx.learner.anon_code, 'summary', String(attempt.id), '{}');
    return { text, shareWithTeacher: Boolean(ctx.learner.consent_share) };
  });

  // ---- 进度与收藏 ----
  router.get('/api/student/progress', async (ctx) => {
    const learner = getLearner(ctx);
    const courses = ctx.db.prepare('SELECT * FROM courses ORDER BY sort_order').all();
    const rows = ctx.db.prepare(`
      SELECT a.id, a.course_id, a.exercise_id, a.stage, a.body, a.error_tag, a.confidence, a.created_at,
             e.code, e.title, e.kind, e.question, e.material,
             am.verdict AS metric_verdict,
             (SELECT COUNT(*) FROM coach_turns t WHERE t.attempt_id = a.id AND t.kind = 'hint') AS hints
      FROM attempts a
      JOIN exercises e ON e.id = a.exercise_id
      LEFT JOIN attempt_metrics am ON am.attempt_id = a.id
      WHERE a.learner_id = ? AND a.stage IN ('first', 'correction', 'retest_first')
      ORDER BY a.id
    `).all(learner.id);

    const noteRows = ctx.db.prepare(`
      SELECT en.exercise_id, en.note, e.code, e.title, e.kind, e.question, e.material, p.course_id
      FROM exercise_notes en
      JOIN exercises e ON e.id = en.exercise_id
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE en.learner_id = ?
    `).all(learner.id);
    const noteByEx = new Map(noteRows.map((r) => [r.exercise_id, r.note]));
    const byCourse = new Map();
    const dailyCounts = new Map();
    const errorCounts = { scope_missed: 0, concept_confused: 0, boundary_missed: 0, calc_typo: 0 };
    let overconfidentCount = 0;
    for (const row of rows) {
      const dayKey = String(row.created_at || '').slice(0, 10);
      if (dayKey) dailyCounts.set(dayKey, (dailyCounts.get(dayKey) || 0) + 1);
      if (!byCourse.has(row.course_id)) byCourse.set(row.course_id, new Map());
      const byExercise = byCourse.get(row.course_id);
      const key = row.exercise_id;
      if (!byExercise.has(key)) {
        byExercise.set(key, {
          exerciseId: key, code: row.code, title: row.title, kind: row.kind,
          question: String(row.question || '').slice(0, 260),
          material: String(row.material || '').slice(0, 220),
          first: null, corrections: 0, hints: 0, retest: null, errorTag: '', lastCorrection: '', personalNote: noteByEx.get(key) || '',
        });
      }
      const entry = byExercise.get(key);
      if (row.stage === 'first') {
        const conf = row.confidence || '';
        entry.first = { id: row.id, createdAt: row.created_at, hints: row.hints, verdict: row.metric_verdict || null, confidence: conf };
        entry.hints = row.hints;
        if (conf === 'sure' && row.metric_verdict === 'deny') overconfidentCount += 1;
      } else if (row.stage === 'correction') {
        entry.corrections += 1;
        if (row.body) entry.lastCorrection = String(row.body).slice(0, 160);
        if (row.error_tag && Object.hasOwn(errorCounts, row.error_tag)) {
          entry.errorTag = row.error_tag;
        }
      } else if (row.stage === 'retest_first') {
        entry.retest = { id: row.id, createdAt: row.created_at };
      }
    }
    // 将已保存/导入随题备忘贴但尚未作答过的题目也纳入进度视图，避免跨设备恢复后隐身
    for (const nr of noteRows) {
      if (!nr.note) continue;
      if (!byCourse.has(nr.course_id)) byCourse.set(nr.course_id, new Map());
      const byExercise = byCourse.get(nr.course_id);
      if (!byExercise.has(nr.exercise_id)) {
        byExercise.set(nr.exercise_id, {
          exerciseId: nr.exercise_id, code: nr.code, title: nr.title, kind: nr.kind,
          question: String(nr.question || '').slice(0, 260),
          material: String(nr.material || '').slice(0, 220),
          first: null, corrections: 0, hints: 0, retest: null, errorTag: '', lastCorrection: '', personalNote: nr.note,
        });
      }
    }
    for (const map of byCourse.values()) {
      for (const item of map.values()) {
        if (item.errorTag && Object.hasOwn(errorCounts, item.errorTag)) errorCounts[item.errorTag] += 1;
      }
    }

    // 近 14 天每日活跃热力与连续学习天数（UTC 日期序列）
    const now = new Date();
    const activity = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(now.getTime() - i * 86400_000);
      const key = d.toISOString().slice(0, 10);
      activity.push({ date: key, count: dailyCounts.get(key) || 0 });
    }
    let streakDays = 0;
    for (let i = activity.length - 1; i >= 0; i -= 1) {
      if (activity[i].count > 0) streakDays += 1;
      else if (i === activity.length - 1) continue; // 今天还没开始不打断昨天的连续记录
      else break;
    }

    const data = courses.map((course) => ({
      code: course.code,
      name: course.name,
      items: byCourse.has(course.code) ? [...byCourse.get(course.code).values()] : [],
    }));
    return { courses: data, activity, streakDays, errorCounts, overconfidentCount };
  });

  router.get('/api/student/favorites', async (ctx) => {
    const learner = getLearner(ctx);
    const rows = ctx.db.prepare('SELECT * FROM favorites WHERE learner_id = ? ORDER BY id DESC').all(learner.id);
    return {
      favorites: rows.map((r) => ({ id: r.id, text: r.text, courseId: r.course_id, createdAt: r.created_at })),
    };
  });

  router.post('/api/student/favorites', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再收藏自查问题');
    const text = String(ctx.body?.text ?? '').trim();
    const courseId = String(ctx.body?.courseId ?? '').trim();
    if (!text) throw new HttpError(400, 'empty_text', '请先写下要收藏的自查问题');
    if (text.length > 300) throw new HttpError(400, 'too_long', '收藏问题不要超过 300 字');
    if (!ctx.db.prepare('SELECT 1 AS ok FROM courses WHERE code = ?').get(courseId)) {
      throw new HttpError(400, 'invalid_course', '未知课程');
    }
    const info = ctx.db.prepare('INSERT INTO favorites (learner_id, course_id, text, created_at) VALUES (?, ?, ?, ?)')
      .run(learner.id, courseId, text, nowIso());
    return { favorite: { id: Number(info.lastInsertRowid), text, courseId, createdAt: nowIso() } };
  });

  router.delete('/api/student/favorites/:id', async (ctx) => {
    const learner = getLearner(ctx);
    const row = ctx.db.prepare('SELECT * FROM favorites WHERE id = ?').get(Number(ctx.params.id));
    if (!row || row.learner_id !== learner.id) throw new HttpError(404, 'not_found', '没有这条收藏');
    ctx.db.prepare('DELETE FROM favorites WHERE id = ?').run(row.id);
    return { ok: true };
  });
}
