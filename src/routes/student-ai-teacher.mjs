// 学生端 AI 老师路由：微讲义、L3 孪生例题拆解、AI 复议、Maker-Checker 变式补题、入课诊断与周报。

import { HttpError } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { withAiContext, requestCompletion } from '../ai/client.mjs';
import { reserveAiCall } from '../ai/budget.mjs';
import { AI_PROVIDERS, PROVIDER_GROUPS, providerById, validateApiBaseUrl } from '../ai/providers.mjs';
import {
  getPublicLearnerAiConfig,
  saveLearnerAiConfig,
  deleteLearnerAiConfig,
  verifyLearnerAiConfig,
} from '../domain/learner-ai-config.mjs';
import {
  getOrBuildConceptGuide,
  generateWorkedExample,
  appealRetestGrade,
  generateVerifiedVariant,
  buildWeeklyReport,
  buildCourseDiagnostic,
} from '../domain/ai-teacher.mjs';
import { getLearner, loadCourse, listTurns, parseExercise, appendTurn } from './shared.mjs';

export default function registerAiTeacher(router) {
  // 1. 知识点 3 分钟微讲义
  router.get('/api/student/ai-teacher/guide/:kpId', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    const kpId = Number(ctx.params.kpId);
    if (!kpId) throw new HttpError(400, 'invalid_kp', '缺少知识点编号');
    const allowModel = Boolean(learner?.consent_model) && reserveAiCall(ctx.ipHash).ok;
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
    const allowModel = Boolean(learner.consent_model) && reserveAiCall(ctx.ipHash).ok;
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

  // 3. 学生对独立复测判分发起 AI 复议申诉
  router.post('/api/student/retest/:attemptId/appeal', async (ctx) => {
    const learner = getLearner(ctx);
    const reason = String(ctx.body?.reason || '').trim();
    if (reason.length < 4) throw new HttpError(400, 'reason_required', '请至少用 4 个字说明你认为应重新核对的理由');
    const allowModel = Boolean(learner.consent_model) && reserveAiCall(ctx.ipHash).ok;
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

  // 4. Maker-Checker 验算自动补题（复习题池耗尽或加练变式题）
  router.post('/api/student/ai-teacher/generate-variant', async (ctx) => {
    const learner = getLearner(ctx);
    const courseCode = String(ctx.body?.course || '').trim();
    const kpId = Number(ctx.body?.kpId);
    if (!courseCode || !kpId) throw new HttpError(400, 'missing_params', '请指定课程与知识点');
    loadCourse(ctx.db, courseCode);
    const budget = reserveAiCall(ctx.ipHash);
    if (!budget.ok) throw new HttpError(429, 'ai_budget_exhausted', '本小时 AI 出题额度已用完，请稍后再试');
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

  // 7. 学生自配 AI API（BYOK）：列出主流供应商目录与个人当前脱敏配置
  router.get('/api/student/ai-config', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    return {
      groups: PROVIDER_GROUPS,
      providers: AI_PROVIDERS,
      config: learner ? getPublicLearnerAiConfig(ctx.db, learner.id) : null,
    };
  });

  router.put('/api/student/ai-config', async (ctx) => {
    const learner = getLearner(ctx);
    const result = saveLearnerAiConfig(ctx.db, learner.id, ctx.body || {});
    if (!result.ok) throw new HttpError(400, 'invalid_ai_config', result.reason);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'save_ai_config', result.config.provider, JSON.stringify({ model: result.config.model, enabled: result.config.enabled }));
    return { ok: true, config: result.config };
  });

  router.delete('/api/student/ai-config', async (ctx) => {
    const learner = getLearner(ctx);
    deleteLearnerAiConfig(ctx.db, learner.id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), 'student', learner.anon_code, 'delete_ai_config', 'learner', '{}');
    return { ok: true };
  });

  router.post('/api/student/ai-config/test', async (ctx) => {
    const learner = getLearner(ctx);
    const result = await withAiContext({ db: ctx.db, purpose: 'ai_config_test', learnerId: learner.id }, () => (
      verifyLearnerAiConfig(ctx.db, learner.id, ctx.body || {})
    ));
    return result;
  });
}
