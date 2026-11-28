import { HttpError, clearCookie, setCookie } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { anonymousLearnerCode, blindCode } from '../auth.mjs';
import { assess, isPass } from '../domain/checker.mjs';
import { coachReply, summaryFor } from '../domain/coach.mjs';
import { classifyRetest, retestGate } from '../domain/retest.mjs';
import { autoGrade } from '../domain/scoring.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { appendTurn, getLearner, listTurns, parseExercise, publicLearner, activePack, revealFor } from './shared.mjs';
import { config } from '../config.mjs';

// 激活码错误次数限制：防止拿编号去猜激活码
const claimAttempts = new Map();
const CLAIM_WINDOW_MS = 10 * 60 * 1000;
const CLAIM_MAX = 5;

function recordClaimAttempt(ctx) {
  const key = `${ctx.ipHash}:${String(ctx.body?.code || '').toUpperCase()}`;
  const now = Date.now();
  const record = claimAttempts.get(key);
  if (!record || now - record.first > CLAIM_WINDOW_MS) {
    claimAttempts.set(key, { first: now, count: 1 });
    return false;
  }
  record.count += 1;
  return record.count > CLAIM_MAX;
}

function createLearner(db, code, participantId) {  const info = db.prepare(`INSERT INTO learners (anon_code, participant_id, consent_share, consent_model, is_demo, created_at, last_seen_at)
                           VALUES (?, ?, 0, 0, ?, ?, ?)`)
    .run(code, participantId ?? null, config.mode === 'demo' ? 1 : 0, nowIso(), nowIso());
  return db.prepare('SELECT * FROM learners WHERE id = ?').get(Number(info.lastInsertRowid));
}

function touchLearner(db, learner) {
  db.prepare('UPDATE learners SET last_seen_at = ? WHERE id = ?').run(nowIso(), learner.id);
}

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

function participantFor(db, learner, courseCode) {
  if (!learner.participant_id) return null;
  const row = db.prepare('SELECT * FROM participants WHERE id = ?').get(learner.participant_id);
  if (!row || row.course_id !== courseCode) return null;
  return row;
}

function trainingSession(db, participantId) {
  return db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(participantId) || null;
}

function coachLogger(ctx) {
  return (payload) => {
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'system', 'coach', payload.event || 'log', 'ai', JSON.stringify(payload));
  };
}

export default function register(router) {
  // ---- 进入与身份 ----
  router.post('/api/student/session', async (ctx) => {
    const wanted = typeof ctx.body?.code === 'string' ? ctx.body.code.trim().toUpperCase() : '';
    const claim = typeof ctx.body?.claim === 'string' ? ctx.body.claim.trim().toUpperCase() : '';
    let learner = null;

    if (wanted) {
      learner = ctx.db.prepare('SELECT * FROM learners WHERE UPPER(anon_code) = ?').get(wanted) || null;

      if (learner) {
        // 已绑定受试者的编号：只有本机（cookie 对得上）或带激活码才能进，
        // 否则光输入编号就能冒用别人的记录和复测权限。
        if (learner.participant_id && (!ctx.learner || ctx.learner.id !== learner.id)) {
          const participant = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(learner.participant_id);
          const expected = String(participant?.claim_code || '').toUpperCase();
          if (!expected) throw new HttpError(409, 'claim_not_issued', '这个编号还没有发放激活码，请联系助教。');
          if (claim !== expected) {
            const tooMany = recordClaimAttempt(ctx);
            throw new HttpError(403, 'claim_required', tooMany
              ? '这是助教分配的受试者编号，需要输入激活码；尝试次数过多，请 10 分钟后再试。'
              : '这是助教分配的受试者编号，需要输入激活码（助教在分配编号时一并给你）。');
          }
          ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(nowIso(), 'student', learner.anon_code, 'claim_existing_learner', String(learner.id), '{}');
        }
      } else {
        const participant = ctx.db.prepare('SELECT * FROM participants WHERE UPPER(anon_code) = ?').get(wanted);
        if (participant) {
          const expected = String(participant.claim_code || '').toUpperCase();
          if (!expected) throw new HttpError(409, 'claim_not_issued', '这个编号还没有发放激活码，请联系助教。');
          if (claim !== expected) {
            const tooMany = recordClaimAttempt(ctx);
            throw new HttpError(403, 'claim_required', tooMany
              ? '这是助教分配的受试者编号，需要输入激活码；尝试次数过多，请 10 分钟后再试。'
              : '这是助教分配的受试者编号，需要输入激活码（助教在分配编号时一并给你）。');
          }
          learner = createLearner(ctx.db, participant.anon_code, participant.id);
          ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(nowIso(), 'student', participant.anon_code, 'claim_participant', String(participant.id), '{}');
        }
      }

      if (!learner) throw new HttpError(404, 'code_not_found', '没有这个匿名编号。可以留空，让系统生成一个新的。');
    } else {
      learner = createLearner(ctx.db, anonymousLearnerCode(), null);
    }
    touchLearner(ctx.db, learner);
    setCookie(ctx.res, 'lc_learner', learner.anon_code, { maxAge: 30 * 24 * 3600, secure: ctx.config.mode === 'pilot' && ctx.isHttps });
    return { learner: publicLearner(learner, ctx.db), created: !wanted };
  });

  router.post('/api/student/session/clear', async (ctx) => {
    // 只清除本机的编号指针与草稿；服务端的匿名记录仍然保留，避免误删试点数据
    const learner = ctx.learner;
    clearCookie(ctx.res, 'lc_learner');
    if (learner) {
      ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), 'student', learner.anon_code, 'clear_local_drafts', 'learner', '{}');
    }
    return { ok: true, note: '本机编号与草稿已清除；用原编号重新进入可以接着上次的记录。' };
  });

  router.get('/api/student/bootstrap', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    if (learner) touchLearner(ctx.db, learner);
    const courses = ctx.db.prepare("SELECT * FROM courses ORDER BY sort_order").all();
    const result = courses.map((course) => {
      const pack = activePack(ctx.db, course.code);
      // 只回数量，不回题目列表：题目由 /api/student/exercises?course= 按需拉取。
      // 之前把 16 门课的题目全塞进来，首屏 JSON 有 300KB，隧道/手机上都卡。
      const trainingCount = pack
        ? ctx.db.prepare("SELECT COUNT(*) AS n FROM exercises WHERE pack_version_id = ? AND role = 'training'").get(pack.id).n
        : 0;
      return {
        code: course.code,
        name: course.name,
        status: course.status,
        summary: course.summary,
        pack: pack ? { versionId: pack.id, versionNo: pack.version_no, status: pack.status, label: pack.label, requiresSignoff: Boolean(pack.requires_signoff) } : null,
        trainingCount,
      };
    });
    return {
      learner: learner ? publicLearner(learner, ctx.db) : null,
      courses: result,
      demo: config.mode === 'demo',
      publicDemo: config.publicDemo,
      serverTime: nowIso(),
    };
  });

  router.post('/api/student/consent', async (ctx) => {
    const learner = getLearner(ctx);
    const share = Boolean(ctx.body?.share);
    const model = Boolean(ctx.body?.model);
    ctx.db.prepare('UPDATE learners SET consent_share = ?, consent_model = ?, consent_at = ? WHERE id = ?')
      .run(share ? 1 : 0, model ? 1 : 0, nowIso(), learner.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'consent', 'learner', JSON.stringify({ share, model }));
    const fresh = ctx.db.prepare('SELECT * FROM learners WHERE id = ?').get(learner.id);
    return { learner: publicLearner(fresh, ctx.db) };
  });

  // ---- 练习 ----
  router.get('/api/student/exercises', async (ctx) => {
    const courseCode = ctx.query.get('course');
    const pack = activePack(ctx.db, courseCode);
    if (!pack) throw new HttpError(404, 'pack_not_found', '这门课还没有发布题包');
    const learner = getLearner(ctx, { required: false });
    const rows = ctx.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'training' ORDER BY sort_order").all(pack.id);
    return {
      pack: { versionId: pack.id, versionNo: pack.version_no, label: pack.label, requiresSignoff: Boolean(pack.requires_signoff) },
      exercises: rows.map((row) => {
        const attempt = learner
          ? ctx.db.prepare("SELECT id FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'first'").get(learner.id, row.id)
          : null;
        return { id: row.id, code: row.code, kind: row.kind, title: row.title, attempted: Boolean(attempt), attemptId: attempt?.id ?? null };
      }),
    };
  });

  router.get('/api/student/exercise/:id', async (ctx) => {
    const exercise = exerciseWithPack(ctx.db, ctx.params.id);
    if (exercise.packStatus !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    if (exercise.role === 'retest') throw new HttpError(403, 'retest_locked', '复测题只能通过复测入口打开');
    const checker = exercise.checker || {};
    return {
      exercise: {
        id: exercise.id,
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
      hintsAvailable: 2,
    };
  });

  // 未同意留存时的本机自查：只计算、不落库
  router.post('/api/student/preview', async (ctx) => {
    const exercise = exerciseWithPack(ctx.db, ctx.body?.exerciseId);
    if (exercise.packStatus !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    const body = String(ctx.body?.body ?? '');
    if (!body.trim()) throw new HttpError(400, 'empty_body', '请先写下你的尝试');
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
    const body = String(ctx.body?.body ?? '').trim();
    if (!exerciseId) throw new HttpError(400, 'invalid_exercise', '缺少练习题');
    if (!body) throw new HttpError(400, 'empty_body', '请先写下你的尝试');
    if (body.length > 4000) throw new HttpError(400, 'too_long', '一次作答不要超过 4000 字');

    const exercise = exerciseWithPack(ctx.db, exerciseId);
    if (exercise.packStatus !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    if (exercise.role !== 'training') throw new HttpError(403, 'retest_locked', '复测题请从复测入口进入');

    const existing = ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'first'")
      .get(learner.id, exerciseId);
    if (existing) {
      return {
        attempt: { id: existing.id, body: existing.body, stage: existing.stage, createdAt: existing.created_at, alreadySubmitted: true },
        turns: listTurns(ctx.db, existing.id),
        alreadySubmitted: true,
      };
    }

    const participant = participantFor(ctx.db, learner, exercise.courseCode);
    const info = ctx.db.prepare(`INSERT INTO attempts
      (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
      VALUES (?, ?, ?, ?, ?, 'first', ?, ?, 0, ?)`)
      .run(
        learner.id,
        participant?.id ?? null,
        exercise.courseCode,
        exercise.packVersionId,
        exerciseId,
        body,
        ctx.body?.mode === 'model' && learner.consent_model ? 'model' : 'rule',
        nowIso(),
      );
    const attemptId = Number(info.lastInsertRowid);

    const assessment = assess(exercise, body);
    // 公开演示时限额度：额度用完就退回到规则追问，不报错
    const budget = reserveAiCall(ctx.ipHash);
    const useModel = ctx.body?.mode === 'model' && learner.consent_model && budget.ok;
    const turn = await coachReply({
      exercise,
      assessment,
      attempt: { body },
      history: [],
      mode: useModel ? 'model' : 'rule',
      round: 0,
      logger: coachLogger(ctx),
    });
    const saved = appendTurn(ctx.db, attemptId, {
      kind: 'feedback',
      observation: turn.observation,
      question: turn.question,
      source: turn.source,
      note: turn.note || null,
    });

    return {
      attempt: { id: attemptId, body, stage: 'first', createdAt: nowIso(), alreadySubmitted: false },
      assessment: {
        verdict: assessment.verdict,
        findings: (assessment.findings || []).map((f) => f.message),
        detail: assessment.detail,
      },
      turn: saved,
    };
  });

  router.get('/api/student/attempts/:id', async (ctx) => {
    const attempt = ownAttempt(ctx, ctx.params.id);
    const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
    const assessment = attempt.stage === 'first' ? assess(exercise, attempt.body) : null;
    const corrections = ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND exercise_id = ? AND stage = 'correction' ORDER BY id")
      .all(attempt.learner_id, attempt.exercise_id);
    return {
      attempt: { id: attempt.id, body: attempt.body, stage: attempt.stage, createdAt: attempt.created_at, courseId: attempt.course_id },
      exercise: {
        id: exercise.id,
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
      assessment: assessment ? { verdict: assessment.verdict, findings: (assessment.findings || []).map((f) => f.message), detail: assessment.detail } : null,
      turns: listTurns(ctx.db, attempt.id),
      corrections: corrections.map((c) => ({ id: c.id, body: c.body, createdAt: c.created_at })),
      // 已经订正过的，回看时也一并给出参考答案
      reference: corrections.length > 0 && attempt.stage === 'first' ? revealFor(exercise) : null,
    };
  });

  router.post('/api/student/attempts/:id/hint', async (ctx) => {
    const attempt = ownAttempt(ctx, ctx.params.id);
    const level = Number(ctx.body?.level) === 2 ? 2 : 1;
    const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
    const entry = exercise.hints?.[`level${level}`];
    if (!entry) throw new HttpError(404, 'no_hint', '这道题没有这一级提示');
    const text = typeof entry === 'string' ? entry : entry.text || '';
    const question = typeof entry === 'object' ? entry.question || '看完提示，你打算先改哪一处？' : '看完提示，你打算先改哪一处？';
    const saved = appendTurn(ctx.db, attempt.id, { kind: 'hint', level, observation: text, question, source: 'rule' });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', ctx.learner.anon_code, 'hint', String(attempt.id), JSON.stringify({ level }));
    return { turn: saved, level };
  });

  router.post('/api/student/attempts/:id/message', async (ctx) => {
    const attempt = ownAttempt(ctx, ctx.params.id);
    const text = String(ctx.body?.text ?? '').trim();
    if (!text) throw new HttpError(400, 'empty_message', '请输入你的想法或改写后的句子');
    if (text.length > 2000) throw new HttpError(400, 'too_long', '一次输入不要超过 2000 字');
    const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
    const history = listTurns(ctx.db, attempt.id);
    const rounds = history.filter((t) => t.kind === 'feedback').length;

    const assessment = assess(exercise, text);
    const mode = attempt.mode === 'model' && ctx.learner.consent_model ? 'model' : 'rule';
    const turn = await coachReply({
      exercise,
      assessment,
      attempt: { body: text },
      history,
      mode,
      round: rounds,
      logger: coachLogger(ctx),
    });
    const saved = appendTurn(ctx.db, attempt.id, {
      kind: isPass(assessment) ? 'feedback' : 'question',
      observation: turn.observation,
      question: turn.question,
      source: turn.source,
      note: turn.needsHuman ? '连续两轮仍未定位，可以生成求助摘要' : turn.note || null,
    });
    return {
      turn: saved,
      assessment: { verdict: assessment.verdict, findings: (assessment.findings || []).map((f) => f.message) },
      suggestSummary: Boolean(turn.needsHuman) || rounds >= 2,
    };
  });

  router.post('/api/student/attempts/:id/correction', async (ctx) => {
    const attempt = ownAttempt(ctx, ctx.params.id);
    const body = String(ctx.body?.body ?? '').trim();
    if (!body) throw new HttpError(400, 'empty_body', '请先写下订正后的内容');
    const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
    const info = ctx.db.prepare(`INSERT INTO attempts
      (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
      VALUES (?, ?, ?, ?, ?, 'correction', ?, 'rule', 0, ?)`)
      .run(attempt.learner_id, attempt.participant_id, attempt.course_id, attempt.pack_version_id, attempt.exercise_id, body, nowIso());
    const assessment = assess(exercise, body);
    return {
      correction: { id: Number(info.lastInsertRowid), body, createdAt: nowIso() },
      original: { id: attempt.id, body: attempt.body, createdAt: attempt.created_at },
      assessment: { verdict: assessment.verdict, findings: (assessment.findings || []).map((f) => f.message) },
      // 已经订正过，这时给参考答案不算泄题
      reference: revealFor(exercise),
    };
  });

  router.post('/api/student/attempts/:id/summary', async (ctx) => {
    const attempt = ownAttempt(ctx, ctx.params.id);
    const exercise = exerciseWithPack(ctx.db, attempt.exercise_id);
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
    const data = courses.map((course) => {
      const rows = ctx.db.prepare(`
        SELECT a.id, a.exercise_id, a.stage, a.created_at, e.code, e.title, e.kind,
               (SELECT COUNT(*) FROM coach_turns t WHERE t.attempt_id = a.id AND t.kind = 'hint') AS hints
        FROM attempts a JOIN exercises e ON e.id = a.exercise_id
        WHERE a.learner_id = ? AND a.course_id = ? AND a.stage IN ('first', 'correction', 'retest_first')
        ORDER BY a.id
      `).all(learner.id, course.code);
      const byExercise = new Map();
      for (const row of rows) {
        const key = row.exercise_id;
        if (!byExercise.has(key)) {
          byExercise.set(key, { exerciseId: key, code: row.code, title: row.title, kind: row.kind, first: null, corrections: 0, hints: 0, retest: null });
        }
        const entry = byExercise.get(key);
        if (row.stage === 'first') { entry.first = { id: row.id, createdAt: row.created_at, hints: row.hints }; entry.hints = row.hints; }
        else if (row.stage === 'correction') entry.corrections += 1;
        else if (row.stage === 'retest_first') entry.retest = { id: row.id, createdAt: row.created_at };
      }
      return { code: course.code, name: course.name, items: [...byExercise.values()] };
    });
    return { courses: data };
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

  // ---- 48 小时复测 ----
  router.get('/api/student/retest', async (ctx) => {
    const learner = getLearner(ctx);
    const courseCode = ctx.query.get('course');
    const participant = participantFor(ctx.db, learner, courseCode);
    if (!participant) {
      return { available: false, reason: '你不在这门课的试点名单里；复测入口由助教在你的匿名编号下开通。' };
    }
    const session = trainingSession(ctx.db, participant.id);
    const gate = retestGate({ trainingEndAt: session?.training_end_at, delayHours: config.retestDelayHours });
    const existing = ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first'")
      .get(learner.id, courseCode);
    let exerciseRow = session?.retest_exercise_id
      ? ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(session.retest_exercise_id)
      : null;
    if (!exerciseRow) {
      const pack = activePack(ctx.db, courseCode);
      exerciseRow = pack ? ctx.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order LIMIT 1").get(pack.id) : null;
    }
    const exercise = exerciseRow ? parseExercise(exerciseRow) : null;
    return {
      available: true,
      open: gate.open && !existing,
      dueAt: gate.dueAt,
      reason: existing ? '你已经提交过复测，首次复测结果已锁定' : gate.reason,
      remainingMs: gate.remainingMs,
      delayHours: config.retestDelayHours,
      exercise: gate.open && !existing && exercise
        ? { id: exercise.id, code: exercise.code, title: exercise.title, material: exercise.material, question: exercise.question, requirement: exercise.requirement }
        : null,
      existing: existing ? { id: existing.id, createdAt: existing.created_at, body: existing.body } : null,
    };
  });

  router.post('/api/student/retest', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '需要先同意把复测作答计入试点记录');
    const courseCode = String(ctx.body?.course ?? '');
    const body = String(ctx.body?.body ?? '').trim();
    const explanation = String(ctx.body?.explanation ?? '').trim();
    if (!body) throw new HttpError(400, 'empty_body', '请先写下你的复测作答');
    if (courseCode === 'programming' && !explanation) {
      throw new HttpError(400, 'explanation_required', '复测需要再用一句话说明临界值为什么这样算——评分标准里有一项看的就是这段');
    }
    const participant = participantFor(ctx.db, learner, courseCode);
    if (!participant) throw new HttpError(403, 'not_enrolled', '你不在这门课的试点名单里');
    const session = trainingSession(ctx.db, participant.id);
    if (!session?.training_end_at) throw new HttpError(409, 'no_training_end', '助教尚未登记你的练习结束时间');
    const gate = retestGate({ trainingEndAt: session.training_end_at, delayHours: config.retestDelayHours });
    const classification = classifyRetest({ submittedAt: nowIso(), dueAt: gate.dueAt });

    const existing = ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first'")
      .get(learner.id, courseCode);
    let exerciseRow = session.retest_exercise_id
      ? ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(session.retest_exercise_id)
      : null;
    if (!exerciseRow) {
      const pack = activePack(ctx.db, courseCode);
      exerciseRow = pack ? ctx.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order LIMIT 1").get(pack.id) : null;
    }
    if (!exerciseRow) throw new HttpError(409, 'no_retest_exercise', '该科还没有配置复测题');

    if (existing) {
      ctx.db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
                      VALUES (?, ?, ?, ?, ?, 'retest_repeat', ?, 'rule', ?, ?)`)
        .run(learner.id, participant.id, courseCode, exerciseRow.pack_version_id, exerciseRow.id, body, classification.early ? 1 : 0, nowIso());
      return {
        locked: true,
        repeated: true,
        message: '首次复测结果已锁定；这次作答只作补记，不改变原有判定。',
        original: { id: existing.id, createdAt: existing.created_at },
      };
    }

    const info = ctx.db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, explanation, mode, early, created_at)
      VALUES (?, ?, ?, ?, ?, 'retest_first', ?, ?, 'rule', ?, ?)`)
      .run(learner.id, participant.id, courseCode, exerciseRow.pack_version_id, exerciseRow.id, body,
        String(ctx.body?.explanation || '').slice(0, 1500), classification.early ? 1 : 0, nowIso());
    const attemptId = Number(info.lastInsertRowid);
    const code = blindCode(`${courseCode}-${attemptId}`);
    ctx.db.prepare('INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(attemptId, code, 'pending', '', 'unavailable', nowIso());
    ctx.db.prepare('UPDATE pilot_sessions SET retest_at = ? WHERE participant_id = ?').run(nowIso(), participant.id);

    // 自动判分：能确定性判的用规则，需要读文字的交给 AI；判不了就留给人工
    let autoGraded = null;
    try {
      const gradeBudget = reserveAiCall(ctx.ipHash);
      if (!gradeBudget.ok) throw new Error('模型额度已用完，本次由人工判分');
      const graded = await autoGrade(ctx.db, {
        attempt: { id: attemptId, body, explanation: String(ctx.body?.explanation || '') },
        exercise: parseExercise(exerciseRow),
        courseCode,
      });
      autoGraded = { source: graded.source, done: graded.verdict !== 'pending' };
    } catch (error) {
      autoGraded = { source: 'unavailable', done: false, message: error.message };
    }

    return {
      locked: true,
      repeated: false,
      early: classification.early,
      dueAt: gate.dueAt,
      submittedAt: nowIso(),
      autoGraded,
      message: classification.early
        ? '你在 48 小时门槛之前提交了复测，这次记录会标为“提前作答（待核）”，不计入已达标。'
        : '复测已提交并锁定，评阅完成后才会显示结果。',
      attempt: { id: attemptId, createdAt: nowIso() },
    };
  });
}
