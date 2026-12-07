// 48 小时复测路由：物理隔离于 revealFor()，任何阶段都不下发参考答案或解析。
import { HttpError } from '../http.mjs';
import { nowIso, transaction } from '../db.mjs';
import { blindCode } from '../auth.mjs';
import { classifyRetest, retestGate, rollingRetestGate } from '../domain/retest.mjs';
import { autoGrade } from '../domain/scoring.mjs';
import { chooseOption } from '../domain/checker.mjs';
import { recordIndependentEvidence } from '../domain/mastery.mjs';
import { assignForm } from '../domain/retest-forms.mjs';
import { getCourseMilestone, AUTO_MILESTONE_THRESHOLD } from '../domain/ai-teacher.mjs';
import { withAiContext } from '../ai/client.mjs';
import { graderStatus } from '../ai/grader.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { resolveLearnerAiConfig } from '../domain/learner-ai-config.mjs';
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

function publicRetestExercise(exercise) {
  if (!exercise) return null;
  return {
    id: exercise.id,
    code: exercise.code,
    title: exercise.title,
    kind: exercise.kind,
    material: exercise.material,
    question: exercise.question,
    requirement: exercise.requirement,
    // 单选题必须下发选项（不含答案），否则学生只能盲写字母
    options: exercise.kind === 'choice'
      ? (exercise.checker?.options || []).map((option) => ({ id: option.id, text: option.text }))
      : null,
  };
}

function listExistingRetests(db, learnerId, courseCode) {
  const rows = db.prepare(`
    SELECT a.id, a.exercise_id, a.body, a.late, a.early, a.retest_form_id, a.created_at,
           e.code AS exercise_code, e.title AS exercise_title, e.kind AS exercise_kind, e.rubric_json,
           s.verdict AS score_verdict, s.k, s.l, s.m, s.evidence, s.source AS score_source, s.locked_at, s.review_note
    FROM attempts a
    JOIN exercises e ON e.id = a.exercise_id
    LEFT JOIN scores s ON s.attempt_id = a.id
    WHERE a.learner_id = ? AND a.course_id = ? AND a.stage = 'retest_first'
    ORDER BY a.id ASC
  `).all(learnerId, courseCode);
  return rows.map((r) => {
    const locked = Boolean(r.locked_at);
    let rubricItems = [];
    if (locked) {
      try {
        const parsed = JSON.parse(r.rubric_json || '{}');
        if (Array.isArray(parsed.items)) rubricItems = parsed.items;
      } catch { /* ignore */ }
    }
    const dimVals = { k: r.k, l: r.l, m: r.m };
    const criteria = locked
      ? (rubricItems.length
        ? rubricItems.map((it) => ({ key: it.key, label: it.label || it.key, passed: dimVals[it.key] == null ? null : Boolean(dimVals[it.key]) }))
        : ['k', 'l', 'm'].filter((k) => dimVals[k] != null).map((k) => ({ key: k, label: `评分项 ${k.toUpperCase()}`, passed: Boolean(dimVals[k]) })))
      : [];
    return {
      id: r.id,
      exerciseId: r.exercise_id,
      code: r.exercise_code,
      title: r.exercise_title,
      kind: r.exercise_kind,
      body: r.body,
      createdAt: r.created_at,
      late: Boolean(r.late),
      early: Boolean(r.early),
      retestFormId: r.retest_form_id,
      verdict: locked ? (r.score_verdict || 'pending') : 'pending',
      scoreSource: locked ? (r.score_source || null) : null,
      evidence: locked ? (r.evidence || '') : '',
      criteria,
      appealed: Boolean(r.review_note && r.review_note.includes('[AI复议]')),
    };
  });
}

function pickRollingRetestExercises(db, { learnerId, courseCode, takenExerciseIds, takenCodes = [], limit = 3 }) {
  const pack = activePack(db, courseCode);
  if (!pack) return [];
  const allRetests = db.prepare(`
    SELECT e.*,
           COALESCE((
             SELECT MIN(COALESCE(m.independent_count, 0))
             FROM exercise_kc ek
             LEFT JOIN mastery m ON m.kp_id = ek.kp_id AND m.learner_id = ?
             WHERE ek.exercise_id = e.id
           ), 0) AS min_ind_count
    FROM exercises e
    WHERE e.pack_version_id = ? AND e.role = 'retest'
    ORDER BY min_ind_count ASC, e.sort_order ASC, e.id ASC
  `).all(learnerId, pack.id);
  const taken = new Set(takenExerciseIds);
  const takenCodeSet = new Set((takenCodes || []).filter(Boolean));
  return allRetests.filter((e) => !taken.has(e.id) && !(e.code && takenCodeSet.has(e.code))).slice(0, limit);
}

export default function registerRetest(router) {
  router.get('/api/student/retest', async (ctx) => {
    const learner = getLearner(ctx);
    const courseCode = ctx.query.get('course');
    const participant = participantFor(ctx.db, learner, courseCode);
    const milestone = !participant ? getCourseMilestone(ctx.db, { learnerId: learner.id, courseCode }) : null;
    if (!participant && !milestone?.completed_at) {
      const done = milestone?.completed_count || 0;
      return {
        available: false,
        completedCount: done,
        threshold: AUTO_MILESTONE_THRESHOLD,
        reason: `先在本课程完成至少 ${AUTO_MILESTONE_THRESHOLD} 道训练题（当前 ${done}/${AUTO_MILESTONE_THRESHOLD}），AI 老师会自动为你开启 48 小时独立留存测验。`,
      };
    }
    const session = participant ? trainingSession(ctx.db, participant.id) : null;
    const trainingEndAt = participant ? session?.training_end_at : milestone.completed_at;
    let gate = retestGate({ trainingEndAt });
    const existingItems = listExistingRetests(ctx.db, learner.id, courseCode);
    const existing = existingItems[0] || null;
    const takenIds = existingItems.map((i) => i.exerciseId);
    const takenCodes = existingItems.map((i) => i.code).filter(Boolean);

    // F3：有等效卷时按匿名编号确定性分卷；自学者支持每满 48h 滚动抽取未考过的新复测题
    const form = assignForm(ctx.db, { courseCode, anonCode: learner.anon_code });
    let isRollingRound = false;
    let nextRollingAt = null;
    let missedRounds = 0;
    let open = gate.open && existingItems.length === 0;
    let reason = existing ? '你已经提交过复测，首次复测结果已锁定' : gate.reason;
    const exerciseRows = [];

    if (!participant && existingItems.length > 0) {
      const lastRetestAt = existingItems[existingItems.length - 1].createdAt;
      const nextGate = rollingRetestGate(lastRetestAt);
      const rolling = pickRollingRetestExercises(ctx.db, { learnerId: learner.id, courseCode, takenExerciseIds: takenIds, takenCodes, limit: 3 });
      if (rolling.length > 0) {
        gate = nextGate;
        missedRounds = nextGate.missedRounds;
        nextRollingAt = nextGate.dueAt;
        if (nextGate.open) {
          isRollingRound = true;
          open = true;
          reason = '';
          exerciseRows.push(...rolling);
        } else {
          open = false;
          reason = missedRounds
            ? `已错过 ${missedRounds} 轮滚动复测，下轮将在所示时间开放`
            : '本轮复测已提交并锁定，下一轮将在所示时间开放';
        }
      } else {
        open = false;
        reason = '你已完成本课程全部独立复测题';
      }
    } else {
      if (form && form.items.length) {
        for (const item of form.items) {
          const row = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(item.exercise_id);
          if (row) exerciseRows.push(row);
        }
      }
      if (!exerciseRows.length && session?.retest_exercise_id) {
        const row = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(session.retest_exercise_id);
        if (row) exerciseRows.push(row);
      }
      if (!exerciseRows.length) {
        const pack = activePack(ctx.db, courseCode);
        const row = pack ? ctx.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order LIMIT 1").get(pack.id) : null;
        if (row) exerciseRows.push(row);
      }
    }

    const parsedExercises = exerciseRows.map(parseExercise);
    const publicExercises = open ? parsedExercises.map(publicRetestExercise) : [];
    const existingForm = existing?.retestFormId
      ? ctx.db.prepare('SELECT code, label FROM retest_forms WHERE id = ?').get(existing.retestFormId)
      : null;
    return {
      available: true,
      open,
      rolling: isRollingRound,
      nextRollingAt,
      missedRounds,
      form: isRollingRound
        ? { code: 'ROLLING', label: '滚动留存微测验', itemCount: publicExercises.length }
        : (form ? { code: form.code, label: form.label, itemCount: form.items.length } : (existingForm ? { code: existingForm.code, label: existingForm.label, itemCount: 1 } : null)),
      dueAt: gate.dueAt,
      onTimeUntil: gate.onTimeUntil,
      lateUntil: gate.lateUntil,
      inLateWindow: gate.inLateWindow,
      reason,
      remainingMs: gate.remainingMs,
      delayHours: config.retestDelayHours,
      // 应测时刻之后的宽限与迟测窗口：页面上要让学生知道现在提交会不会被标迟测
      lateWindow: {
        onTimeGraceHours: gate.onTimeGraceHours,
        lateHours: gate.lateHours,
        onTimeUntil: gate.onTimeUntil,
        lateUntil: gate.lateUntil,
      },
      // 复测是否会把作答发给外部模型：识别学生自配 BYOK 或服务端全局配置
      grading: (() => {
        const st = withAiContext({ db: ctx.db, learnerId: learner.id }, () => graderStatus());
        return {
          consentModel: Boolean(learner.consent_model),
          modelConfigured: st.configured,
          byok: Boolean(st.byok),
          usesModel: Boolean(learner.consent_model) && st.configured,
        };
      })(),
      exercise: publicExercises[0] || null,
      exercises: publicExercises,
      existing: existing ? { id: existing.id, createdAt: existing.createdAt, body: existing.body, late: existing.late, verdict: existing.verdict } : null,
      existingItems,
    };
  });

  router.post('/api/student/retest', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '需要先同意把复测作答计入试点记录');
    const courseCode = String(ctx.body?.course ?? '');
    const rawAnswers = Array.isArray(ctx.body?.answers) && ctx.body.answers.length > 0 ? ctx.body.answers : null;
    const body = String(ctx.body?.body ?? '').trim();
    const explanation = String(ctx.body?.explanation ?? '').trim();
    if (!rawAnswers) {
      if (!body) throw new HttpError(400, 'empty_body', '请先写下你的复测作答');
      if (body.length > 4000) throw new HttpError(400, 'too_long', '一次复测作答不要超过 4000 字');
    }
    const participant = participantFor(ctx.db, learner, courseCode);
    const milestone = !participant ? getCourseMilestone(ctx.db, { learnerId: learner.id, courseCode }) : null;
    if (!participant && !milestone?.completed_at) {
      throw new HttpError(403, 'not_enrolled', `先在本课程完成至少 ${AUTO_MILESTONE_THRESHOLD} 道训练题，AI 老师才会为你开启 48 小时独立留存测验`);
    }
    const session = participant ? trainingSession(ctx.db, participant.id) : null;
    const trainingEndAt = participant ? session?.training_end_at : milestone.completed_at;
    if (!trainingEndAt) throw new HttpError(409, 'no_training_end', '尚未达成训练里程碑，请先完成本课训练题');

    const existingItems = listExistingRetests(ctx.db, learner.id, courseCode);
    const existing = existingItems[0] || null;
    const takenIds = new Set(existingItems.map((i) => i.exerciseId));
    const takenCodeSet = new Set(existingItems.map((i) => i.code).filter(Boolean));
    const submittedAt = nowIso();

    // 区分首轮复测与自学者下一轮滚动复测
    let isRollingSubmit = false;
    let rollingExercises = [];
    let gate = retestGate({ trainingEndAt });
    if (!participant && existingItems.length > 0) {
      const lastRetestAt = existingItems[existingItems.length - 1].createdAt;
      const nextGate = rollingRetestGate(lastRetestAt, new Date(submittedAt));
      rollingExercises = pickRollingRetestExercises(ctx.db, {
        learnerId: learner.id,
        courseCode,
        takenExerciseIds: [...takenIds],
        takenCodes: [...takenCodeSet],
      });
      if (rollingExercises.length && !nextGate.open) {
        throw new HttpError(409, 'rolling_retest_not_open', '下一轮滚动复测尚未开放，请以复测页的时间为准');
      }
      if (rollingExercises.length) {
        isRollingSubmit = true;
        gate = nextGate;
      }
    }

    const classification = classifyRetest({ submittedAt, dueAt: gate.dueAt });
    if (classification.expired) {
      throw new HttpError(409, 'retest_window_closed', `已超过迟测窗口（应测时刻后 ${gate.lateHours} 小时），不再接收复测提交；请联系助教登记缺测原因。`);
    }

    const loadExisting = () => ctx.db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND course_id = ? AND stage = 'retest_first'")
      .get(learner.id, courseCode);
    const assignedForm = assignForm(ctx.db, { courseCode, anonCode: learner.anon_code });
    let formId = isRollingSubmit ? null : (assignedForm?.id ?? null);
    const pack = activePack(ctx.db, courseCode);

    // 统一整理待提交的题目列表（单题模式 1 条；多题等效卷/滚动卷模式 N 条）
    const submissions = [];
    if (rawAnswers) {
      const allowedIds = isRollingSubmit
        ? new Set(rollingExercises.map((row) => row.id))
        : new Set((assignedForm?.items || []).map((i) => i.exercise_id));
      const seen = new Set();
      for (const ans of rawAnswers) {
        const exId = Number(ans?.exerciseId);
        if (!allowedIds.has(exId) || seen.has(exId)) {
          throw new HttpError(400, 'invalid_retest_item', '提交的复测题不在当前分配的复测卷内或已考过');
        }
        seen.add(exId);
        const row = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(exId);
        if (!row) throw new HttpError(404, 'no_retest_exercise', '复测题不存在');
        const parsed = parseExercise(row);
        const itemBody = String(ans?.body ?? '').trim();
        const itemExp = String(ans?.explanation ?? '').trim();
        if (!itemBody) throw new HttpError(400, 'empty_body', `请先完成第 ${submissions.length + 1} 题的复测作答`);
        if (itemBody.length > 4000) throw new HttpError(400, 'too_long', '单题复测作答不要超过 4000 字');
        if (courseCode === 'programming' && parsed.kind === 'program' && !itemExp) {
          throw new HttpError(400, 'explanation_required', '程序设计复测题需要用一句话说明临界值为什么这样算');
        }
        let normalized = itemBody;
        if (parsed.kind === 'choice') {
          const picked = chooseOption(parsed, itemBody);
          if (!picked) throw new HttpError(400, 'invalid_choice', `第 ${submissions.length + 1} 题是单选题：请选择一个选项再提交。`);
          normalized = picked;
        }
        submissions.push({ row, parsed, body: normalized, explanation: itemExp.slice(0, 1500) });
      }
      if (!submissions.length) throw new HttpError(400, 'empty_body', '请先完成复测作答');
    } else {
      let exerciseRow = null;
      if (isRollingSubmit) {
        exerciseRow = rollingExercises[0] || null;
      } else {
        if (assignedForm?.items?.length) {
          exerciseRow = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(assignedForm.items[0].exercise_id);
        }
        if (!exerciseRow && session?.retest_exercise_id) {
          exerciseRow = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(session.retest_exercise_id);
        }
        if (!exerciseRow && pack) {
          exerciseRow = ctx.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order LIMIT 1").get(pack.id);
        }
      }
      if (!exerciseRow) throw new HttpError(409, 'no_retest_exercise', '该科还没有配置可用的复测题');
      const retestExercise = parseExercise(exerciseRow);
      if (courseCode === 'programming' && retestExercise.kind === 'program' && !explanation) {
        throw new HttpError(400, 'explanation_required', '复测需要再用一句话说明临界值为什么这样算——评分标准里有一项看的就是这段');
      }
      let answerBody = body;
      if (retestExercise.kind === 'choice') {
        const picked = chooseOption(retestExercise, body);
        if (!picked) throw new HttpError(400, 'invalid_choice', '这道复测题是单选题：请选择一个选项再提交，不要附加其他文字。');
        answerBody = picked;
      }
      submissions.push({ row: exerciseRow, parsed: retestExercise, body: answerBody, explanation: explanation.slice(0, 1500) });
    }

    const firstSub = submissions[0];
    const recordRepeat = (original) => {
      ctx.db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, late, retest_form_id, created_at)
                      VALUES (?, ?, ?, ?, ?, 'retest_repeat', ?, 'rule', ?, ?, ?, ?)`)
        .run(learner.id, participant?.id ?? null, courseCode, firstSub.row.pack_version_id, firstSub.row.id, firstSub.body,
          classification.early ? 1 : 0, classification.late ? 1 : 0, formId ?? original.retest_form_id ?? original.retestFormId ?? null, nowIso());
      return {
        locked: true,
        repeated: true,
        late: classification.late,
        message: '首次复测结果已锁定；这次作答只作补记，不改变原有判定。',
        original: { id: original.id, createdAt: original.created_at || original.createdAt },
      };
    };

    // 试点受试者或尚未满下一轮 48h 冷却期时，一律走 recordRepeat 锁定
    if (existing && !isRollingSubmit) return recordRepeat(existing);
    if (submissions.some((s) => takenIds.has(s.row.id) || (s.row.code && takenCodeSet.has(s.row.code)))) {
      return recordRepeat(existing || loadExisting());
    }

    let createdAttempts = [];
    try {
      createdAttempts = transaction(ctx.db, (db) => {
        const list = [];
        for (const sub of submissions) {
          const info = db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, explanation, mode, early, late, retest_form_id, created_at)
            VALUES (?, ?, ?, ?, ?, 'retest_first', ?, ?, 'rule', ?, ?, ?, ?)`)
            .run(learner.id, participant?.id ?? null, courseCode, sub.row.pack_version_id, sub.row.id, sub.body,
              sub.explanation, classification.early ? 1 : 0, classification.late ? 1 : 0, formId, submittedAt);
          const id = Number(info.lastInsertRowid);
          const code = blindCode(`${courseCode}-${id}`);
          db.prepare('INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(id, code, 'pending', '', 'unavailable', submittedAt);
          list.push({ id, sub });
        }
        if (participant) {
          db.prepare('UPDATE pilot_sessions SET retest_at = ? WHERE participant_id = ?').run(submittedAt, participant.id);
        } else if (milestone && list[0]) {
          db.prepare('UPDATE course_milestones SET retest_attempt_id = ?, updated_at = ? WHERE id = ?').run(list[0].id, submittedAt, milestone.id);
        }
        return list;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = loadExisting();
        if (raced) return recordRepeat(raced);
      }
      throw error;
    }

    const attemptId = createdAttempts[0].id;
    // 自动判分：规则能判的先判；只有学生明确同意、且服务端配好模型时，才把作答送给外部模型。
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'retest_submit', String(attemptId), JSON.stringify({
        courseCode, early: classification.early, late: classification.late, dueAt: gate.dueAt, itemCount: createdAttempts.length,
      }));
    const hasByok = Boolean(resolveLearnerAiConfig(ctx.db, learner.id));
    const graderReady = withAiContext({ db: ctx.db, learnerId: learner.id }, () => graderStatus().configured);
    const consentModel = Boolean(learner.consent_model);
    let allowModel = consentModel && graderReady;
    let modelNote = null;
    if (!consentModel) {
      modelNote = '你未开启 AI 模型判分：本次测验只自动判客观项。';
    } else if (!graderReady) {
      modelNote = '尚未配置 AI 模型接口：本次测验只自动判客观项，请在「配置 AI API」中接入你的模型。';
    } else if (!hasByok && !reserveAiCall(ctx.ipHash).ok) {
      allowModel = false;
      modelNote = '公用模型调用额度已用完：请配置你自己的 AI API Key 以不受限使用。';
    }
    let gradedCount = 0;
    const itemGrades = [];
    let firstError = null;
    for (const item of createdAttempts) {
      try {
        const graded = await withAiContext({ db: ctx.db, purpose: 'retest_auto_grade', learnerId: learner.id }, () => autoGrade(ctx.db, {
          attempt: { id: item.id, body: item.sub.body, explanation: item.sub.explanation },
          exercise: item.sub.parsed,
          courseCode,
          allowModel,
        }));
        const done = graded.verdict !== 'pending';
        if (done) {
          gradedCount += 1;
          recordIndependentEvidence(ctx.db, item.id);
        }
        itemGrades.push({
          source: graded.source || 'unavailable',
          done,
          modelUsed: Boolean(allowModel && (graded.source === 'ai' || graded.source === 'mixed')),
        });
      } catch (error) {
        if (!firstError) firstError = error.message;
        itemGrades.push({ source: 'unavailable', done: false, modelUsed: false });
      }
    }
    const sources = [...new Set(itemGrades.map((g) => g.source).filter(Boolean))];
    const aggSource = sources.length === 0 ? 'unavailable' : (sources.length === 1 ? sources[0] : 'mixed');
    const autoGraded = {
      source: aggSource,
      done: createdAttempts.length > 0 && gradedCount === createdAttempts.length,
      modelUsed: itemGrades.some((g) => g.modelUsed),
      gradedCount,
      totalCount: createdAttempts.length,
      note: modelNote,
      ...(firstError ? { message: firstError } : {}),
    };
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'system', 'scoring', 'retest_autograde', String(attemptId), JSON.stringify({
        consentModel,
        graderReady,
        allowModel,
        source: autoGraded.source,
        done: autoGraded.done,
        gradedCount,
        itemCount: createdAttempts.length,
        modelUsed: autoGraded.modelUsed,
      }));

    return {
      locked: true,
      repeated: false,
      early: classification.early,
      late: classification.late,
      timing: classification.reason,
      lateWindow: { onTimeUntil: gate.onTimeUntil, lateUntil: gate.lateUntil, lateHours: gate.lateHours },
      dueAt: gate.dueAt,
      submittedAt,
      itemCount: createdAttempts.length,
      gradedCount,
      autoGraded,
      message: classification.early
        ? '你在 48 小时门槛之前提交了复测，这次记录会标为“提前作答（待核）”，不计入已达标。'
        : classification.late
          ? `你在应测时刻之后提交，这次记录会标注为“迟测”（不影响判定，单列统计）。`
          : createdAttempts.length > 1
            ? `已提交并锁定本套等效卷（共 ${createdAttempts.length} 题），独立掌握度证据已同步更新。`
            : '复测已提交并锁定，评阅完成后才会显示结果。',
      attempt: { id: attemptId, createdAt: submittedAt },
    };
  });
}
