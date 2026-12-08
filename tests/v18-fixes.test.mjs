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
import { assess } from '../src/domain/checker.mjs';
import { assignForm, upsertForm } from '../src/domain/retest-forms.mjs';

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

test('Bug 4：numericAssess 单字母物理单位边界校验与科学计数法保护', () => {
  const exSec = { kind: 'numeric', checker: { kind: 'numeric', expected: 9.8, tolerance: 0.01, unit: 's' } };
  // "answer" 含字母 s，但学生根本没写单位，绝不能误判 accept
  const missSec = assess(exSec, 'answer = 9.8');
  assert.notEqual(missSec.verdict, 'accept', '未写单位时单词中的 s 不应通过校验');
  assert.equal(assess(exSec, '9.8s').verdict, 'accept');
  assert.equal(assess(exSec, 'answer = 9.8 s').verdict, 'accept');

  const exMeter = { kind: 'numeric', checker: { kind: 'numeric', expected: 5, tolerance: 0.01, unit: 'm' } };
  assert.notEqual(assess(exMeter, 'sum = 5').verdict, 'accept', 'sum 中的 m 不应误判为米');
  assert.equal(assess(exMeter, 'sum = 5 m').verdict, 'accept');

  // 单位为元电荷 e 时，科学计数法 1.6e-19 不应被劈裂为 1.6 与 -19
  const exCharge = { kind: 'numeric', checker: { kind: 'numeric', expected: 1.6e-19, tolerance: 1e-21, unit: 'e' } };
  assert.notEqual(assess(exCharge, '1.6e-19').verdict, 'accept', '仅含科学计数法 e 时不应误判已写单位 e');
  assert.equal(assess(exCharge, '1.6e-19 e').verdict, 'accept', '科学计数法后跟单位 e 应正确提取数值并通过');
});

test('Bug 2：题包升级发版后等效复测卷自动映射新题，且滚动复测跨版本按题号去重', async () => {
  const app = await makeTestApp();
  try {
    const login = await req(app.base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: app.credentials.admin },
    });
    assert.equal(login.status, 200);
    const adminCookie = login.cookie;

    // 1. 查看 physics 当前已发布复测题并配置等效卷
    const v1Pack = app.db.prepare("SELECT * FROM pack_versions WHERE course_id = 'physics' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
    const v1Retests = app.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order, id").all(v1Pack.id);
    assert.ok(v1Retests.length >= 1, 'physics 至少应有 1 道复测题');
    upsertForm(app.db, { courseCode: 'physics', code: 'V18-F1', label: 'V18 等效卷', exerciseCodes: [v1Retests[0].code], active: true });

    // 2. 新建草稿 v2，修改复测题标题并发布 v2
    const draftRes = await req(app.base, '/api/teacher/packs/physics/new-version', { method: 'POST', body: {}, cookie: adminCookie });
    assert.equal(draftRes.status, 200);
    const v2Id = draftRes.json.pack.id;
    const v2Retest = app.db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND code = ?").get(v2Id, v1Retests[0].code);
    assert.ok(v2Retest && v2Retest.id !== v1Retests[0].id);

    await req(app.base, `/api/teacher/exercises/${v2Retest.id}`, {
      method: 'PATCH',
      body: { title: 'V2 更新后的复测题标题' },
      cookie: adminCookie,
    });
    await req(app.base, `/api/teacher/packs/${v2Id}/signoff`, { method: 'POST', body: {}, cookie: adminCookie });
    const pubRes = await req(app.base, `/api/teacher/packs/${v2Id}/publish`, { method: 'POST', body: {}, cookie: adminCookie });
    assert.equal(pubRes.status, 200);

    // 验证等效复测卷已自动指向 v2 新题而非已归档的 v1 旧题
    const assigned = assignForm(app.db, { courseCode: 'physics', anonCode: 'L-V18-FORM' });
    assert.ok(assigned);
    assert.equal(assigned.items[0].exercise_id, v2Retest.id);
    assert.equal(assigned.items[0].title, 'V2 更新后的复测题标题');

    // 3. 验证滚动复测跨版本按题号去重：自学者在 v1 考过 v1Retests[0] 后，升级到 v2 满 48h 时不应再次抽到同一 code
    const stLogin = await req(app.base, '/api/student/session', { method: 'POST', body: {} });
    const stCookie = stLogin.cookie;
    const learnerId = app.db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(stLogin.json.learner.code).id;
    const past100h = new Date(Date.now() - 100 * 3600_000).toISOString();
    const past50h = new Date(Date.now() - 50 * 3600_000).toISOString();
    app.db.prepare('UPDATE learners SET consent_share = 1 WHERE id = ?').run(learnerId);
    app.db.prepare(`
      INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, updated_at)
      VALUES (?, 'physics', 3, ?, ?)
    `).run(learnerId, past100h, past100h);
    app.db.prepare(`
      INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, created_at)
      VALUES (?, 'physics', ?, ?, 'retest_first', 'A', 'rule', ?)
    `).run(learnerId, v1Pack.id, v1Retests[0].id, past50h);

    const retestGet = await req(app.base, '/api/student/retest?course=physics', { cookie: stCookie });
    assert.equal(retestGet.status, 200);
    const offeredCodes = (retestGet.json.exercises || []).map((e) => e.code);
    assert.ok(!offeredCodes.includes(v1Retests[0].code), `滚动复测不应重复抽考旧版已考题号 ${v1Retests[0].code}`);
  } finally {
    await app.close();
  }
});

test('Bug 5：多题复测卷提交时 autoGraded.done 聚合全部题目，不因首题客观通过而掩盖后续 pending', async () => {
  const app = await makeTestApp();
  try {
    const pack = app.db.prepare("SELECT * FROM pack_versions WHERE course_id = 'physics' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
    const ts = nowIso();
    const choiceId = Number(app.db.prepare(`
      INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, 'RT-MIX-1', 'retest', 'choice', '客观复测题', '材料', '选 A', '', '{"items":[{"key":"k","label":"选择正确"}],"passAll":true}', '{}', '{}', '解析', '{"kind":"choice","options":[{"id":"A","text":"对"},{"id":"B","text":"错"}],"answer":"A"}', '', 901)
    `).run(pack.id).lastInsertRowid);
    const openId = Number(app.db.prepare(`
      INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, 'RT-MIX-2', 'retest', 'open', '开放复测题', '材料', '简述原理', '', '{"items":[{"key":"k","label":"核心原理"},{"key":"l","label":"举例"}],"passAll":true}', '{}', '{}', '解析', '{"kind":"open"}', '', 902)
    `).run(pack.id).lastInsertRowid);
    // 禁用旧等效卷并创建双题等效卷
    app.db.prepare("UPDATE retest_forms SET active = 0 WHERE course_id = 'physics'").run();
    upsertForm(app.db, { courseCode: 'physics', code: 'MIX-2', label: '客观+开放双题卷', exerciseCodes: ['RT-MIX-1', 'RT-MIX-2'], active: true });

    const st = await req(app.base, '/api/student/session', { method: 'POST', body: {} });
    const learnerId = app.db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(st.json.learner.code).id;
    const past60h = new Date(Date.now() - 60 * 3600_000).toISOString();
    app.db.prepare('UPDATE learners SET consent_share = 1, consent_model = 0 WHERE id = ?').run(learnerId);
    app.db.prepare('INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, updated_at) VALUES (?, \'physics\', 3, ?, ?)').run(learnerId, past60h, ts);

    const submit = await req(app.base, '/api/student/retest', {
      method: 'POST',
      cookie: st.cookie,
      body: {
        course: 'physics',
        answers: [
          { exerciseId: choiceId, body: 'A' },
          { exerciseId: openId, body: '利用能量守恒分析过程。' },
        ],
      },
    });
    assert.equal(submit.status, 200);
    assert.equal(submit.json.autoGraded.totalCount, 2);
    assert.equal(submit.json.autoGraded.gradedCount, 1);
    assert.equal(submit.json.autoGraded.done, false, '有开放题落入 pending 时 done 必须为 false');
    assert.equal(submit.json.autoGraded.source, 'mixed');
  } finally {
    await app.close();
  }
});

test('Bug 3 & 建议 1/2/6：知识点题数不跨版翻倍、版本 Diff 捕获知识点变更、试判沙盒转存样例与一键全量回归', async () => {
  const app = await makeTestApp();
  try {
    const login = await req(app.base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: app.credentials.admin },
    });
    const adminCookie = login.cookie;

    // 1. 获取 v1 时的知识点题数基线
    const k1 = await req(app.base, '/api/teacher/knowledge?course=physics', { cookie: adminCookie });
    assert.equal(k1.status, 200);
    const kpBefore = k1.json.kps.find((k) => k.exerciseCount > 0);
    assert.ok(kpBefore, '应存在已关联题目的知识点');

    // 2. 新建草稿 v2，知识点 exerciseCount 不应翻倍
    const draft = await req(app.base, '/api/teacher/packs/physics/new-version', { method: 'POST', body: {}, cookie: adminCookie });
    assert.equal(draft.status, 200);
    const v2Id = draft.json.pack.id;
    const k2 = await req(app.base, '/api/teacher/knowledge?course=physics', { cookie: adminCookie });
    const kpAfter = k2.json.kps.find((k) => k.id === kpBefore.id);
    assert.equal(kpAfter.exerciseCount, kpBefore.exerciseCount, '新建草稿版后知识点关联题数不应跨版本翻倍');

    // 3. 修改某道草稿题的知识点权重，验证 GET /api/teacher/packs/:id/diff 能捕获 kps 变更并返回中文标签
    const targetEx = k2.json.exercises.find((e) => e.kpIds.includes(kpBefore.id));
    assert.ok(targetEx);
    const patchKp = await req(app.base, `/api/teacher/exercises/${targetEx.id}/knowledge`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { kpIds: targetEx.kpIds, weights: { [kpBefore.id]: 5 } },
    });
    assert.equal(patchKp.status, 200);
    const diffRes = await req(app.base, `/api/teacher/packs/${v2Id}/diff`, { cookie: adminCookie });
    assert.equal(diffRes.status, 200);
    const mod = diffRes.json.modified.find((m) => m.code === targetEx.code);
    assert.ok(mod, '版本对比应捕获到知识点权重变更');
    assert.ok(mod.changedFields.includes('kps'));
    assert.ok(mod.changedLabels.includes('知识点与权重'));

    // 4. 质量样例跨课隔离 + 新增样例 + 一键运行全部样例
    app.db.prepare(`
      INSERT INTO samples (course_id, code, expected_type, pack_version_id, exercise_code, sample_body, expected_verdict, updated_at)
      VALUES ('physics', 'S-CROSS-TEST', 'correct', NULL, 'NON_EXISTENT_IN_PHYSICS', 'A', 'accept', ?)
    `).run(nowIso());
    const badSample = app.db.prepare("SELECT id FROM samples WHERE course_id = 'physics' AND code = 'S-CROSS-TEST'").get();
    const runBad = await req(app.base, `/api/teacher/samples/${badSample.id}/run`, { method: 'POST', body: {}, cookie: adminCookie });
    assert.equal(runBad.status, 409, '本课不存在的题号不应跨课程抓取其他学科题目');

    const createSample = await req(app.base, '/api/teacher/samples', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        course: 'physics',
        exerciseCode: targetEx.code,
        packVersionId: v2Id,
        sampleBody: 'A',
        expectedType: 'correct',
      },
    });
    assert.equal(createSample.status, 200);
    assert.ok(createSample.json.sample?.code);

    const runAll = await req(app.base, '/api/teacher/samples/run-all', {
      method: 'POST',
      cookie: adminCookie,
      body: { course: 'physics' },
    });
    assert.equal(runAll.status, 200);
    assert.ok(runAll.json.ran >= 1);
    assert.equal(runAll.json.skipped, 1, '缺失题目的异常样例应计入 skipped 而不中断整批回归');
  } finally {
    await app.close();
  }
});

test('Bug 1/6/7/8 & 建议 8：前端关键契约与离线缓存版本号检查', () => {
  const staffSrc = readFileSync(join(ROOT, 'public/staff.js'), 'utf8');
  assert.match(staffSrc, /export-full[\s\S]{0,420}reason=/, 'staff.js 完整导出必须携带 reason 审计参数');
  assert.match(staffSrc, /collectDraftEditorChecker/, 'staff.js 草稿编辑器必须走统一校验辅助函数');
  assert.match(staffSrc, /run-all-samples/, 'staff.js 应提供一键运行本课全部样例动作');

  const swSrc = readFileSync(join(ROOT, 'public/sw.js'), 'utf8');
  const swMatch = /CACHE_NAME\s*=\s*'lc-shell-v(\d+)'/.exec(swSrc);
  assert.ok(swMatch && Number(swMatch[1]) >= 18, 'sw.js 离线缓存版本应不低于 lc-shell-v18');

  const coreSrc = readFileSync(join(ROOT, 'public/lib/core.js'), 'utf8');
  assert.match(coreSrc, /aiModelFilter\s*:/, 'core.js state 必须声明 aiModelFilter');

  const aiActionsSrc = readFileSync(join(ROOT, 'public/actions/ai-actions.js'), 'utf8');
  assert.match(aiActionsSrc, /action === 'ai-group'[\s\S]{0,80}syncAiDraftFromDom\(\)/, '切换 AI 供应商分类前必须先同步表单草稿');
});
