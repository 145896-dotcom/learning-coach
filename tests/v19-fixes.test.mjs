import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.mjs';
import { openDatabase, nowIso } from '../src/db.mjs';
import { seedDatabase } from '../src/seed/run.mjs';
import { seedKnowledge } from '../src/seed/knowledge-run.mjs';
import { createApp } from '../src/app.mjs';
import { autoGrade } from '../src/domain/scoring.mjs';
import { appealRetestGrade, buildWeeklyReport } from '../src/domain/ai-teacher.mjs';
import { saveLearnerAiConfig } from '../src/domain/learner-ai-config.mjs';
import { withAiContext } from '../src/ai/client.mjs';
import { teacherMastery, recomputeMastery } from '../src/domain/mastery.mjs';
import { validatePack } from '../src/domain/signoff.mjs';
import { ensureReviewItemByKp } from '../src/domain/review.mjs';

function makeTestApp() {
  const db = openDatabase({ file: ':memory:' });
  const seeded = seedDatabase(db, { force: true });
  seedKnowledge(db);
  const creds = seeded?.credentials || [];
  const adminPass = Array.isArray(creds)
    ? creds.find((c) => c.username === 'admin')?.password
    : creds.admin;
  const server = http.createServer(createApp({ db }));
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      const close = () => new Promise((done) => server.close(() => { db.close(); done(); }));
      resolve({ db, credentials: { admin: adminPass }, base, close });
    });
  });
}

async function req(base, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const nextCookie = setCookies.length ? setCookies.map((c) => c.split(';')[0]).join('; ') : cookie;
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text, cookie: nextCookie };
}

test('Bug 1：多评分项客观复测题 AI 复议不得推翻规则 k=0，且空 rubric.items 时 autoGrade 正常回退课程默认项', async () => {
  const db = openDatabase({ file: ':memory:' });
  seedDatabase(db, { force: true });
  seedKnowledge(db);
  try {
    const ts = nowIso();
    const learnerId = Number(db.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-V19-B1', 1, 1, ?, ?)").run(ts, ts).lastInsertRowid);
    const pack = db.prepare("SELECT * FROM pack_versions WHERE course_id = 'programming' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
    const progRetest = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' AND kind = 'program' LIMIT 1").get(pack.id);
    assert.ok(progRetest, '应存在程序设计复测题');

    // 1. 提交一个确定性不通过的错误表达式
    const attemptId = Number(db.prepare(`
      INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, explanation, mode, created_at)
      VALUES (?, 'programming', ?, ?, 'retest_first', 'score > 999999', '我瞎写的理由', 'rule', ?)
    `).run(learnerId, pack.id, progRetest.id, ts).lastInsertRowid);
    db.prepare(`INSERT INTO scores (attempt_id, blind_code, k, l, verdict, source, locked_at, created_at) VALUES (?, 'BL-V19-1', 0, 0, 'fail', 'mixed', ?, ?)`)
      .run(attemptId, ts, ts);

    // 2. 即使假模型试图返回 k=1, l=1，规则也必须钉死 k=0, verdict='fail'
    saveLearnerAiConfig(db, learnerId, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-test-v19-appeal-guard-123456',
      enabled: true,
    });
    const mockBody = JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ k: 1, l: 1, reasons: { l: '解释尚可' }, evidence: '我瞎写的理由' }) } }],
    });
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      text: async () => mockBody,
      json: async () => JSON.parse(mockBody),
    });
    const res = await withAiContext({ db, learnerId }, () => appealRetestGrade(db, {
      learnerId,
      attemptId,
      reason: '我觉得代码和解释都应该通过',
      allowModel: true,
      fetchImpl: mockFetch,
    }));
    assert.equal(res.ok, true);
    assert.equal(res.verdict, 'fail', '客观预置测试不通过时，AI 复议绝不允许改判为 pass');
    const updatedScore = db.prepare('SELECT k, verdict FROM scores WHERE attempt_id = ?').get(attemptId);
    assert.equal(updatedScore.k, 0, 'scores.k 必须由确定性规则锁定为 0');
    assert.equal(updatedScore.verdict, 'fail');

    // 3. 单题 rubric.items 为空数组时，autoGrade 回退课程默认评分项不卡 pending
    const emptyRubricEx = {
      id: progRetest.id,
      kind: 'choice',
      rubric: { items: [] },
      checker: { kind: 'choice', options: [{ id: 'A', text: '对' }, { id: 'B', text: '错' }], answer: 'A' },
    };
    const attempt2 = Number(db.prepare(`
      INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, created_at)
      VALUES (?, 'programming', ?, ?, 'first', 'A', 'rule', ?)
    `).run(learnerId, pack.id, progRetest.id, ts).lastInsertRowid);
    db.prepare(`INSERT INTO scores (attempt_id, blind_code, verdict, source, created_at) VALUES (?, 'BL-V19-2', 'pending', 'unavailable', ?)`)
      .run(attempt2, ts);
    const graded = await autoGrade(db, { attempt: { id: attempt2, body: 'A' }, exercise: emptyRubricEx, courseCode: 'programming', allowModel: false });
    assert.equal(graded.scores.k, 1, '空 rubric.items 应回退课程默认评分项并对 k 正常判分');
  } finally {
    db.close();
  }
});

test('Bug 3 & 建议 4：助教全局匿名编号防重、批量导入、激活码 CSV 导出与分组锁定拦截', async () => {
  const app = await makeTestApp();
  try {
    const login = await req(app.base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: app.credentials.admin },
    });
    const adminCookie = login.cookie;

    // 1. 在 physics 新增 P-GLOB-01，再去 calculus 新增同名编号必须被 409 拦截
    const p1 = await req(app.base, '/api/assistant/participants', {
      method: 'POST',
      cookie: adminCookie,
      body: { course: 'physics', code: 'P-GLOB-01', stratum: 'A' },
    });
    assert.equal(p1.status, 200);
    const pCross = await req(app.base, '/api/assistant/participants', {
      method: 'POST',
      cookie: adminCookie,
      body: { course: 'calculus', code: 'P-GLOB-01', stratum: 'A' },
    });
    assert.equal(pCross.status, 409, '跨课程重复匿名编号必须拦截');
    assert.equal(pCross.json.error.code, 'duplicate_code');

    // 2. 批量导入受试者名单（含重复行与合法行）
    const batch = await req(app.base, '/api/assistant/participants/batch', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        course: 'physics',
        text: 'P-BATCH-01,A\nP-BATCH-02,B\nP-GLOB-01,A\n!!BAD!!,A',
      },
    });
    assert.equal(batch.status, 200);
    assert.equal(batch.json.addedCount, 2);
    assert.equal(batch.json.skippedCount, 2);

    // 3. 导出激活码发放表 CSV（含 UTF-8 BOM 与新增编号）
    const csvRes = await req(app.base, '/api/assistant/participants/export-claims?course=physics', { cookie: adminCookie });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.text.includes('P-BATCH-01'));
    assert.ok(csvRes.text.includes('claim_code'));

    // 4. 分组锁定后，单条新增与批量导入均必须被 409 grouping_locked 拦截
    const grp = await req(app.base, '/api/assistant/grouping', {
      method: 'POST',
      cookie: adminCookie,
      body: { course: 'physics', seed: 'v19-lock' },
    });
    assert.equal(grp.status, 200);
    const lock = await req(app.base, `/api/assistant/grouping/${grp.json.run.id}/lock`, {
      method: 'POST',
      cookie: adminCookie,
      body: { confirmedByTeacher: true },
    });
    assert.equal(lock.status, 200);
    const afterLock = await req(app.base, '/api/assistant/participants', {
      method: 'POST',
      cookie: adminCookie,
      body: { course: 'physics', code: 'P-AFTER-LOCK', stratum: 'A' },
    });
    assert.equal(afterLock.status, 409);
    assert.equal(afterLock.json.error.code, 'grouping_locked');
  } finally {
    await app.close();
  }
});

test('Bug 4 & Bug 8b & 建议 1：周报隔离已锁定受试者且跨版本按题号去重，复习队列返回 14 天负荷预测且拉近远期到期日', async () => {
  const app = await makeTestApp();
  try {
    const ts = nowIso();
    const past100h = new Date(Date.now() - 100 * 3600_000).toISOString();
    const past50h = new Date(Date.now() - 50 * 3600_000).toISOString();

    // 1. 试点受试者已完成唯一一轮复测满 50h，即使有 course_milestones 也不应收到滚动复测提醒
    const partId = Number(app.db.prepare("INSERT INTO participants (course_id, anon_code, claim_code, stratum, group_code, allocation, created_at) VALUES ('english', 'P-V19-PILOT', 'ABC123', 'A', 'coach', 'assigned', ?)").run(ts).lastInsertRowid);
    const pilotLearnerId = Number(app.db.prepare("INSERT INTO learners (anon_code, participant_id, consent_share, consent_model, created_at, last_seen_at) VALUES ('P-V19-PILOT', ?, 1, 0, ?, ?)").run(partId, ts, ts).lastInsertRowid);
    const enPack = app.db.prepare("SELECT id FROM pack_versions WHERE course_id = 'english' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
    const enRetest = app.db.prepare("SELECT id FROM exercises WHERE pack_version_id = ? AND role = 'retest' LIMIT 1").get(enPack.id);
    app.db.prepare("INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, updated_at) VALUES (?, 'english', 3, ?, ?)").run(pilotLearnerId, past100h, past100h);
    app.db.prepare("INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, mode, created_at) VALUES (?, ?, 'english', ?, ?, 'retest_first', 'done', 'rule', ?)").run(pilotLearnerId, partId, enPack.id, enRetest.id, past50h);

    const pilotReport = buildWeeklyReport(app.db, { learnerId: pilotLearnerId });
    assert.ok(!pilotReport.retestAlerts.some((a) => a.courseCode === 'english'), '已完成首轮复测的试点受试者不应收到滚动复测提醒');

    // 2. 复习队列 14 天负荷预测 + ensureReviewItemByKp 拉近远期到期日
    const st = await req(app.base, '/api/student/session', { method: 'POST', body: {} });
    const learnerId = app.db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(st.json.learner.code).id;
    const kp = app.db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'physics' LIMIT 1").get();
    const farDue = new Date(Date.now() + 25 * 86400_000).toISOString();
    app.db.prepare("INSERT INTO review_items (learner_id, kp_id, due_at, stability, difficulty, reps, lapses, state, created_at, updated_at) VALUES (?, ?, ?, 3, 0.3, 3, 0, 'due', ?, ?)")
      .run(learnerId, kp.id, farDue, ts, ts);
    const pulled = ensureReviewItemByKp(app.db, { learnerId, kpId: kp.id, days: 1 });
    assert.equal(pulled.ok, true);
    assert.ok(pulled.dueAt < farDue, '自带题归档入复习应将远期 due_at 拉近至 1 天内');

    const rv = await req(app.base, '/api/student/review', { cookie: st.cookie });
    assert.equal(rv.status, 200);
    assert.equal(rv.json.forecast14d.length, 14, '复习队列应返回 14 天记忆负荷预测数组');
    assert.equal(rv.json.forecast14d.reduce((s, d) => s + d.count, 0), 1);
  } finally {
    await app.close();
  }
});

test('Bug 5/6/7 & 建议 3/7：班级掌握度跨课组别隔离、重放防错位、质量门拦空数值、等效复测卷 API 与保留期巡检', async () => {
  const app = await makeTestApp();
  try {
    const login = await req(app.base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: app.credentials.admin },
    });
    const adminCookie = login.cookie;
    const ts = nowIso();

    // 1. Bug 5：英语课 coach 受试者去练物理，不应污染物理课的 coach 分组统计
    const enPart = Number(app.db.prepare("INSERT INTO participants (course_id, anon_code, claim_code, stratum, group_code, allocation, created_at) VALUES ('english', 'P-V19-EN-ONLY', 'XYZ789', 'A', 'coach', 'assigned', ?)").run(ts).lastInsertRowid);
    const learnerId = Number(app.db.prepare("INSERT INTO learners (anon_code, participant_id, consent_share, consent_model, created_at, last_seen_at) VALUES ('P-V19-EN-ONLY', ?, 1, 0, ?, ?)").run(enPart, ts, ts).lastInsertRowid);
    const phyKp = app.db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'physics' LIMIT 1").get();
    app.db.prepare("INSERT INTO mastery_events (learner_id, kp_id, attempt_id, kind, score, created_at) VALUES (?, ?, NULL, 'scaffolded', 1, ?)").run(learnerId, phyKp.id, ts);
    recomputeMastery(app.db, learnerId, phyKp.id);
    const phyMastery = teacherMastery(app.db, 'physics');
    const kpRow = phyMastery.kps.find((k) => k.id === phyKp.id);
    assert.equal(kpRow.groups.coach.learners, 0, '英语课受试者不应被计入物理课的 coach 试点实验组');

    // 2. Bug 7：validatePack 拦截 expected 为空字符串 "" 的数值题
    const draft = await req(app.base, '/api/teacher/packs/physics/new-version', { method: 'POST', body: {}, cookie: adminCookie });
    const draftId = draft.json.pack.id;
    app.db.prepare(`
      INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, 'NUM-EMPTY-1', 'training', 'numeric', '空答案数值题', '材料', '求值', '', '{"items":[{"key":"k","label":"准确"}]}', '{}', '{}', '解析不少于二十个字符用于通过解析长度检查', '{"kind":"numeric","expected":"","tolerance":0.01}', '', 999)
    `).run(draftId);
    const val = validatePack(app.db, draftId);
    assert.ok(val.severe.some((s) => s.code === 'numeric_expected_missing'), '空字符串 expected 必须被发布质量门拦截');

    // 3. 建议 3：等效复测卷管理 API（GET / POST / DELETE）
    const forms0 = await req(app.base, '/api/teacher/retest-forms?course=physics', { cookie: adminCookie });
    assert.equal(forms0.status, 200);
    assert.ok(forms0.json.availableRetests.length >= 1);
    const createdForm = await req(app.base, '/api/teacher/retest-forms', {
      method: 'POST',
      cookie: adminCookie,
      body: { course: 'physics', code: 'V19A', label: 'V19 A 卷', exerciseCodes: [forms0.json.availableRetests[0].code], active: true },
    });
    assert.equal(createdForm.status, 200);
    assert.ok(createdForm.json.forms.some((f) => f.code === 'V19A'));
    const delForm = await req(app.base, `/api/teacher/retest-forms/${createdForm.json.formId}`, { method: 'DELETE', cookie: adminCookie });
    assert.equal(delForm.status, 200);

    // 4. 建议 7：管理员只读保留期干跑巡检接口
    const retPrev = await req(app.base, '/api/admin/retention-preview', { cookie: adminCookie });
    assert.equal(retPrev.status, 200);
    assert.equal(retPrev.json.dryRun, true);
    assert.equal(typeof retPrev.json.expiredCount, 'number');
  } finally {
    await app.close();
  }
});

test('Bug 2 & Bug 8a & 建议 8：前端关键契约与离线缓存版本检查', () => {
  const sfSrc = readFileSync(join(ROOT, 'public/actions/study-flow-actions.js'), 'utf8');
  assert.match(sfSrc, /drill-error-tag[\s\S]{0,2200}ex\.kpIds/, '错因专项连练必须读取 /api/student/exercises 返回的 ex.kpIds');

  const askSrc = readFileSync(join(ROOT, 'public/views/ask.js'), 'utf8');
  assert.match(askSrc, /getDraft\('ask:course'\)/, '自带题新建表单必须持久化所选课程');

  const swSrc = readFileSync(join(ROOT, 'public/sw.js'), 'utf8');
  const swMatch = /CACHE_NAME\s*=\s*'lc-shell-v(\d+)'/.exec(swSrc);
  assert.ok(swMatch && Number(swMatch[1]) >= 19, 'sw.js 离线缓存版本应不低于 lc-shell-v19');
});
