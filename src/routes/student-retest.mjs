// 48 小时复测路由：物理隔离于 revealFor()，任何阶段都不下发参考答案或解析。
import { HttpError } from '../http.mjs';
import { nowIso, transaction } from '../db.mjs';
import { blindCode } from '../auth.mjs';
import { classifyRetest, retestGate } from '../domain/retest.mjs';
import { autoGrade } from '../domain/scoring.mjs';
import { graderStatus } from '../ai/grader.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { getLearner, parseExercise, activePack } from './shared.mjs';
import { config } from '../config.mjs';

function participantFor(db, learner, courseCode) {
  if (!learner.participant_id) return null;
  const row = db.prepare('SELECT * FROM participants WHERE id = ?').get(learner.participant_id);
  if (!row || row.course_id !== courseCode) return null;
  return row;
}

function trainingSession(db, participantId) {
  return db.prepare('SELECT * FROM pilot_sessions WHERE participant_id = ?').get(participantId) || null;
}

function isUniqueConstraintError(error) {
  return Boolean(error && (/UNIQUE constraint failed/i.test(String(error.message || '')) || error.errcode === 2067));
}

export default function registerRetest(router) {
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
    if (body.length > 4000) throw new HttpError(400, 'too_long', '一次复测作答不要超过 4000 字');
    if (courseCode === 'programming' && !explanation) {
      throw new HttpError(400, 'explanation_required', '复测需要再用一句话说明临界值为什么这样算——评分标准里有一项看的就是这段');
    }
    const participant = participantFor(ctx.db, learner, courseCode);
    if (!participant) throw new HttpError(403, 'not_enrolled', '你不在这门课的试点名单里');
    const session = trainingSession(ctx.db, participant.id);
    if (!session?.training_end_at) throw new HttpError(409, 'no_training_end', '助教尚未登记你的练习结束时间');
    const gate = retestGate({ trainingEndAt: session.training_end_at, delayHours: config.retestDelayHours });
    const classification = classifyRetest({ submittedAt: nowIso(), dueAt: gate.dueAt });

    const loadExisting = () => ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first'")
      .get(learner.id, courseCode);
    let exerciseRow = session.retest_exercise_id
      ? ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(session.retest_exercise_id)
      : null;
    if (!exerciseRow) {
      const pack = activePack(ctx.db, courseCode);
      exerciseRow = pack ? ctx.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order LIMIT 1").get(pack.id) : null;
    }
    if (!exerciseRow) throw new HttpError(409, 'no_retest_exercise', '该科还没有配置复测题');

    const recordRepeat = (original) => {
      ctx.db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
                      VALUES (?, ?, ?, ?, ?, 'retest_repeat', ?, 'rule', ?, ?)`)
        .run(learner.id, participant.id, courseCode, exerciseRow.pack_version_id, exerciseRow.id, body, classification.early ? 1 : 0, nowIso());
      return {
        locked: true,
        repeated: true,
        message: '首次复测结果已锁定；这次作答只作补记，不改变原有判定。',
        original: { id: original.id, createdAt: original.created_at },
      };
    };

    const existing = loadExisting();
    if (existing) return recordRepeat(existing);

    const submittedAt = nowIso();
    let attemptId;
    try {
      attemptId = transaction(ctx.db, (db) => {
        const info = db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, explanation, mode, early, created_at)
          VALUES (?, ?, ?, ?, ?, 'retest_first', ?, ?, 'rule', ?, ?)`)
          .run(learner.id, participant.id, courseCode, exerciseRow.pack_version_id, exerciseRow.id, body,
            String(ctx.body?.explanation || '').slice(0, 1500), classification.early ? 1 : 0, submittedAt);
        const id = Number(info.lastInsertRowid);
        const code = blindCode(`${courseCode}-${id}`);
        db.prepare('INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, code, 'pending', '', 'unavailable', submittedAt);
        db.prepare('UPDATE pilot_sessions SET retest_at = ? WHERE participant_id = ?').run(submittedAt, participant.id);
        return id;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = loadExisting();
        if (raced) return recordRepeat(raced);
      }
      throw error;
    }

    // 自动判分：能确定性判的用规则，需要读文字的交给 AI；判不了就留给人工
    let autoGraded = null;
    try {
      if (graderStatus().configured) {
        const gradeBudget = reserveAiCall(ctx.ipHash);
        if (!gradeBudget.ok) throw new Error('模型额度已用完，本次由人工判分');
      }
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
      submittedAt,
      autoGraded,
      message: classification.early
        ? '你在 48 小时门槛之前提交了复测，这次记录会标为“提前作答（待核）”，不计入已达标。'
        : '复测已提交并锁定，评阅完成后才会显示结果。',
      attempt: { id: attemptId, createdAt: submittedAt },
    };
  });
}
