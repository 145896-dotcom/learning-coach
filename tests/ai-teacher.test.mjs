import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.mjs';
import { seedDatabase } from '../src/seed/run.mjs';
import { seedBooks } from '../src/seed/books-run.mjs';
import { seedKnowledge } from '../src/seed/knowledge-run.mjs';
import { config } from '../src/config.mjs';
import {
  getOrBuildConceptGuide,
  generateWorkedExample,
  recordCourseMilestone,
  generateVerifiedVariant,
  appealRetestGrade,
  buildWeeklyReport,
  buildCourseDiagnostic,
} from '../src/domain/ai-teacher.mjs';

const db = openDatabase({ file: ':memory:' });
seedDatabase(db, { quiet: true });
seedBooks(db, { quiet: true });
seedKnowledge(db, { quiet: true });

function makeLearner(code) {
  const now = new Date().toISOString();
  const id = Number(db.prepare(`
    INSERT INTO learners (anon_code, consent_share, consent_model, is_demo, created_at, last_seen_at)
    VALUES (?, 1, 1, 1, ?, ?)
  `).run(code, now, now).lastInsertRowid);
  return { id, code };
}

test('AI 老师 3 分钟微讲义：生成、缓存并附带关联教材', async () => {
  const kp = db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'english' LIMIT 1").get();
  assert.ok(kp);
  const first = await getOrBuildConceptGuide(db, { kpId: kp.id, allowModel: false });
  assert.ok(first.summary.length > 10);
  assert.ok(first.keyPoints.length >= 2);
  assert.ok(Array.isArray(first.books));
  const second = await getOrBuildConceptGuide(db, { kpId: kp.id, allowModel: false });
  assert.equal(second.summary, first.summary, '第二次读取应命中 concept_guides 缓存');
});

test('L3 孪生例题破局：规则兜底生成同构例题且不泄露原题答案', async () => {
  const ex = {
    kind: 'program',
    title: '边界判断',
    material: '成绩满 60 分及格',
    question: '写出及格条件',
    checker: { answer: 'score >= 60' },
  };
  const result = await generateWorkedExample({ exercise: ex, attempt: { body: 'score > 60' }, allowModel: false });
  assert.ok(result.title.includes('同构例题'));
  assert.ok(result.steps.length >= 2);
  assert.ok(!result.examplePrompt.includes('score >= 60'), '同构例题不能泄露原题答案');
  assert.ok(result.transferQuestion.length > 5);
});

test('自主学习里程碑：完成 2 道不同训练题自动开启 48h 留存测验（无需真人助教）', () => {
  const learner = makeLearner('AI-AUTO-01');
  const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = 'english' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
  const exs = db.prepare("SELECT id FROM exercises WHERE pack_version_id = ? AND role = 'training' ORDER BY sort_order LIMIT 2").all(pack.id);
  const now = new Date().toISOString();

  db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
              VALUES (?, 'english', ?, ?, 'first', 'first try 1', 'rule', 0, ?)`).run(learner.id, pack.id, exs[0].id, now);
  const m1 = recordCourseMilestone(db, { learnerId: learner.id, courseCode: 'english' });
  assert.equal(m1.completed_count, 1);
  assert.equal(m1.completed_at, null, '完成 1 题时尚未达到 2 题里程碑');

  db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
              VALUES (?, 'english', ?, ?, 'first', 'first try 2', 'rule', 0, ?)`).run(learner.id, pack.id, exs[1].id, now);
  const m2 = recordCourseMilestone(db, { learnerId: learner.id, courseCode: 'english' });
  assert.equal(m2.completed_count, 2);
  assert.ok(m2.completed_at, '完成 2 题后应自动写入里程碑时间');
  assert.ok(m2.retest_due_at, '完成 2 题后应自动排期 48h 留存测验');

  const diag = buildCourseDiagnostic(db, { learnerId: learner.id, courseCode: 'english' });
  assert.equal(diag.milestone.completedCount, 2);
  assert.ok(diag.kps.length > 0);
});

test('Maker-Checker 双重盲测验算：答案一致自动入库，不一致则拦截不入库', async () => {
  const prevUrl = config.ai.baseUrl;
  const prevKey = config.ai.apiKey;
  const prevModel = config.ai.model;
  config.ai.baseUrl = 'https://mock-ai.local/v1';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'mock-model';
  try {
    const kp = db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'english' LIMIT 1").get();
    const mkResp = (obj) => ({
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
      },
    });
    const sampleQuestion = {
      title: '测试变式题：范围限定',
      material: '10 位受访者中有 6 位支持延长开放时间。',
      question: '哪一句表述最贴合材料？',
      options: [
        { id: 'A', text: '所有人都要求通宵开放' },
        { id: 'B', text: '10 位受访者中有 6 位支持延长开放时间' },
        { id: 'C', text: '没人关心开放时间' },
        { id: 'D', text: '只有 1 个人支持延长' },
      ],
      answer: 'B',
      explain: 'B 选项准确引用了调查人数 10 与支持人数 6，没有夸大范围。',
    };

    // 1. Maker=B, Checker=B -> 验算通过并入库
    let callIdx = 0;
    const passFetch = async () => {
      callIdx += 1;
      return callIdx === 1 ? mkResp(sampleQuestion) : mkResp({ answer: 'B', reason: 'B 与材料数字一致' });
    };
    const okRes = await generateVerifiedVariant(db, { courseCode: 'english', kpId: kp.id, allowModel: true, fetchImpl: passFetch });
    assert.equal(okRes.ok, true);
    assert.ok(okRes.exercise.code.startsWith('AI-'));
    const inDb = db.prepare('SELECT id FROM exercises WHERE id = ?').get(okRes.exercise.id);
    assert.ok(inDb, '验算通过的变式题应写入 exercises');

    // 2. Maker=B, Checker=C -> 验算不一致，拦截不入库
    const beforeCount = db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n;
    let callIdx2 = 0;
    const rejectFetch = async () => {
      callIdx2 += 1;
      return callIdx2 === 1 ? mkResp({ ...sampleQuestion, title: '冲突题' }) : mkResp({ answer: 'C', reason: '分歧' });
    };
    const rejRes = await generateVerifiedVariant(db, { courseCode: 'english', kpId: kp.id, allowModel: true, fetchImpl: rejectFetch });
    assert.equal(rejRes.ok, false);
    const afterCount = db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n;
    assert.equal(afterCount, beforeCount, '盲测验算不一致的题目绝不能入库');
  } finally {
    config.ai.baseUrl = prevUrl;
    config.ai.apiKey = prevKey;
    config.ai.model = prevModel;
  }
});

test('AI 复议申诉与每周学情诊断书正常工作', async () => {
  const learner = makeLearner('AI-APPEAL-01');
  const ex = db.prepare("SELECT id, pack_version_id FROM exercises WHERE role = 'retest' LIMIT 1").get();
  const now = new Date().toISOString();
  const attemptId = Number(db.prepare(`
    INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
    VALUES (?, 'english', ?, ?, 'retest_first', 'my test answer', 'rule', 0, ?)
  `).run(learner.id, ex.pack_version_id, ex.id, now).lastInsertRowid);
  db.prepare(`
    INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, locked_at, created_at)
    VALUES (?, ?, 'fail', 'initial', 'rule', ?, ?)
  `).run(attemptId, `B-APP-${attemptId}`, now, now);

  const r1 = await appealRetestGrade(db, { learnerId: learner.id, attemptId, reason: '我的表述和评分点等价', allowModel: false });
  assert.equal(r1.ok, true);
  const r2 = await appealRetestGrade(db, { learnerId: learner.id, attemptId, reason: '再次申诉', allowModel: false });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'already_appealed');

  const report = buildWeeklyReport(db, { learnerId: learner.id });
  assert.ok(typeof report.advice === 'string' && report.advice.length > 5);
  assert.equal(typeof report.stats.firstAttempts, 'number');
});

test('学生自配 AI API（BYOK）：主流供应商目录、SSRF 防护、AES-256-GCM 加密与 Anthropic 原生协议调用', async () => {
  const { AI_PROVIDERS, validateApiBaseUrl } = await import('../src/ai/providers.mjs');
  const { saveLearnerAiConfig, getPublicLearnerAiConfig, resolveLearnerAiConfig, deleteLearnerAiConfig } = await import('../src/domain/learner-ai-config.mjs');
  const { withAiContext, requestCompletion } = await import('../src/ai/client.mjs');

  assert.ok(AI_PROVIDERS.length >= 20, '应收录至少 20 家主流 AI 供应商');
  assert.equal(validateApiBaseUrl('http://169.254.169.254/latest').ok, false, '必须拦截云元数据 SSRF');
  assert.equal(validateApiBaseUrl('https://192.168.1.10/v1').ok, false, '远程供应商必须拦截内网 IP');
  assert.equal(validateApiBaseUrl('http://api.deepseek.com/v1').ok, false, '远程接口必须强制 https');
  assert.equal(validateApiBaseUrl('http://127.0.0.1:11434/v1', { allowLocalhost: true }).ok, true, '本机 Ollama 允许 localhost');

  const learner = makeLearner('AI-BYOK-01');
  const saved = saveLearnerAiConfig(db, learner.id, {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-latest',
    apiKey: 'sk-ant-secret-key-9876',
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.config.hasKey, true);
  assert.equal(saved.config.keyHint, 'sk-a****9876');
  assert.ok(!JSON.stringify(saved.config).includes('sk-ant-secret-key-9876'), '对外配置绝不能暴露明文密钥');

  // 留空 apiKey 更新模型时应保留原密钥
  const updated = saveLearnerAiConfig(db, learner.id, {
    provider: 'anthropic',
    model: 'claude-3-5-haiku-latest',
    apiKey: '',
  });
  assert.equal(updated.ok, true);
  const resolved = resolveLearnerAiConfig(db, learner.id);
  assert.equal(resolved.apiKey, 'sk-ant-secret-key-9876');
  assert.equal(resolved.protocol, 'anthropic');

  // 验证 withAiContext 优先使用学生 BYOK 且走 Anthropic 原生 /messages 协议
  let capturedUrl = '';
  let capturedHeaders = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    return {
      ok: true,
      status: 200,
      async json() {
        return { content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 5, output_tokens: 2 } };
      },
    };
  };
  const reply = await withAiContext({ db, learnerId: learner.id, purpose: 'byok_test' }, () => (
    requestCompletion({ system: 'sys', user: 'hi', fetchImpl: mockFetch })
  ));
  assert.equal(reply.content, 'OK');
  assert.equal(capturedUrl, 'https://api.anthropic.com/v1/messages');
  assert.equal(capturedHeaders['x-api-key'], 'sk-ant-secret-key-9876');

  deleteLearnerAiConfig(db, learner.id);
  assert.equal(getPublicLearnerAiConfig(db, learner.id), null);
});

test('AI API 三步配置检验：缺参拦截、401 友好提示、三步通过并持久化 verifiedAt、改模型重置状态', async () => {
  const { saveLearnerAiConfig, verifyLearnerAiConfig, getPublicLearnerAiConfig } = await import('../src/domain/learner-ai-config.mjs');
  const learner = makeLearner('AI-VERIFY-01');

  // 1. 缺少 Key 时在第 1 步拦截
  const miss = await verifyLearnerAiConfig(db, learner.id, { provider: 'deepseek', model: 'deepseek-chat', apiKey: '' });
  assert.equal(miss.ok, false);
  assert.equal(miss.steps[0].key, 'params');
  assert.equal(miss.steps[0].ok, false);

  // 先保存一套配置
  saveLearnerAiConfig(db, learner.id, { provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-verify-123456' });
  assert.equal(getPublicLearnerAiConfig(db, learner.id).verifiedAt, null);

  // 2. 模拟 HTTP 401 鉴权失败 -> 给出友好中文提示并落库 lastTestOk = false
  const fail401 = await verifyLearnerAiConfig(db, learner.id, {}, {
    fetchImpl: async () => ({ ok: false, status: 401, async text() { return 'invalid api key'; } }),
  });
  assert.equal(fail401.ok, false);
  assert.equal(fail401.steps.length, 3);
  assert.equal(fail401.steps[0].ok, true);
  assert.equal(fail401.steps[1].ok, false);
  assert.ok(fail401.message.includes('401'));
  assert.equal(getPublicLearnerAiConfig(db, learner.id).lastTestOk, false);

  // 3. 模拟三步全部通过（返回合法 JSON）-> 持久化 verifiedAt 与 lastTestOk = true
  const passAll = await verifyLearnerAiConfig(db, learner.id, {}, {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: '{"status":"ok","greeting":"AI老师已就绪"}' } }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
      },
    }),
  });
  assert.equal(passAll.ok, true);
  assert.equal(passAll.fullyVerified, true);
  assert.equal(passAll.steps.every((s) => s.ok), true);
  const afterPass = getPublicLearnerAiConfig(db, learner.id);
  assert.ok(afterPass.verifiedAt);
  assert.equal(afterPass.lastTestOk, true);

  // 4. 修改模型后，verifiedAt 自动重置为 null（提示重新检验）
  saveLearnerAiConfig(db, learner.id, { provider: 'deepseek', model: 'deepseek-reasoner', apiKey: '' });
  assert.equal(getPublicLearnerAiConfig(db, learner.id).verifiedAt, null);
});

test('推理模型自动省略 temperature 并放宽 max_tokens；自主里程碑生成 48h 站内提醒；拉取模型列表与个人账本', async () => {
  const { isReasoningModel, requestCompletion, withAiContext } = await import('../src/ai/client.mjs');
  const { saveLearnerAiConfig, fetchAvailableModels, learnerAiUsageSummary } = await import('../src/domain/learner-ai-config.mjs');
  const { generateNotifications } = await import('../src/domain/notifications.mjs');

  assert.equal(isReasoningModel('deepseek-reasoner'), true);
  assert.equal(isReasoningModel('o3-mini'), true);
  assert.equal(isReasoningModel('deepseek-chat'), false);

  const learner = makeLearner('AI-REASON-01');
  saveLearnerAiConfig(db, learner.id, { provider: 'deepseek', model: 'deepseek-reasoner', apiKey: 'sk-reason-999' });

  let sentBody = null;
  const mockFetch = async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [{ message: { content: 'OK', reasoning_content: 'step-by-step' } }],
          usage: { prompt_tokens: 12, completion_tokens: 34 },
        };
      },
    };
  };
  const res = await withAiContext({ db, learnerId: learner.id, purpose: 'reason_test' }, () => (
    requestCompletion({ system: 'sys', user: 'hi', maxTokens: 500, fetchImpl: mockFetch })
  ));
  assert.equal(res.reasoning, 'step-by-step');
  assert.equal(sentBody.temperature, undefined, '推理模型不应传 temperature');
  assert.ok(sentBody.max_tokens >= 2048, '推理模型 max_tokens 应放宽至 >= 2048');

  // 拉取 /models 列表
  const modelsRes = await fetchAvailableModels(db, learner.id, {}, {
    fetchImpl: async () => ({ ok: true, status: 200, async json() { return { data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }; } }),
  });
  assert.equal(modelsRes.ok, true);
  assert.deepEqual(modelsRes.models, ['deepseek-chat', 'deepseek-reasoner']);

  // 个人用量小账本
  const usage = learnerAiUsageSummary(db, learner.id, { days: 7 });
  assert.equal(typeof usage.calls, 'number');

  // 自主里程碑满 48h 自动触发站内提醒
  const past = new Date(Date.now() - 50 * 3600 * 1000).toISOString();
  const due = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  db.prepare(`
    INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, retest_due_at, updated_at)
    VALUES (?, 'english', 2, ?, ?, ?)
  `).run(learner.id, past, due, past);
  const notifRes = generateNotifications(db, new Date());
  assert.ok(notifRes.created >= 1);
  const rows = db.prepare('SELECT * FROM notifications WHERE learner_id = ?').all(learner.id);
  assert.ok(rows.some((r) => r.kind === 'retest_due' && r.title.includes('48 小时')));
});

test('v4 回归：推理过程透传至 coach_turns；隐私导出含自带题/里程碑/脱敏 AI 配置且不泄密', async () => {
  const { requestCoach, withAiContext } = await import('../src/ai/client.mjs');
  const { saveLearnerAiConfig } = await import('../src/domain/learner-ai-config.mjs');
  const { appendTurn, listTurns } = await import('../src/routes/shared.mjs');
  const { exportLearnerData } = await import('../src/domain/privacy.mjs');

  const learner = makeLearner('AI-V4-01');
  const secretKey = 'sk-v4-super-secret-token-7788';
  saveLearnerAiConfig(db, learner.id, { provider: 'deepseek', model: 'deepseek-reasoner', apiKey: secretKey });

  // 1. 验证 requestCoach 透传 reasoning，且 appendTurn/listTurns 持久化并回显
  const coached = await withAiContext({ db, learnerId: learner.id, purpose: 'coach_reason' }, () => (
    requestCoach({
      system: 'sys',
      user: 'user',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [{
              message: {
                content: '{"observation":"先看条件边界","question":"这里能取等号吗？"}',
                reasoning_content: '第一步分析边界条件，第二步构造反问',
              },
            }],
            usage: { prompt_tokens: 10, completion_tokens: 20 },
          };
        },
      }),
    })
  ));
  assert.equal(coached.reasoning, '第一步分析边界条件，第二步构造反问');

  const now = new Date().toISOString();
  const ex = db.prepare("SELECT id, pack_version_id FROM exercises WHERE role = 'training' LIMIT 1").get();
  const attInfo = db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, created_at)
    VALUES (?, 'english', ?, ?, 'first', 'my try', 'model', ?)`).run(learner.id, ex.pack_version_id, ex.id, now);
  const attId = Number(attInfo.lastInsertRowid);
  appendTurn(db, attId, {
    kind: 'feedback',
    observation: coached.observation,
    question: coached.question,
    reasoning: coached.reasoning,
    source: 'model',
  });
  const turns = listTurns(db, attId);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].reasoning, '第一步分析边界条件，第二步构造反问');

  // 2. 验证 exportLearnerData 包含 customQuestions / courseMilestones / 脱敏 aiConfig 且绝不含明文 Key
  db.prepare(`INSERT INTO custom_questions (learner_id, course_id, prompt, first_try, turns_json, created_at, updated_at)
    VALUES (?, 'calculus', '求极限 lim x->0 sin(x)/x', '我觉得是 0', '[]', ?, ?)`).run(learner.id, now, now);
  db.prepare(`INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, retest_due_at, updated_at)
    VALUES (?, 'calculus', 2, ?, ?, ?)`).run(learner.id, now, now, now);

  const exported = exportLearnerData(db, learner.id);
  assert.equal(exported.customQuestions.length, 1);
  assert.equal(exported.courseMilestones.length, 1);
  assert.equal(exported.aiConfig.provider, 'deepseek');
  assert.equal(exported.aiConfig.hasKey, true);
  assert.ok(!JSON.stringify(exported).includes(secretKey), '导出 JSON 绝不能泄露明文 API Key');
});

test('v5 回归：SSRF 拦 IPv6 映射与禁重定向；BYOK 自动授权写 consent_events；richText 围栏代码块隔离 $', async () => {
  const { validateApiBaseUrl } = await import('../src/ai/providers.mjs');
  const { requestCompletion, withAiContext } = await import('../src/ai/client.mjs');
  const { saveLearnerAiConfig, fetchAvailableModels } = await import('../src/domain/learner-ai-config.mjs');
  const { richText } = await import('../public/lib/core.js');

  // 1. IPv6 内网与 IPv4 映射地址拦截
  assert.equal(validateApiBaseUrl('https://[::ffff:127.0.0.1]/v1').ok, false);
  assert.equal(validateApiBaseUrl('https://[::ffff:7f00:1]/v1').ok, false);
  assert.equal(validateApiBaseUrl('https://[fc00::1]/v1').ok, false);
  assert.equal(validateApiBaseUrl('https://[fe80::1]/v1').ok, false);
  assert.equal(validateApiBaseUrl('https://100.64.0.1/v1').ok, false);

  // 2. BYOK 启用自动开启 consent_model 时必须写 consent_events
  const learner = makeLearner('AI-V5-01');
  db.prepare('UPDATE learners SET consent_model = 0 WHERE id = ?').run(learner.id);
  saveLearnerAiConfig(db, learner.id, { provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-v5-123456' });
  const ce = db.prepare("SELECT * FROM consent_events WHERE learner_id = ? AND purpose = 'model'").all(learner.id);
  assert.equal(ce.length, 1);
  assert.equal(ce[0].granted, 1);

  // 3. requestCompletion 与 fetchAvailableModels 均传递 redirect: 'error'
  let reqRedirect = null;
  await withAiContext({ db, learnerId: learner.id, purpose: 'v5_redirect' }, () => (
    requestCompletion({
      system: 'sys',
      user: 'hi',
      fetchImpl: async (_url, init) => {
        reqRedirect = init.redirect;
        return { ok: true, status: 200, async json() { return { choices: [{ message: { content: 'ok' } }] }; } };
      },
    })
  ));
  assert.equal(reqRedirect, 'error');

  let modelsRedirect = null;
  await fetchAvailableModels(db, learner.id, {}, {
    fetchImpl: async (_url, init) => {
      modelsRedirect = init.redirect;
      return { ok: true, status: 200, async json() { return { data: [{ id: 'deepseek-chat' }] }; } };
    },
  });
  assert.equal(modelsRedirect, 'error');

  // 4. richText 围栏代码块安全转义且不被 $ 拆坏
  const html = richText('示例：\n```bash\necho $HOME and $USER <script>\n```\n行内 `x >= 0`');
  assert.ok(html.includes('<pre class="code-block"><code>echo $HOME and $USER &lt;script&gt;</code></pre>'));
  assert.ok(html.includes('<code class="inline-code">x &gt;= 0</code>'));
});

test('v12 回归：分步列式零剧透核对、高自信错题周报预警与启动自动备份补跑', async () => {
  const { checkStepSetup, buildWeeklyReport } = await import('../src/domain/ai-teacher.mjs');
  const { ensureRecentAutoBackup } = await import('../src/backup.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  // 1. 分步列式核对：单位缺失提醒 + 不泄露数值答案
  const numEx = {
    kind: 'numeric',
    referenceAnswer: '42.5 m/s',
    checker: { type: 'numeric', value: 42.5, unit: 'm/s' },
  };
  const missingUnit = checkStepSetup({ exercise: numEx, stepText: '由动能定理 v = sqrt(2gh)' });
  assert.equal(missingUnit.status, 'check_unit');
  assert.ok(!JSON.stringify(missingUnit).includes('42.5'), '分步核对不得泄露参考数值');
  const withUnit = checkStepSetup({ exercise: numEx, stepText: 'v = sqrt(2gh)，单位用 m/s' });
  assert.equal(withUnit.status, 'aligned');

  // 2. 周报包含高自信错题（overconfidentMistakes）
  const learner = makeLearner('AI-V12-CONF');
  const ex = db.prepare(`SELECT e.id, pv.course_id, e.pack_version_id FROM exercises e
    JOIN pack_versions pv ON pv.id = e.pack_version_id WHERE e.role = 'training' LIMIT 1`).get();
  const now = new Date().toISOString();
  const att = db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, confidence, created_at)
    VALUES (?, ?, ?, ?, 'first', 'wrong try', 'rule', 'sure', ?)`).run(learner.id, ex.course_id, ex.pack_version_id, ex.id, now);
  db.prepare(`INSERT INTO attempt_metrics (attempt_id, verdict, findings_json, updated_at) VALUES (?, 'deny', '[]', ?)`)
    .run(Number(att.lastInsertRowid), now);
  const report = buildWeeklyReport(db, { learnerId: learner.id });
  assert.ok(report.overconfidentMistakes.length >= 1, '周报应统计高自信错题列表');
  assert.ok(String(report.advice || '').includes('很有把握') || String(report.advice || '').includes('高自信'), '周报建议应提示高自信盲区');

  // 3. ensureRecentAutoBackup：缺备份时立即补跑，24h 内不重复创建
  const { config } = await import('../src/config.mjs');
  const prevBackupDir = config.backupDir;
  const bDir = mkdtempSync(join(tmpdir(), 'lc-autobackup-'));
  config.backupDir = bDir;
  try {
    const first = ensureRecentAutoBackup(db, { keep: 3, maxAgeMs: 24 * 3600 * 1000 });
    assert.equal(first.ok, true);
    assert.equal(first.skipped, false);
    assert.ok(first.name?.endsWith('-auto.db'));
    const second = ensureRecentAutoBackup(db, { keep: 3, maxAgeMs: 24 * 3600 * 1000 });
    assert.equal(second.ok, true);
    assert.equal(second.skipped, true);
  } finally {
    config.backupDir = prevBackupDir;
    rmSync(bDir, { recursive: true, force: true });
  }
});
