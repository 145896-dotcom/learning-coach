import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase as openDb, nowIso } from '../src/db.mjs';
import { seedDatabase } from '../src/seed/run.mjs';
import { createApp } from '../src/app.mjs';
import { config } from '../src/config.mjs';
import { appealRetestGrade, buildWeeklyReport } from '../src/domain/ai-teacher.mjs';
import { rollingRetestGate } from '../src/domain/retest.mjs';
import { saveLearnerAiConfig, verifyLearnerAiConfig, fetchAvailableModels, getPublicLearnerAiConfig } from '../src/domain/learner-ai-config.mjs';
import { createBackup, restoreBackup } from '../src/backup.mjs';
import { testChannels, encodeMimeHeader } from '../src/domain/notifications.mjs';
import { withAiContext } from '../src/ai/client.mjs';

function makeTestApp() {
  const db = openDb({ file: ':memory:' });
  const seeded = seedDatabase(db, { force: true });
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

test('Bug 1：客观题复测申诉同步更新 scores.k 与掌握度，开放题申诉理由不可绕过原文防伪校验', async () => {
  const db = openDb({ file: ':memory:' });
  seedDatabase(db);
  try {
    const ts = nowIso();
    const learnerId = Number(db.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-V16-1', 1, 1, ?, ?)").run(ts, ts).lastInsertRowid);
    // 1a. 客观题申诉：原 scores.k=0, verdict='fail'，但作答实际正确 -> 规则复核后应同时更新 k=1 且独立掌握度为 1
    const choiceEx = db.prepare("SELECT e.* FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE p.status = 'published' AND e.kind = 'choice' LIMIT 1").get();
    db.prepare('UPDATE exercises SET rubric_json = ? WHERE id = ?').run(JSON.stringify({ items: [{ key: 'k', label: '单选正确' }], passAll: true }), choiceEx.id);
    const checker = JSON.parse(choiceEx.checker_json || '{}');
    const correctAns = checker.answer || 'A';
    const kp = db.prepare('SELECT kp_id FROM exercise_kc WHERE exercise_id = ? LIMIT 1').get(choiceEx.id);
    if (kp) {
      db.prepare("UPDATE exercise_kc SET rubric_key = 'k' WHERE exercise_id = ? AND kp_id = ?").run(choiceEx.id, kp.kp_id);
    }
    const courseId = db.prepare('SELECT course_id FROM pack_versions WHERE id = ?').get(choiceEx.pack_version_id).course_id;
    const attId = Number(db.prepare("INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, mode, body, early, late, created_at) VALUES (?, ?, ?, ?, 'retest_first', 'rule', ?, 0, 0, ?)")
      .run(learnerId, courseId, choiceEx.pack_version_id, choiceEx.id, correctAns, nowIso()).lastInsertRowid);
    db.prepare("INSERT INTO scores (attempt_id, blind_code, k, verdict, evidence, source, locked_at, created_at) VALUES (?, 'B-V16-1', 0, 'fail', '旧判误判', 'rule', ?, ?)")
      .run(attId, ts, ts);

    const appealed = await appealRetestGrade(db, { learnerId, attemptId: attId, reason: '我选的是正确答案请复核', allowModel: false });
    assert.equal(appealed.ok, true);
    assert.equal(appealed.verdict, 'pass');
    const updatedScore = db.prepare('SELECT k, verdict FROM scores WHERE attempt_id = ?').get(attId);
    assert.equal(updatedScore.verdict, 'pass');
    assert.equal(updatedScore.k, 1, '客观题规则复核通过时必须同步更新 scores.k = 1');
    if (kp) {
      const ev = db.prepare("SELECT score FROM mastery_events WHERE attempt_id = ? AND kp_id = ? AND kind = 'independent'").get(attId, kp.kp_id);
      assert.equal(ev?.score, 1, '独立掌握度事件必须记录 score = 1');
    }

    // 1b. 开放题申诉防套分：学生原文答“不会”，却在申诉理由里写“正确答案是42”，若模型引用申诉框内容作依据应被 evidenceInSource 拦截
    const openEx = db.prepare("SELECT e.* FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE p.status = 'published' AND e.kind IN ('open', 'english') LIMIT 1").get();
    const openCourse = db.prepare('SELECT course_id FROM pack_versions WHERE id = ?').get(openEx.pack_version_id).course_id;
    const openAttId = Number(db.prepare("INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, mode, body, explanation, early, late, created_at) VALUES (?, ?, ?, ?, 'retest_first', 'rule', '我不会做', '', 0, 0, ?)")
      .run(learnerId, openCourse, openEx.pack_version_id, openEx.id, nowIso()).lastInsertRowid);
    db.prepare("INSERT INTO scores (attempt_id, blind_code, k, l, m, verdict, evidence, source, locked_at, created_at) VALUES (?, 'B-V16-2', 0, 0, 0, 'fail', '我不会做', 'ai', ?, ?)")
      .run(openAttId, ts, ts);

    const savedAi = saveLearnerAiConfig(db, learnerId, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-test-v16-open-appeal-123456',
      enabled: true,
    });
    assert.equal(savedAi.ok, true);

    const rubricItems = JSON.parse(openEx.rubric_json || '{}').items || [{ key: 'k' }];
    const fakeAiBody = { evidence: '事后补写的标准答案42', confidence: 0.9 };
    for (const item of rubricItems) fakeAiBody[item.key] = 1;
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(fakeAiBody) } }] }),
    });

    const cheatRes = await withAiContext({ db, learnerId }, () => appealRetestGrade(db, {
      learnerId,
      attemptId: openAttId,
      reason: '事后补写的标准答案42',
      allowModel: true,
      fetchImpl: mockFetch,
    }));
    assert.equal(cheatRes.ok, false, '引用事后申诉框补写内容的 AI 改判必须被原文防伪校验拒绝');
    assert.equal(cheatRes.code, 'ai_unavailable');
  } finally {
    db.close();
  }
});

test('Bug 2：BYOK 未启用时可沿用已存密钥检验与拉取模型；临时错误 Key 检验不污染已验证配置', async () => {
  const db = openDb({ file: ':memory:' });
  seedDatabase(db);
  try {
    const ts = nowIso();
    const learnerId = Number(db.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-V16-2', 1, 1, ?, ?)").run(ts, ts).lastInsertRowid);
    const saved = saveLearnerAiConfig(db, learnerId, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-good-key-12345678',
      enabled: false,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.config.enabled, false);

    // 1. 未启用状态下留空 apiKey 检验配置，应自动沿用已存密钥并检验成功
    const okFetch = async (url) => {
      if (String(url).endsWith('/models')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ model: 'deepseek-chat', choices: [{ message: { content: '{"status":"ok","greeting":"就绪"}' } }] }),
      };
    };
    const v1 = await verifyLearnerAiConfig(db, learnerId, { provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: '' }, { fetchImpl: okFetch });
    assert.equal(v1.ok, true, 'enabled=false 时留空 apiKey 检验必须能沿用已保存密钥');
    assert.equal(getPublicLearnerAiConfig(db, learnerId).lastTestOk, true);

    const m1 = await fetchAvailableModels(db, learnerId, { provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: '' }, { fetchImpl: okFetch });
    assert.equal(m1.ok, true, 'enabled=false 时留空 apiKey 拉取模型列表必须成功');
    assert.ok(m1.models.includes('deepseek-chat'));

    // 2. 用临时错误 Key 测试失败，不应把已验证通过的库内状态覆盖成 false
    const badFetch = async () => ({ ok: false, status: 401, text: async () => 'Unauthorized' });
    const v2 = await verifyLearnerAiConfig(db, learnerId, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-wrong-temporary-key',
    }, { fetchImpl: badFetch });
    assert.equal(v2.ok, false);
    const after = getPublicLearnerAiConfig(db, learnerId);
    assert.equal(after.lastTestOk, true, '未保存的临时错误 Key 测试失败不得污染已验证通过的数据库状态');
    assert.ok(after.verifiedAt, 'verifiedAt 必须保持原样');
  } finally {
    db.close();
  }
});

test('Bug 5：过期复测窗口自动滚动，buildWeeklyReport 不输出过去日期卡死状态', () => {
  const db = openDb({ file: ':memory:' });
  seedDatabase(db);
  try {
    const ts = nowIso();
    const learnerId = Number(db.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-V16-5', 1, 0, ?, ?)").run(ts, ts).lastInsertRowid);
    const oldEnd = new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString();
    const gate = rollingRetestGate(oldEnd, new Date());
    assert.ok(gate.missedRounds >= 1, '20 天前的完成时间应滚过至少 1 轮');
    assert.ok(gate.open || Date.parse(gate.dueAt) > Date.now(), '滚动后要么处于开放窗口，要么 dueAt 在未来');

    db.prepare('INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, updated_at) VALUES (?, ?, 2, ?, ?)')
      .run(learnerId, 'english', oldEnd, oldEnd);
    const report = buildWeeklyReport(db, { learnerId, now: new Date() });
    const engAlert = report.retestAlerts.find((a) => a.courseCode === 'english');
    assert.ok(engAlert, '应存在英语复测提醒');
    assert.ok(engAlert.open || Date.parse(engAlert.dueAt) > Date.now(), '首页复测提醒不得卡在未开放且 dueAt 为过去时间');
  } finally {
    db.close();
  }
});

test('Bug 6 & 7：备份名清洗、坏包恢复拦截、企微 errcode 校验与 SMTP 中文主题 RFC 2047 编码', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-v16-backup-'));
  const prevBackupDir = config.backupDir;
  const prevDbFile = config.dbFile;
  const prevWecom = config.notify.wecomWebhook;
  const db = openDb({ file: ':memory:' });
  seedDatabase(db);
  try {
    config.backupDir = dir;
    const b = createBackup(db, { label: '管理员@测试 1' });
    assert.equal(b.ok, true);
    assert.match(b.name, /^[A-Za-z0-9._-]+\.db$/, '非 ASCII/特殊字符 label 必须被清洗为合法下载文件名');

    // 坏包恢复拦截
    const liveDbPath = join(dir, 'live.db');
    writeFileSync(liveDbPath, 'original-live-marker');
    const badBackup = join(dir, 'corrupted.db');
    writeFileSync(badBackup, 'not-a-sqlite-file');
    config.dbFile = liveDbPath;
    assert.throws(() => restoreBackup(badBackup), /完整性校验未通过/, '损坏的 .db 备份必须被 restoreBackup 拒绝');
    assert.equal(existsSync(`${liveDbPath}.before-restore`), false, '预检失败时不应覆写线上库');

    // 企微自检 errcode != 0 必须报失败
    config.notify.wecomWebhook = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=fake';
    const res = await testChannels({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ errcode: 93000, errmsg: 'invalid webhook url' }),
      }),
    });
    assert.equal(res.ok, false);
    assert.equal(res.results[0].ok, false);
    assert.match(res.results[0].message, /93000/);

    // SMTP 中文标题 RFC 2047 Base64 编码
    const encoded = encodeMimeHeader('【学习陪练】提醒通道自检');
    assert.ok(encoded.startsWith('=?UTF-8?B?') && encoded.endsWith('?='), '中文邮件主题应使用 RFC 2047 Base64 编码');
    assert.equal(encodeMimeHeader('ASCII Subject 123'), 'ASCII Subject 123');
  } finally {
    config.backupDir = prevBackupDir;
    config.dbFile = prevDbFile;
    config.notify.wecomWebhook = prevWecom;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Bug 4 & 6 & 建议 3/6/7 API 闭环：分组锁定拦截、导出理由强校验、闪卡题干、草稿题克隆与备份复检', async () => {
  const { base, credentials, close } = await makeTestApp();
  try {
    const adminLogin = await req(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: credentials.admin },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.cookie;

    // 1. Bug 6: 完整明文导出缺 reason 必须返回 400
    const badExport = await req(base, '/api/admin/export?full=1', { cookie: adminCookie });
    assert.equal(badExport.status, 400);
    assert.equal(badExport.json.error.code, 'reason_required');
    const goodExport = await req(base, '/api/admin/export?full=1&reason=教学研究归档核查', { cookie: adminCookie });
    assert.equal(goodExport.status, 200);
    assert.equal(goodExport.json.full, true);

    // 2. 建议 7: 一键复检全部备份接口（使用隔离临时目录保持单测飞快）
    const tmpBk = mkdtempSync(join(tmpdir(), 'lc-v16-api-bk-'));
    const prevBkDir = config.backupDir;
    config.backupDir = tmpBk;
    try {
      const verifyRes = await req(base, '/api/admin/backups/verify', { method: 'POST', body: {}, cookie: adminCookie });
      assert.equal(verifyRes.status, 200);
      assert.equal(typeof verifyRes.json.total, 'number');
    } finally {
      config.backupDir = prevBkDir;
      rmSync(tmpBk, { recursive: true, force: true });
    }

    // 3. Bug 4: 分组锁定后禁止修改受试者组别，并保留已退出受试者状态
    const p1 = await req(base, '/api/assistant/participants', {
      method: 'POST',
      body: { course: 'calculus', code: 'P-LOCK-1', stratum: 'A' },
      cookie: adminCookie,
    });
    const p2 = await req(base, '/api/assistant/participants', {
      method: 'POST',
      body: { course: 'calculus', code: 'P-LOCK-2', stratum: 'A' },
      cookie: adminCookie,
    });
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    const runRes = await req(base, '/api/assistant/grouping', {
      method: 'POST',
      body: { course: 'calculus', seed: 'v16-seed' },
      cookie: adminCookie,
    });
    assert.equal(runRes.status, 200);
    // 锁定前把 p2 标为 withdrawn
    const wRes = await req(base, `/api/assistant/participants/${p2.json.participant.id}`, {
      method: 'PATCH',
      body: { allocation: 'withdrawn' },
      cookie: adminCookie,
    });
    assert.equal(wRes.status, 200);
    const lockRes = await req(base, `/api/assistant/grouping/${runRes.json.run.id}/lock`, {
      method: 'POST',
      body: { confirmedByTeacher: true },
      cookie: adminCookie,
    });
    assert.equal(lockRes.status, 200);
    // 锁定后检查 p2 仍然是 withdrawn，没有被复活
    const listAfter = await req(base, '/api/assistant/participants?course=calculus', { cookie: adminCookie });
    const p2After = listAfter.json.participants.find((x) => x.code === 'P-LOCK-2');
    assert.equal(p2After.allocation, 'withdrawn', '锁定分组不得复活已退出的受试者');
    // 锁定后尝试改 p1 的组别必须被 409 拦截
    const p1After = listAfter.json.participants.find((x) => x.code === 'P-LOCK-1');
    const flippedGroup = p1After.group === 'coach' ? 'commentary' : 'coach';
    const tamperRes = await req(base, `/api/assistant/participants/${p1.json.participant.id}`, {
      method: 'PATCH',
      body: { group: flippedGroup },
      cookie: adminCookie,
    });
    assert.equal(tamperRes.status, 409);
    assert.equal(tamperRes.json.error.code, 'grouping_locked');

    // 4. 建议 6: 教师端一键克隆草稿题
    const draftRes = await req(base, '/api/teacher/packs/calculus/new-version', {
      method: 'POST',
      body: { label: 'v16克隆测试' },
      cookie: adminCookie,
    });
    assert.equal(draftRes.status, 200);
    const exList = await req(base, `/api/teacher/packs/${draftRes.json.pack.id}/exercises`, { cookie: adminCookie });
    const firstEx = exList.json.exercises[0];
    const dupRes = await req(base, `/api/teacher/exercises/${firstEx.id}/duplicate`, {
      method: 'POST',
      body: {},
      cookie: adminCookie,
    });
    assert.equal(dupRes.status, 200);
    assert.notEqual(dupRes.json.exercise.id, firstEx.id);
    assert.notEqual(dupRes.json.exercise.code, firstEx.code);
    assert.ok(dupRes.json.exercise.title.includes('副本'));

    // 5. 建议 3: 学生进度接口返回题干摘要 question / material 供翻转闪卡正面展示
    const enter = await req(base, '/api/student/session', { method: 'POST', body: {} });
    const stuCookie = enter.cookie;
    await req(base, '/api/student/consent', { method: 'POST', body: { share: true, model: false }, cookie: stuCookie });
    const stuExs = await req(base, '/api/student/exercises?course=calculus', { cookie: stuCookie });
    const targetEx = stuExs.json.exercises[0];
    await req(base, `/api/student/exercise/${targetEx.id}/note`, {
      method: 'PUT',
      body: { note: '考前看清上下限' },
      cookie: stuCookie,
    });
    const prog = await req(base, '/api/student/progress', { cookie: stuCookie });
    const calcCourse = prog.json.courses.find((c) => c.code === 'calculus');
    const item = calcCourse.items.find((i) => i.exerciseId === targetEx.id);
    assert.ok(item && typeof item.question === 'string' && item.question.length > 0, '进度接口应包含题干 question 供闪卡正面渲染');
  } finally {
    await close();
  }
});
