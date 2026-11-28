import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

const dir = mkdtempSync(join(tmpdir(), 'lc-api-'));
process.env.DATA_DIR = dir;
process.env.APP_MODE = 'demo';
// 测试不得调用真实模型：显式置空，阻止 .env 里的密钥被加载
process.env.AI_API_KEY = '';
process.env.AI_BASE_URL = '';
process.env.AI_MODEL = '';

const { openDatabase } = await import('../src/db.mjs');
const { seedDatabase } = await import('../src/seed/run.mjs');
const { createApp } = await import('../src/app.mjs');

const db = openDatabase();
const seeded = seedDatabase(db, {
  force: true,
  passwordOverrides: {
    admin: 'admin-pass',
    'teacher.english': 'en-pass',
    'teacher.programming': 'pg-pass',
    assistant: 'ta-pass',
  },
});
assert.equal(seeded.skipped, false);

const server = createServer(createApp({ db, logger: { error() {}, warn() {} } }));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

after(() => {
  server.close();
  try { db.close(); } catch { /* ignore */ }
  rmSync(dir, { recursive: true, force: true });
});

function makeClient() {
  const jar = new Map();
  return async function call(method, path, body) {
    const headers = {};
    if (jar.size) headers.cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(';');
      const idx = pair.indexOf('=');
      jar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* csv */ }
    return { status: res.status, json, text };
  };
}

const student = makeClient();
const teacherEn = makeClient();
const teacherPg = makeClient();
const assistant = makeClient();
const admin = makeClient();

test('未登录访问教师接口返回 401', async () => {
  const res = await student('GET', '/api/teacher/overview');
  assert.equal(res.status, 401);
});

test('首次提交是不可覆盖且幂等的', async () => {
  const session = await student('POST', '/api/student/session', {});
  assert.equal(session.status, 200);
  assert.match(session.json.learner.code, /^S-[A-Z0-9]{6}$/);

  const blocked = await student('POST', '/api/student/attempts', { exerciseId: 1, body: 'x' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'consent_required');
  await student('POST', '/api/student/consent', { share: true, model: false });

  const list = await student('GET', '/api/student/exercises?course=english');
  const exercise = list.json.exercises.find((e) => e.code === 'EN-T1');

  const first = await student('POST', '/api/student/attempts', { exerciseId: exercise.id, body: 'Everyone needs the library to stay open all night.' });
  assert.equal(first.status, 200);
  assert.ok(first.json.turn.question.length > 0);

  const again = await student('POST', '/api/student/attempts', { exerciseId: exercise.id, body: 'Everyone needs the library to stay open all night.' });
  assert.equal(again.json.alreadySubmitted, true);
  assert.equal(again.json.attempt.id, first.json.attempt.id);

  const count = db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE stage = 'first' AND exercise_id = ?").get(exercise.id).n;
  assert.equal(count, 1);
});

test('题包版本隔离：旧版本只读，新版本独立发布', async () => {
  const login = await teacherEn('POST', '/api/auth/login', { username: 'teacher.english', password: 'en-pass' });
  assert.equal(login.status, 200);

  const before = await student('GET', '/api/student/exercises?course=english');
  const oldExercise = before.json.exercises.find((e) => e.code === 'EN-T1');
  const oldVersion = before.json.pack.versionNo;

  const created = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '第 2 版草稿' });
  assert.equal(created.status, 200);
  assert.equal(created.json.pack.status, 'draft');

  const published = await teacherEn('POST', `/api/teacher/packs/${created.json.pack.id}/publish`, {});
  assert.equal(published.status, 200);
  assert.equal(published.json.pack.status, 'published');

  const archived = db.prepare('SELECT status FROM pack_versions WHERE course_id = ? AND version_no = ?').get('english', oldVersion);
  assert.equal(archived.status, 'archived');

  const after = await student('GET', '/api/student/exercises?course=english');
  assert.notEqual(after.json.pack.versionNo, oldVersion);
  const newExercise = after.json.exercises.find((e) => e.code === 'EN-T1');
  assert.notEqual(newExercise.id, oldExercise.id);

  // 旧版本的题不再接受新提交
  const stale = await student('POST', '/api/student/attempts', { exerciseId: oldExercise.id, body: 'Twelve of the 20 students wanted longer evening hours.' });
  assert.equal(stale.status, 409);

  // 历史记录仍然指向原版本
  const history = await student('GET', '/api/student/progress');
  const item = history.json.courses.find((c) => c.code === 'english').items.find((i) => i.code === 'EN-T1');
  const detail = await student('GET', `/api/student/attempts/${item.first.id}`);
  assert.equal(detail.json.exercise.packVersionNo, oldVersion);

  // 新版本可以正常作答
  const fresh = await student('POST', '/api/student/attempts', { exerciseId: newExercise.id, body: 'Twelve of the 20 students wanted longer evening hours, so I suggest opening later.' });
  assert.equal(fresh.status, 200);
});

test('角色与课程权限分离', async () => {
  await teacherPg('POST', '/api/auth/login', { username: 'teacher.programming', password: 'pg-pass' });
  const crossCourse = await teacherEn('GET', '/api/teacher/course/programming');
  assert.equal(crossCourse.status, 403);
  const ownCourse = await teacherPg('GET', '/api/teacher/course/programming');
  assert.equal(ownCourse.status, 200);

  await assistant('POST', '/api/auth/login', { username: 'assistant', password: 'ta-pass' });
  const teacherApi = await assistant('GET', '/api/teacher/overview');
  assert.equal(teacherApi.status, 403);
  const assistantApi = await assistant('GET', '/api/assistant/participants?course=programming');
  assert.equal(assistantApi.status, 200);
  assert.equal(assistantApi.json.participants.length, 24);

  const teacherAssistantApi = await teacherEn('GET', '/api/assistant/participants?course=english');
  assert.equal(teacherAssistantApi.status, 403);

  const adminApi = await admin('GET', '/api/teacher/overview');
  assert.equal(adminApi.status, 401);
});

test('48 小时门槛由服务端判定，提前作答记为待核', async () => {
  const participants = await assistant('GET', '/api/assistant/participants?course=programming');
  const target = participants.json.participants.find((p) => p.code === 'P-T01');
  const early = participants.json.participants.find((p) => p.code === 'P-T02');

  await assistant('PATCH', `/api/assistant/session/${target.participantId}`, {
    trainingEndAt: new Date(Date.now() - 1 * 3600 * 1000).toISOString(),
  });

  const studentPg = makeClient();
  const session = await studentPg('POST', '/api/student/session', { code: 'P-T01', claim: target.claimCode });
  assert.equal(session.status, 200);
  assert.equal(session.json.learner.participant.code, 'P-T01');
  await studentPg('POST', '/api/student/consent', { share: true, model: false });

  const closed = await studentPg('GET', '/api/student/retest?course=programming');
  assert.equal(closed.json.available, true);
  assert.equal(closed.json.open, false);
  assert.ok(closed.json.dueAt);

  await assistant('PATCH', `/api/assistant/session/${target.participantId}`, {
    trainingEndAt: new Date(Date.now() - 49 * 3600 * 1000).toISOString(),
  });
  const opened = await studentPg('GET', '/api/student/retest?course=programming');
  assert.equal(opened.json.open, true);
  assert.ok(opened.json.exercise.id);

  const submitted = await studentPg('POST', '/api/student/retest', {
    course: 'programming',
    body: 'stock <= 3',
    explanation: '条件是“不超过 3 件”，3 正好在边界上，所以要包含 3。',
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.json.early, false);
  assert.equal(submitted.json.locked, true);

  const repeated = await studentPg('POST', '/api/student/retest', {
    course: 'programming', body: 'stock < 3', explanation: '边界值不该包含 3。',
  });
  assert.equal(repeated.json.repeated, true);
  const retestCount = db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE stage = 'retest_first' AND course_id = 'programming'").get().n;
  assert.equal(retestCount, 1);

  // 提前作答
  await assistant('PATCH', `/api/assistant/session/${early.participantId}`, {
    trainingEndAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
  });
  const studentEarly = makeClient();
  await studentEarly('POST', '/api/student/session', { code: 'P-T02', claim: early.claimCode });
  await studentEarly('POST', '/api/student/consent', { share: true, model: false });
  const earlySubmit = await studentEarly('POST', '/api/student/retest', {
    course: 'programming', body: 'stock <= 3', explanation: '3 在边界上，所以要包含 3。',
  });
  assert.equal(earlySubmit.status, 200);
  assert.equal(earlySubmit.json.early, true);
  const earlyRow = db.prepare("SELECT early FROM attempts WHERE course_id = 'programming' AND stage = 'retest_first' AND participant_id = ?").get(early.participantId);
  assert.equal(earlyRow.early, 1);
});

test('盲评：锁定前不返回组别，锁定后可见且不可修改', async () => {
  // 让复测者进入陪练组，便于验证“锁定后才显示组别”
  db.prepare("UPDATE participants SET group_code = 'coach', allocation = 'assigned' WHERE course_id = 'programming' AND anon_code IN ('P-T01','P-T02')").run();

  const list = await teacherPg('GET', '/api/teacher/scoring?course=programming');
  assert.equal(list.status, 200);
  const pending = list.json.items.find((i) => !i.lockedAt);
  assert.ok(pending, '应当有待评分的复测');
  assert.equal(pending.group, null);
  assert.ok(pending.blindCode.startsWith('B-'));

  const saved = await teacherPg('POST', '/api/teacher/scores', {
    attemptId: pending.attemptId, k: 1, l: 1, evidence: '两类边界都解释清楚', lock: true,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.score.verdict, 'pass');
  assert.ok(saved.json.score.locked_at);

  const relist = await teacherPg('GET', '/api/teacher/scoring?course=programming');
  const locked = relist.json.items.find((i) => i.attemptId === pending.attemptId);
  assert.equal(locked.group, 'coach', '锁定后应显示组别');

  const again = await teacherPg('POST', '/api/teacher/scores', { attemptId: pending.attemptId, k: 0, l: 0, lock: true });
  assert.equal(again.status, 409);

  const forbidden = await teacherEn('POST', '/api/teacher/scores', { attemptId: pending.attemptId, k: 1, l: 1, lock: true });
  assert.equal(forbidden.status, 403);
});

test('结果汇总：缺测计入分母，差值为百分点', async () => {
  const overview = await teacherEn('GET', '/api/teacher/overview');
  const course = overview.json.courses[0];
  const total = course.groups.coach.assigned + course.groups.commentary.assigned;
  assert.ok(total > 0);
  const counted = course.groups.coach.pass + course.groups.coach.fail + course.groups.coach.missing + course.groups.coach.pending
    + course.groups.commentary.pass + course.groups.commentary.fail + course.groups.commentary.missing + course.groups.commentary.pending;
  assert.equal(counted, total);
  assert.equal(course.samples.total, 20);
  assert.equal(course.samples.wrongAccept, 0);
  assert.equal(course.samples.wrongDeny, 0);
  assert.equal(typeof course.gapTarget, 'number');
});

test('助教登记与分组锁定需要老师确认', async () => {
  const run = await assistant('POST', '/api/assistant/grouping', { course: 'english', seed: 'TEST-SEED' });
  assert.equal(run.status, 409, '英语已锁定，不能再分组');

  const run2 = await assistant('POST', '/api/assistant/grouping', { course: 'programming', seed: 'TEST-PG' });
  assert.equal(run2.status, 200);
  assert.equal(run2.json.run.result.assignments.length, 24);
  const totals = run2.json.run.result.totals;
  assert.ok(Math.abs(totals.coach - totals.commentary) <= 1);

  const blocked = await assistant('POST', `/api/assistant/grouping/${run2.json.run.id}/lock`, {});
  assert.equal(blocked.status, 403);

  const locked = await assistant('POST', `/api/assistant/grouping/${run2.json.run.id}/lock`, { confirmedByTeacher: true });
  assert.equal(locked.status, 200);
  const rows = db.prepare("SELECT COUNT(*) AS n FROM participants WHERE course_id = 'programming' AND allocation = 'assigned'").get().n;
  assert.equal(rows, 24);
});

test('AI 自动判分：模型返回结构化评分，抽检可复核', async () => {
  const { config } = await import('../src/config.mjs');
  const realFetch = globalThis.fetch;
  const canned = {
    k: 1, l: 1, m: 1,
    reason_k: '提出了具体建议（suggest opening）',
    reason_l: '引用了 15/25 的调查结果',
    reason_m: '没有使用 everyone / all night 这类扩大范围的词',
    evidence: 'Fifteen of the 25 students we surveyed wanted the library to open earlier',
    confidence: 0.86,
  };

  config.ai.baseUrl = 'http://fake-model.local';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'fake-model';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('http://fake-model.local')) {
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(canned) } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return realFetch(url, options);
  };

  try {
    const participants = await assistant('GET', '/api/assistant/participants?course=english');
    // E-T12 是演示数据里的“缺测”位，还没有复测记录
    const target = participants.json.participants.find((p) => p.code === 'E-T12');
    await assistant('PATCH', `/api/assistant/session/${target.participantId}`, {
      trainingEndAt: new Date(Date.now() - 50 * 3600 * 1000).toISOString(),
    });

    const studentEn = makeClient();
    await studentEn('POST', '/api/student/session', { code: 'E-T12', claim: target.claimCode });
    await studentEn('POST', '/api/student/consent', { share: true, model: false });
    const submitted = await studentEn('POST', '/api/student/retest', {
      course: 'english',
      body: 'Fifteen of the 25 students we surveyed wanted the library to open earlier at the weekend, so I suggest opening at 8:00 on Saturdays.',
    });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.json.autoGraded.done, true);
    const attemptId = submitted.json.attempt.id;

    const review = await teacherEn('GET', '/api/teacher/review?course=english');
    assert.equal(review.status, 200);
    const item = review.json.items.find((i) => i.attemptId === attemptId);
    assert.ok(item, '应当能在复核列表里找到这条记录');
    assert.equal(item.verdict, 'pass');
    assert.ok(['ai', 'mixed'].includes(item.source));
    assert.match(item.note, /依据|调查结果/);

    const confirmed = await teacherEn('POST', '/api/teacher/review', { attemptId: item.attemptId, confirm: true, note: '抽检一致' });
    assert.equal(confirmed.status, 200);
    assert.ok(confirmed.json.score.reviewed_at);

    // 改判：人工可以把 AI 的结论推翻
    const override = await teacherEn('POST', '/api/teacher/review', {
      attemptId: item.attemptId, k: 1, l: 1, m: 0, evidence: '结论写成每周六都开，范围偏大',
    });
    assert.equal(override.status, 200);
    assert.equal(override.json.score.verdict, 'fail');
    assert.equal(override.json.score.source, 'human');
  } finally {
    globalThis.fetch = realFetch;
    config.ai.baseUrl = '';
    config.ai.apiKey = '';
    config.ai.model = '';
  }
});

test('受试者编号必须有激活码才能认领', async () => {
  const participants = await assistant('GET', '/api/assistant/participants?course=programming');
  const target = participants.json.participants.find((p) => p.code === 'P-T03');
  assert.ok(target.claimCode, '受试者应带激活码');

  const noClaim = await makeClient()('POST', '/api/student/session', { code: 'P-T03' });
  assert.equal(noClaim.status, 403);
  assert.equal(noClaim.json.error.code, 'claim_required');

  const wrongClaim = await makeClient()('POST', '/api/student/session', { code: 'P-T03', claim: 'WRONG1' });
  assert.equal(wrongClaim.status, 403);

  const ok = await makeClient()('POST', '/api/student/session', { code: 'P-T03', claim: target.claimCode });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.learner.participant.code, 'P-T03');

  // 自由编号不需要激活码
  const fresh = await makeClient()('POST', '/api/student/session', {});
  assert.equal(fresh.status, 200);
  assert.match(fresh.json.learner.code, /^S-/);
});

test('数值题只认最终答案与单位', async () => {
  const client = makeClient();
  await client('POST', '/api/student/session', {});
  await client('POST', '/api/student/consent', { share: true, model: false });
  const list = await client('GET', '/api/student/exercises?course=chemistry');
  const ex = list.json.exercises.find((e) => e.code === 'CH-T1');

  const noisy = await client('POST', '/api/student/preview', { exerciseId: ex.id, body: '2 3 1 5' });
  assert.equal(noisy.json.assessment.verdict, 'deny', '塞一堆数字不该被当成答对');

  const noUnit = await client('POST', '/api/student/preview', { exerciseId: ex.id, body: '1' });
  assert.equal(noUnit.json.assessment.verdict, 'deny', '缺单位应判否定');

  const ok = await client('POST', '/api/student/preview', { exerciseId: ex.id, body: '1 mol' });
  assert.equal(ok.json.assessment.verdict, 'accept');

  const explicit = await client('POST', '/api/student/preview', { exerciseId: ex.id, body: '算了半天，答案：1 mol' });
  assert.equal(explicit.json.assessment.verdict, 'accept');
});

test('开放题不下发伪判定', async () => {
  const client = makeClient();
  await client('POST', '/api/student/session', {});
  await client('POST', '/api/student/consent', { share: true, model: false });
  const list = await client('GET', '/api/student/exercises?course=data-structures');
  const row = db.prepare(`
    SELECT e.id FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE p.status = 'published' AND p.course_id = 'data-structures' AND e.kind = 'open' LIMIT 1
  `).get();
  assert.ok(row, '数据结构应有开放题');
  const res = await client('POST', '/api/student/preview', { exerciseId: row.id, body: '这段两层循环的时间复杂度是 O(n^2)，因为内层执行 n(n-1)/2 次。' });
  assert.equal(res.status, 200);
  assert.equal(res.json.assessment.kind, 'open');
});

test('匿名导出不含组别以外的身份信息，CSV 可下载', async () => {
  await admin('POST', '/api/auth/login', { username: 'admin', password: 'admin-pass' });
  const exported = await admin('GET', '/api/admin/export');
  assert.equal(exported.status, 200);
  assert.equal(exported.json.courses.length, 16);
  const english = exported.json.courses.find((c) => c.code === 'english');
  assert.ok(english.samples.length === 20);
  assert.ok(!JSON.stringify(exported.json).includes('password'));

  const csv = await teacherEn('GET', '/api/teacher/export?course=english');
  assert.equal(csv.status, 200);
  assert.match(csv.text, /匿名编号/);
  assert.match(csv.text, /题包版本/);
});
