// 学生端 AI 老师路由：微讲义、L3 孪生例题拆解、AI 复议、Maker-Checker 变式补题、入课诊断与周报。

import { HttpError } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { withAiContext, requestCoach } from '../ai/client.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { AI_PROVIDERS, PROVIDER_GROUPS } from '../ai/providers.mjs';
import {
  getPublicLearnerAiConfig,
  resolveLearnerAiConfig,
  saveLearnerAiConfig,
  deleteLearnerAiConfig,
  verifyLearnerAiConfig,
  fetchAvailableModels,
  learnerAiUsageSummary,
} from '../domain/learner-ai-config.mjs';
import {
  getOrBuildConceptGuide,
  generateWorkedExample,
  generateFeynmanChallenge,
  appealRetestGrade,
  generateVerifiedVariant,
  buildWeeklyReport,
  buildCourseDiagnostic,
  checkStepSetup,
} from '../domain/ai-teacher.mjs';
import { ensureReviewItemByKp } from '../domain/review.mjs';
import { getLearner, loadCourse, listTurns, parseExercise, appendTurn } from './shared.mjs';

function hasPersonalByok(db, learnerId) {
  return Boolean(learnerId && resolveLearnerAiConfig(db, learnerId));
}

function allowModelCall(ctx, learner) {
  if (!learner?.consent_model) return false;
  if (hasPersonalByok(ctx.db, learner.id)) return true;
  return reserveAiCall(ctx.ipHash).ok;
}

const CUSTOM_COACH_SYSTEM = `你是大学生的专属 AI 老师。学生粘贴了一道自己课本或作业里卡住的题，并写下了自己目前的尝试。
规则：
1. 绝对不要直接给出最终答案或完整解题代码/译文。
2. 先肯定学生尝试里正确的部分，再精准指出最关键的一处卡点或逻辑缺口。
3. 一次只问一个引导性问题，停下来等学生自己往前推一步。
4. 数学公式一律用 LaTeX 包在 $...$ 内。
只输出 JSON：{"observation":"你看到的卡点或诊断（1-3句）","question":"只有一步的苏格拉底追问","needsHuman":false}`;

function fallbackCustomCoach(prompt, firstTry, round = 0) {
  if (round === 0) {
    return {
      observation: `我收到了你自带的题目和初步尝试（「${String(firstTry).slice(0, 40)}${firstTry.length > 40 ? '…' : ''}」）。当前未连接 AI 模型，先按通用自查法帮你拆第一步。`,
      question: '先把题干里的「已知条件」和「要求解的目标」分别列出来：你觉得自己卡住的那一步，缺的是公式/定义，还是条件转化？',
      source: 'rule',
    };
  }
  return {
    observation: '你往前推进了一步。试着拿一个最简单的特例或临界数字代入你现在的想法验算一下。',
    question: '代入特例后，你的这一步推导和题意吻合吗？如果不吻合，是哪个环节出的偏差？',
    source: 'rule',
  };
}

export default function registerAiTeacher(router) {
  // 1. 知识点 3 分钟微讲义
  router.get('/api/student/ai-teacher/guide/:kpId', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    const kpId = Number(ctx.params.kpId);
    if (!kpId) throw new HttpError(400, 'invalid_kp', '缺少知识点编号');
    const allowModel = allowModelCall(ctx, learner);
    const guide = await withAiContext({ db: ctx.db, purpose: 'concept_guide', learnerId: learner?.id ?? null }, () => (
      getOrBuildConceptGuide(ctx.db, { kpId, allowModel })
    ));
    if (!guide) throw new HttpError(404, 'kp_not_found', '没有这个知识点');
    return { guide };
  });

  // 2. L3 孪生例题分步拆解（不泄露原题答案，替代旧「找真人助教求助摘要」）
  router.post('/api/student/attempts/:id/worked-example', async (ctx) => {
    const learner = getLearner(ctx);
    const attempt = ctx.db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(ctx.params.id));
    if (!attempt) throw new HttpError(404, 'attempt_not_found', '没有这次作答');
    if (attempt.learner_id !== learner.id) throw new HttpError(403, 'forbidden', '不能查看他人的作答');
    const exRow = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(attempt.exercise_id);
    if (!exRow) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    if (attempt.stage !== 'first' || exRow.role !== 'training') {
      throw new HttpError(403, 'retest_locked', '独立留存测验不提供例题拆解');
    }
    const exercise = parseExercise(exRow);
    const turns = listTurns(ctx.db, attempt.id);
    const allowModel = allowModelCall(ctx, learner);
    const example = await withAiContext({ db: ctx.db, purpose: 'worked_example', learnerId: learner.id }, () => (
      generateWorkedExample({ exercise, attempt, turns, allowModel })
    ));
    const saved = appendTurn(ctx.db, attempt.id, {
      kind: 'hint',
      level: 3,
      observation: `【同构例题拆解】${example.title}\n${example.examplePrompt}\n${example.steps.join('\n')}${example.takeaway ? `\n要点：${example.takeaway}` : ''}`,
      question: example.transferQuestion,
      source: example.source === 'ai' ? 'model' : 'rule',
    });
    return { example, turn: saved };
  });

  // 2.5 费曼反讲微挑战（Student-Teaches-AI：学生当小老师纠偏同桌误区）
  router.post('/api/student/attempts/:id/feynman', async (ctx) => {
    const learner = getLearner(ctx);
    const attempt = ctx.db.prepare('SELECT * FROM attempts WHERE id = ?').get(Number(ctx.params.id));
    if (!attempt) throw new HttpError(404, 'attempt_not_found', '没有这次作答');
    if (attempt.learner_id !== learner.id) throw new HttpError(403, 'forbidden', '不能查看他人的作答');
    const exRow = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(attempt.exercise_id);
    if (!exRow) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    if (attempt.stage !== 'first' || exRow.role !== 'training') {
      throw new HttpError(403, 'retest_locked', '独立留存测验不提供费曼反讲提示');
    }
    const exercise = parseExercise(exRow);
    const allowModel = allowModelCall(ctx, learner);
    const challenge = await withAiContext({ db: ctx.db, purpose: 'feynman_challenge', learnerId: learner.id }, () => (
      generateFeynmanChallenge({ exercise, attempt, allowModel })
    ));
    const saved = appendTurn(ctx.db, attempt.id, {
      kind: 'hint',
      level: 4,
      observation: `【费曼反讲微挑战】${challenge.misconception}`,
      question: challenge.challengeQuestion,
      source: challenge.source === 'ai' ? 'model' : 'rule',
    });
    return { challenge, turn: saved };
  });

  // 3. 学生对独立复测判分发起 AI 复议申诉
  router.post('/api/student/retest/:attemptId/appeal', async (ctx) => {
    const learner = getLearner(ctx);
    const reason = String(ctx.body?.reason || '').trim();
    if (reason.length < 4) throw new HttpError(400, 'reason_required', '请至少用 4 个字说明你认为应重新核对的理由');
    const allowModel = allowModelCall(ctx, learner);
    const result = await withAiContext({ db: ctx.db, purpose: 'retest_appeal', learnerId: learner.id }, () => (
      appealRetestGrade(ctx.db, { learnerId: learner.id, attemptId: Number(ctx.params.attemptId), reason, allowModel })
    ));
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'already_appealed' ? 409 : 400;
      throw new HttpError(status, result.code || 'appeal_failed', result.message);
    }
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'retest_appeal', String(ctx.params.attemptId), JSON.stringify({ verdict: result.verdict, source: result.source }));
    return result;
  });

  // 4. Maker-Checker 验算自动补题（必须同意外部模型调用；学生自配 BYOK 豁免公用限额）
  router.post('/api/student/ai-teacher/generate-variant', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_model) {
      throw new HttpError(409, 'model_consent_required', '请先在「隐私与同意」或 AI 配置页同意使用外部 AI 模型，再生成变式题');
    }
    const courseCode = String(ctx.body?.course || '').trim();
    const kpId = Number(ctx.body?.kpId);
    if (!courseCode || !kpId) throw new HttpError(400, 'missing_params', '请指定课程与知识点');
    loadCourse(ctx.db, courseCode);
    if (!hasPersonalByok(ctx.db, learner.id)) {
      const budget = reserveAiCall(ctx.ipHash);
      if (!budget.ok) throw new HttpError(429, 'ai_budget_exhausted', '本小时公用 AI 出题额度已用完，配置你自己的 AI API Key 可不受限使用');
    }
    const result = await withAiContext({ db: ctx.db, purpose: 'ai_variant_maker_checker', learnerId: learner.id }, () => (
      generateVerifiedVariant(ctx.db, { courseCode, kpId, allowModel: true })
    ));
    if (!result.ok) throw new HttpError(409, 'variant_unavailable', result.reason);
    return result;
  });

  // 5. 课程知识星图、自动 48h 里程碑与摸底题单
  router.get('/api/student/ai-teacher/diagnostic', async (ctx) => {
    const learner = getLearner(ctx);
    const courseCode = String(ctx.query.get('course') || '').trim();
    if (!courseCode) throw new HttpError(400, 'missing_course', '请指定课程');
    loadCourse(ctx.db, courseCode);
    return buildCourseDiagnostic(ctx.db, { learnerId: learner.id, courseCode });
  });

  // 6. 每周 AI 学情诊断书
  router.get('/api/student/ai-teacher/weekly-report', async (ctx) => {
    const learner = getLearner(ctx);
    return buildWeeklyReport(ctx.db, { learnerId: learner.id });
  });

  // 7. 学生自配 AI API（BYOK）：供应商目录、脱敏配置与个人 7 天用量小账本
  router.get('/api/student/ai-config', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    return {
      groups: PROVIDER_GROUPS,
      providers: AI_PROVIDERS,
      config: learner ? getPublicLearnerAiConfig(ctx.db, learner.id) : null,
      usage: learner ? learnerAiUsageSummary(ctx.db, learner.id, { days: 7 }) : null,
    };
  });

  router.put('/api/student/ai-config', async (ctx) => {
    const learner = getLearner(ctx);
    const result = saveLearnerAiConfig(ctx.db, learner.id, ctx.body || {});
    if (!result.ok) throw new HttpError(400, 'invalid_ai_config', result.reason);
    const freshLearner = ctx.db.prepare('SELECT consent_model FROM learners WHERE id = ?').get(learner.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'save_ai_config', result.config.provider, JSON.stringify({ model: result.config.model, enabled: result.config.enabled }));
    return { ok: true, config: result.config, consentModel: Boolean(freshLearner?.consent_model) };
  });

  router.delete('/api/student/ai-config', async (ctx) => {
    const learner = getLearner(ctx);
    deleteLearnerAiConfig(ctx.db, learner.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'delete_ai_config', 'learner', '{}');
    return { ok: true, consentModel: Boolean(learner.consent_model) };
  });

  // 7.5 公式与多步推导分步拆空微支架（仅限已发布训练题，零剧透）
  router.post('/api/student/exercise/:id/step-check', async (ctx) => {
    const row = ctx.db.prepare(`
      SELECT e.*, p.status AS pack_status
      FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE e.id = ?
    `).get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'exercise_not_found', '没有这道题');
    if (row.pack_status !== 'published') throw new HttpError(409, 'pack_unavailable', '该题包当前不可用');
    if (row.role !== 'training') throw new HttpError(403, 'retest_locked', '独立留存测验不提供分步核对支架');
    const stepText = String(ctx.body?.stepText || '').trim();
    if (!stepText) throw new HttpError(400, 'empty_step', '请先写下你的第一步列式、量纲或关键判断思路');
    if (stepText.length > 1200) throw new HttpError(400, 'too_long', '单步核对内容请控制在 1200 字以内');
    const exercise = parseExercise(row);
    return checkStepSetup({ exercise, stepText });
  });

  router.post('/api/student/ai-config/test', async (ctx) => {
    const learner = getLearner(ctx);
    return withAiContext({ db: ctx.db, purpose: 'ai_config_test', learnerId: learner.id }, () => (
      verifyLearnerAiConfig(ctx.db, learner.id, ctx.body || {})
    ));
  });

  router.post('/api/student/ai-config/models', async (ctx) => {
    const learner = getLearner(ctx);
    return fetchAvailableModels(ctx.db, learner.id, ctx.body || {});
  });

  // 8. 自带题目苏格拉底陪练（必须先写初步尝试，AI 老师不直接给答案）
  router.get('/api/student/custom-questions', async (ctx) => {
    const learner = getLearner(ctx);
    const rows = ctx.db.prepare(`
      SELECT cq.*, kp.name AS kp_name
      FROM custom_questions cq
      LEFT JOIN knowledge_points kp ON kp.id = cq.kp_id
      WHERE cq.learner_id = ?
      ORDER BY cq.id DESC LIMIT 30
    `).all(learner.id);
    return {
      items: rows.map((r) => ({
        id: r.id,
        courseId: r.course_id,
        kpId: r.kp_id || null,
        kpName: r.kp_name || '',
        prompt: r.prompt,
        firstTry: r.first_try,
        turns: (() => { try { return JSON.parse(r.turns_json); } catch { return []; } })(),
        correction: r.correction,
        resolved: Boolean(r.resolved),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    };
  });

  router.post('/api/student/custom-questions', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) {
      throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再提交自带题目');
    }
    const prompt = String(ctx.body?.prompt || '').trim();
    const firstTry = String(ctx.body?.firstTry || '').trim();
    const courseId = String(ctx.body?.courseId || '').trim();
    if (prompt.length < 5) throw new HttpError(400, 'prompt_required', '请粘贴完整的题目内容（至少 5 个字）');
    if (firstTry.length < 2) throw new HttpError(400, 'first_try_required', '请先写下你自己的初步思路或卡住的地方，AI 老师才能针对性引导');

    let turn;
    if (allowModelCall(ctx, learner)) {
      try {
        const res = await withAiContext({ db: ctx.db, purpose: 'custom_question_coach', learnerId: learner.id }, () => (
          requestCoach({
            system: CUSTOM_COACH_SYSTEM,
            user: `【学生自带题目】\n${prompt.slice(0, 2000)}\n\n【学生的初步尝试】\n${firstTry.slice(0, 1200)}`,
          })
        ));
        turn = { observation: res.observation, question: res.question, source: 'model', createdAt: nowIso() };
      } catch {
        turn = { ...fallbackCustomCoach(prompt, firstTry, 0), createdAt: nowIso() };
      }
    } else {
      turn = { ...fallbackCustomCoach(prompt, firstTry, 0), createdAt: nowIso() };
    }

    const now = nowIso();
    const turns = [turn];
    const info = ctx.db.prepare(`
      INSERT INTO custom_questions (learner_id, course_id, prompt, first_try, turns_json, correction, resolved, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '', 0, ?, ?)
    `).run(learner.id, courseId, prompt.slice(0, 3000), firstTry.slice(0, 2000), JSON.stringify(turns), now, now);
    return {
      item: { id: Number(info.lastInsertRowid), courseId, prompt, firstTry, turns, correction: '', resolved: false, createdAt: now, updatedAt: now },
    };
  });

  router.post('/api/student/custom-questions/:id/message', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) {
      throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再继续自带题对话');
    }
    const row = ctx.db.prepare('SELECT * FROM custom_questions WHERE id = ? AND learner_id = ?').get(Number(ctx.params.id), learner.id);
    if (!row) throw new HttpError(404, 'not_found', '没有这道自带题目');
    const text = String(ctx.body?.text || '').trim();
    if (!text) throw new HttpError(400, 'empty_message', '请写下你这一步的想法');
    const turns = (() => { try { return JSON.parse(row.turns_json); } catch { return []; } })();

    let reply;
    if (allowModelCall(ctx, learner)) {
      try {
        const history = turns.slice(-4).map((t, i) => `第${i + 1}轮：${t.observation} ${t.question}`).join('\n');
        const res = await withAiContext({ db: ctx.db, purpose: 'custom_question_coach', learnerId: learner.id }, () => (
          requestCoach({
            system: CUSTOM_COACH_SYSTEM,
            user: `【题目】${row.prompt.slice(0, 1500)}\n【历史追问】${history}\n【学生新回复】${text.slice(0, 1200)}`,
          })
        ));
        reply = { studentText: text, observation: res.observation, question: res.question, source: 'model', createdAt: nowIso() };
      } catch {
        reply = { studentText: text, ...fallbackCustomCoach(row.prompt, text, turns.length), createdAt: nowIso() };
      }
    } else {
      reply = { studentText: text, ...fallbackCustomCoach(row.prompt, text, turns.length), createdAt: nowIso() };
    }
    turns.push(reply);
    const now = nowIso();
    ctx.db.prepare('UPDATE custom_questions SET turns_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(turns), now, row.id);
    return { turn: reply, turns };
  });

  router.post('/api/student/custom-questions/:id/resolve', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) {
      throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再归档自带题目');
    }
    const row = ctx.db.prepare('SELECT * FROM custom_questions WHERE id = ? AND learner_id = ?').get(Number(ctx.params.id), learner.id);
    if (!row) throw new HttpError(404, 'not_found', '没有这道自带题目');
    const correction = String(ctx.body?.correction || '').trim();
    if (!correction) throw new HttpError(400, 'correction_required', '请写下你最终想通的解答或总结');
    const courseId = typeof ctx.body?.courseId === 'string' && ctx.body.courseId.trim() ? ctx.body.courseId.trim() : row.course_id;
    let kpId = Number(ctx.body?.kpId) || null;
    if (kpId) {
      const kp = ctx.db.prepare('SELECT id, course_id FROM knowledge_points WHERE id = ?').get(kpId);
      if (!kp || (courseId && kp.course_id !== courseId)) kpId = null;
    }
    const addToReview = Boolean(ctx.body?.addToReview);
    ctx.db.prepare('UPDATE custom_questions SET course_id = ?, kp_id = ?, correction = ?, resolved = 1, updated_at = ? WHERE id = ?')
      .run(courseId, kpId, correction.slice(0, 3000), nowIso(), row.id);
    let reviewQueued = false;
    if (addToReview && kpId) {
      const rv = ensureReviewItemByKp(ctx.db, { learnerId: learner.id, kpId });
      reviewQueued = Boolean(rv.ok);
    }
    return { ok: true, kpId, reviewQueued };
  });

  router.delete('/api/student/custom-questions/:id', async (ctx) => {
    const learner = getLearner(ctx);
    const id = Number(ctx.params.id);
    const row = ctx.db.prepare('SELECT id FROM custom_questions WHERE id = ? AND learner_id = ?').get(id, learner.id);
    if (!row) throw new HttpError(404, 'not_found', '没有这道自带题目');
    ctx.db.prepare('DELETE FROM custom_questions WHERE id = ? AND learner_id = ?').run(id, learner.id);
    return { ok: true, deletedId: id };
  });
}
