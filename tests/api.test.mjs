import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
const { seedKnowledge } = await import('../src/seed/knowledge-run.mjs');
const { backfillLearning } = await import('../src/domain/backfill.mjs');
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
// 知识点在种子库上建立一次：后续复测/训练提交会自动产生掌握度证据
const knowledgeSeed = seedKnowledge(db);
assert.ok(knowledgeSeed.some((item) => item.course === 'english'), '应给英语写入知识点');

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
  async function call(method, path, body) {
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
  }
  call.jar = jar;
  return call;
}

/** 绕过 cookie jar、直接带指定 Cookie 头请求（用于验证伪造/过期 cookie 被拒）。 */
async function callWithCookie(method, path, cookie) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: cookie ? { cookie } : {},
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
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
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(canned) } }], usage: { prompt_tokens: 120, completion_tokens: 48 } }), {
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
    // 模型判分必须建立在学生明确同意“交给外部模型”之上
    await studentEn('POST', '/api/student/consent', { share: true, model: true });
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

    // AI 调用账：token 与用途入库，但不含 prompt/正文
    const usageRow = db.prepare("SELECT * FROM ai_usage WHERE purpose = 'retest_auto_grade' ORDER BY id DESC LIMIT 1").get();
    assert.ok(usageRow, '模型调用应写 ai_usage');
    assert.equal(usageRow.prompt_tokens, 120);
    assert.equal(usageRow.completion_tokens, 48);
    assert.ok(!JSON.stringify(usageRow).includes('surveyed'), '用量账不含作答正文');
  } finally {
    globalThis.fetch = realFetch;
    config.ai.baseUrl = '';
    config.ai.apiKey = '';
    config.ai.model = '';
  }
});

test('教材库可以检索与筛选', async () => {
  const all = await makeClient()('GET', '/api/books');
  assert.equal(all.status, 200);
  assert.ok(all.json.total >= 20, `应至少 20 本书，实际 ${all.json.total}`);

  const sample = all.json.books[0];
  for (const field of ['title', 'authors', 'category', 'kind', 'courses']) {
    assert.ok(field in sample, `书目缺少字段 ${field}`);
  }
  assert.ok(all.json.facets.categories.length >= 3);

  const byTitle = await makeClient()('GET', `/api/books?q=${encodeURIComponent('数据结构')}`);
  assert.ok(byTitle.json.total >= 1, '按书名检索应有结果');
  assert.ok(byTitle.json.books.every((b) => JSON.stringify(b).includes('数据结构')));

  const byIsbn = await makeClient()('GET', `/api/books?q=${encodeURIComponent('978-7-04-058981-8')}`);
  assert.ok(byIsbn.json.total >= 1, '按 ISBN 检索应有结果');

  const byCourse = await makeClient()('GET', '/api/books?course=calculus');
  assert.ok(byCourse.json.total >= 1);
  assert.ok(byCourse.json.books.every((b) => b.courses.includes('calculus')));

  const byCategory = await makeClient()('GET', `/api/books?category=${encodeURIComponent('专业课 · 408')}`);
  assert.ok(byCategory.json.total >= 4, '408 方向应至少 4 本');

  const none = await makeClient()('GET', `/api/books?q=${encodeURIComponent('不存在的书名xyz')}`);
  assert.equal(none.json.total, 0);
});

test('每门课都有开放获取替代教材', async () => {
  const client = makeClient();
  const oer = await client('GET', `/api/books?category=${encodeURIComponent('开放获取')}`);
  assert.ok(oer.json.total >= 12, `开放获取应有至少 12 本，实际 ${oer.json.total}`);
  assert.ok(oer.json.books.every((b) => b.kind === '开放教材'));
  assert.ok(oer.json.books.every((b) => b.link.startsWith('https://')), '开放教材必须有可访问链接');

  const covered = new Set();
  for (const book of oer.json.books) for (const code of book.courses) covered.add(code);
  // 14 门课有开放获取替代（思政与军事两门没有合适的开放教材）
  assert.ok(covered.size >= 12, `开放教材应覆盖至少 12 门课，实际 ${covered.size}`);

  const calc = await client('GET', '/api/books?course=calculus');
  assert.ok(calc.json.books.some((b) => b.kind === '开放教材'), '高数课应能看到开放教材替代');

  const list = await client('GET', '/api/books');
  assert.ok(list.json.books.every((b) => ['unknown', 'yes', 'no'].includes(b.ebookStatus)), '电子版状态应只有三种取值');
});
test('获取途径按出版社匹配，且区分校园网/出版社/开放获取', async () => {
  const client = makeClient();
  const list = await client('GET', '/api/books');
  const tsinghua = list.json.books.find((b) => (b.publisher || '').includes('清华大学'));
  assert.ok(tsinghua, '应有清华社的书');

  const detail = await client('GET', `/api/books/${tsinghua.id}`);
  const access = detail.json.access;
  assert.ok(access.campus.some((c) => c.name === '文泉学堂'), '清华社应命中文泉学堂');
  assert.equal(access.agency.id, 'carsi');
  assert.ok(access.open.length >= 3, '开放获取至少 3 个来源');
  assert.ok(access.search.some((s) => s.label.includes('国家图书馆')));

  const hep = list.json.books.find((b) => (b.publisher || '').includes('高等教育'));
  const hepDetail = await client('GET', `/api/books/${hep.id}`);
  assert.ok(hepDetail.json.access.publisher.some((p) => p.name.includes('高教书苑')), '高教社应给出高教书苑');

  const channels = await client('GET', '/api/channels');
  assert.ok(channels.json.channels.length >= 12);
  assert.equal(channels.json.agency.name, 'CARSI 校外访问');
});
test('电子图书馆：书架 / 笔记 / 借阅', async () => {
  const client = makeClient();
  await client('POST', '/api/student/session', {});
  await client('POST', '/api/student/consent', { share: true });

  const list = await client('GET', '/api/books');
  const bookId = list.json.books[0].id;

  const empty = await client('GET', '/api/books/shelf');
  assert.equal(empty.json.items.length, 0);

  const shelf = await client('PUT', `/api/books/${bookId}/shelf`, { status: 'reading' });
  assert.equal(shelf.json.shelf.status, 'reading');

  const detail = await client('GET', `/api/books/${bookId}`);
  assert.equal(detail.json.shelf.status, 'reading');
  assert.ok(detail.json.links.length >= 2, '应给出至少两个合法阅读入口（出版社 + 馆藏检索）');
  assert.ok(detail.json.links.some((l) => l.kind === 'library'));

  const note = await client('POST', `/api/books/${bookId}/notes`, { body: '这一章要复习。', chapter: '第1章' });
  assert.equal(note.status, 200);
  assert.equal(note.json.notes.length, 1);
  assert.equal(note.json.notes[0].chapter, '第1章');

  const emptyNote = await client('POST', `/api/books/${bookId}/notes`, { body: '   ' });
  assert.equal(emptyNote.status, 400);

  const borrow = await client('POST', `/api/books/${bookId}/borrow`, {});
  assert.equal(borrow.status, 200);
  assert.equal(borrow.json.loan.daysLeft, 14);

  const again = await client('POST', `/api/books/${bookId}/borrow`, {});
  assert.equal(again.status, 409, '同一本书不能重复借');

  const board = await client('GET', '/api/books/shelf');
  assert.equal(board.json.counts.reading, 1);
  assert.equal(board.json.loans.length, 1);

  const returned = await client('POST', `/api/books/${bookId}/return`, {});
  assert.equal(returned.status, 200);

  const done = await client('PUT', `/api/books/${bookId}/shelf`, { status: 'done' });
  assert.equal(done.json.shelf.progress, 100, '标记读完应把进度置为 100');

  // 别人的笔记删不掉
  const other = makeClient();
  await other('POST', '/api/student/session', {});
  const foreign = await other('DELETE', `/api/books/notes/${note.json.notes[0].id}`);
  assert.equal(foreign.status, 403);

  const cut = await client('DELETE', `/api/books/notes/${note.json.notes[0].id}`);
  assert.equal(cut.status, 200);

  const clear = await client('DELETE', `/api/books/${bookId}/shelf`);
  assert.equal(clear.status, 200);
});
test('教材库只有管理员能改', async () => {
  const anon = await makeClient()('POST', '/api/books', { title: '偷偷加的书' });
  assert.ok([401, 403].includes(anon.status), '未登录应被拒');

  await admin('POST', '/api/auth/login', { username: 'admin', password: 'admin-pass' });
  const created = await admin('POST', '/api/books', {
    title: '测试用书',
    authors: '测试作者',
    publisher: '测试出版社',
    category: '公共基础课',
    kind: '参考书',
    courses: ['physics'],
  });
  assert.equal(created.status, 200);
  assert.equal(created.json.book.title, '测试用书');
  assert.deepEqual(created.json.book.courses, ['physics']);

  const updated = await admin('PUT', `/api/books/${created.json.book.id}`, { year: '2024' });
  assert.equal(updated.json.book.year, '2024');

  const removed = await admin('DELETE', `/api/books/${created.json.book.id}`);
  assert.equal(removed.status, 200);

  const after = await makeClient()('GET', `/api/books/${created.json.book.id}`);
  assert.equal(after.status, 404);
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
    WHERE p.status = 'published' AND p.course_id = 'data-structures' AND e.role = 'training' AND e.kind = 'open' LIMIT 1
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
  assert.equal(exported.json.courses.length, 17);
  const english = exported.json.courses.find((c) => c.code === 'english');
  assert.ok(english.samples.length === 20);
  assert.ok(!JSON.stringify(exported.json).includes('password'));

  const csv = await teacherEn('GET', '/api/teacher/export?course=english');
  assert.equal(csv.status, 200);
  assert.match(csv.text, /匿名编号/);
  assert.match(csv.text, /题包版本/);
});

test('不变量：首次提交不泄露参考答案，订正后才下发，他人不可越权读取（IDOR）', async () => {
  const s1 = makeClient();
  const s2 = makeClient();
  await s1('POST', '/api/student/session', {});
  await s1('POST', '/api/student/consent', { share: true, model: false });
  await s2('POST', '/api/student/session', {});
  await s2('POST', '/api/student/consent', { share: true, model: false });

  const list = await s1('GET', '/api/student/exercises?course=english');
  const choice = list.json.exercises.find((e) => e.kind === 'choice');
  assert.ok(choice, '英语应有选择题');

  const first = await s1('POST', '/api/student/attempts', { exerciseId: choice.id, body: 'A' });
  assert.equal(first.status, 200);
  assert.equal(first.json.reference, undefined);
  const attemptId = first.json.attempt.id;

  const beforeCorr = await s1('GET', `/api/student/attempts/${attemptId}`);
  assert.equal(beforeCorr.status, 200);
  assert.equal(beforeCorr.json.reference, null, '订正前不得下发参考答案');

  // IDOR：另一名学生不能读取、要提示或订正他人的作答
  assert.equal((await s2('GET', `/api/student/attempts/${attemptId}`)).status, 403);
  assert.equal((await s2('POST', `/api/student/attempts/${attemptId}/hint`, { level: 1 })).status, 403);
  assert.equal((await s2('POST', `/api/student/attempts/${attemptId}/correction`, { body: 'B' })).status, 403);

  const corr = await s1('POST', `/api/student/attempts/${attemptId}/correction`, { body: 'B' });
  assert.equal(corr.status, 200);
  assert.ok(corr.json.reference && corr.json.reference.answer, '订正后才应下发参考答案');

  const afterCorr = await s1('GET', `/api/student/attempts/${attemptId}`);
  assert.ok(afterCorr.json.reference && afterCorr.json.reference.answer);
});

test('不变量：复测永不泄露答案、解析、提示或预览判定', async () => {
  const retestEx = db.prepare(`
    SELECT e.id FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE p.status = 'published' AND e.role = 'retest' LIMIT 1
  `).get();
  assert.ok(retestEx, '应有已发布的复测题');

  const probe = makeClient();
  await probe('POST', '/api/student/session', {});
  const preview = await probe('POST', '/api/student/preview', { exerciseId: retestEx.id, body: 'stock <= 3' });
  assert.equal(preview.status, 403);
  assert.equal(preview.json.error.code, 'retest_locked');

  // 使用前面测试中 P-T01 已提交的 retest_first 尝试
  const participants = await assistant('GET', '/api/assistant/participants?course=programming');
  const p01 = participants.json.participants.find((p) => p.code === 'P-T01');
  const retestAttempt = db.prepare("SELECT id FROM attempts WHERE participant_id = ? AND stage = 'retest_first'").get(p01.participantId);
  assert.ok(retestAttempt, 'P-T01 应有复测记录');

  const holder = makeClient();
  await holder('POST', '/api/student/session', { code: 'P-T01', claim: p01.claimCode });

  assert.equal((await holder('GET', `/api/student/attempts/${retestAttempt.id}`)).status, 403);
  assert.equal((await holder('POST', `/api/student/attempts/${retestAttempt.id}/correction`, { body: 'stock <= 3' })).status, 403);
  assert.equal((await holder('POST', `/api/student/attempts/${retestAttempt.id}/hint`, { level: 1 })).status, 403);
  assert.equal((await holder('POST', `/api/student/attempts/${retestAttempt.id}/message`, { text: 'stock <= 3' })).status, 403);
  assert.equal((await holder('POST', `/api/student/attempts/${retestAttempt.id}/summary`, {})).status, 403);
});

test('安全：激活码连续输错达上限后锁定，不能继续暴力猜解', async () => {
  const participants = await assistant('GET', '/api/assistant/participants?course=programming');
  const target = participants.json.participants.find((p) => p.code === 'P-T04');
  assert.ok(target?.claimCode);

  for (let i = 0; i < 4; i += 1) {
    const r = await makeClient()('POST', '/api/student/session', { code: 'P-T04', claim: `BAD00${i}` });
    assert.equal(r.status, 403);
  }
  const fifth = await makeClient()('POST', '/api/student/session', { code: 'P-T04', claim: 'BAD004' });
  assert.equal(fifth.status, 429);

  // 即使此时拿到正确激活码，锁定期内也必须被拒
  const blockedValid = await makeClient()('POST', '/api/student/session', { code: 'P-T04', claim: target.claimCode });
  assert.equal(blockedValid.status, 429);
});

test('安全：/attempts/:id/message 受 AI 额度约束，超额回退规则追问', async () => {
  const { config } = await import('../src/config.mjs');
  const realFetch = globalThis.fetch;
  let aiCalls = 0;
  const prevDaily = config.aiDailyCalls;
  const prevPerIp = config.aiPerIpCalls;
  config.ai.baseUrl = 'http://fake-coach.local';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'fake-model';
  config.aiDailyCalls = 1;
  config.aiPerIpCalls = 1;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('http://fake-coach.local')) {
      aiCalls += 1;
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ observation: 'AI观察', question: 'AI追问？', needsHuman: false }) } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, options);
  };

  try {
    const c = makeClient();
    await c('POST', '/api/student/session', {});
    await c('POST', '/api/student/consent', { share: true, model: true });
    const list = await c('GET', '/api/student/exercises?course=english');
    const ex = list.json.exercises.find((e) => e.code === 'EN-T1');

    const first = await c('POST', '/api/student/attempts', {
      exerciseId: ex.id, body: 'Everyone needs the library open all night.', mode: 'model',
    });
    assert.equal(first.status, 200);

    const msg = await c('POST', `/api/student/attempts/${first.json.attempt.id}/message`, {
      text: 'All students want it open.',
    });
    assert.equal(msg.status, 200);
    assert.equal(msg.json.turn.source, 'rule', '额度耗尽后 message 不应绕过预算继续调模型');
    assert.ok(aiCalls <= 1, `AI 调用次数不应超过每日上限 1，实际 ${aiCalls}`);
  } finally {
    globalThis.fetch = realFetch;
    config.ai.baseUrl = '';
    config.ai.apiKey = '';
    config.ai.model = '';
    config.aiDailyCalls = prevDaily;
    config.aiPerIpCalls = prevPerIp;
  }
});

test('题包回滚拒绝草稿版本，畸形 URI 参数返回 400', async () => {
  const draft = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '未发布草稿' });
  assert.equal(draft.status, 200);
  const badRollback = await teacherEn('POST', `/api/teacher/packs/${draft.json.pack.id}/rollback`, {});
  assert.equal(badRollback.status, 409);
  assert.equal(badRollback.json.error.code, 'invalid_rollback_target');

  const badUri = await student('GET', '/api/student/attempts/%ZZ');
  assert.equal(badUri.status, 400);
  assert.equal(badUri.json.error.code, 'invalid_uri');
});

test('多课程动态 Rubric：物理复测返回物理专属评分项，单一项 k 可独立判分', async () => {
  const review = await admin('GET', '/api/teacher/review?course=physics');
  assert.equal(review.status, 200);
  assert.deepEqual(
    review.json.rubric.map((r) => r.label),
    ['位移取对', '区分速率与速度'],
  );

  // 造一条单一项 rubric（只有 k）的复测作答，验证动态校验不强制要求 l
  const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = 'physics' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
  const exInfo = db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, rubric_json, checker_json)
    VALUES (?, 'PH-R-SINGLE', 'retest', 'open', '单项复测', 'q', ?, '{}')`)
    .run(pack.id, JSON.stringify({ items: [{ key: 'k', label: '单位正确' }] }));
  const learnerInfo = db.prepare("INSERT INTO learners (anon_code, consent_share, created_at, last_seen_at) VALUES ('S-PHYS01', 1, '2026-11-28T00:00:00.000Z', '2026-11-28T00:00:00.000Z')").run();
  const attemptInfo = db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'physics', ?, ?, 'retest_first', '5 m/s', '2026-11-28T00:00:00.000Z')`)
    .run(Number(learnerInfo.lastInsertRowid), pack.id, Number(exInfo.lastInsertRowid));
  const attemptId = Number(attemptInfo.lastInsertRowid);
  db.prepare("INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (?, 'B-PHYS01', 'pending', '', 'unavailable', '2026-11-28T00:00:00.000Z')")
    .run(attemptId);

  const scored = await admin('POST', '/api/teacher/scores', { attemptId, k: 1, evidence: '单位无误', lock: true });
  assert.equal(scored.status, 200);
  assert.equal(scored.json.score.verdict, 'pass');
  assert.equal(scored.json.score.k, 1);
  assert.equal(scored.json.score.l, null);
});

test('演示模式发布未签认草稿保留待签认状态，签认后发布保留签认人', async () => {
  const draft1 = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '演示未签认版' });
  assert.equal(draft1.status, 200);
  const pub1 = await teacherEn('POST', `/api/teacher/packs/${draft1.json.pack.id}/publish`, {});
  assert.equal(pub1.status, 200);
  assert.equal(pub1.json.pack.signed_off_by, null, '演示模式未签认发布应保持待签认');

  const draft2 = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '演示已签认版' });
  const signed = await teacherEn('POST', `/api/teacher/packs/${draft2.json.pack.id}/signoff`, {});
  assert.equal(signed.status, 200);
  assert.ok(signed.json.pack.signed_off_by);
  const pub2 = await teacherEn('POST', `/api/teacher/packs/${draft2.json.pack.id}/publish`, {});
  assert.equal(pub2.status, 200);
  assert.equal(pub2.json.pack.signed_off_by, signed.json.pack.signed_off_by);
});

test('并发首次提交保持幂等，不抛出 500 唯一索引错误', async () => {
  const c = makeClient();
  await c('POST', '/api/student/session', {});
  await c('POST', '/api/student/consent', { share: true, model: false });
  const list = await c('GET', '/api/student/exercises?course=english');
  const ex = list.json.exercises.find((e) => e.code === 'EN-T1');

  const [r1, r2] = await Promise.all([
    c('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone wants longer hours.' }),
    c('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone wants longer hours.' }),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r1.json.attempt.id, r2.json.attempt.id);
});

test('安全：学生编号 cookie 必须带 HMAC 签名，伪造或旧格式一律 401', async () => {
  const c = makeClient();
  const session = await c('POST', '/api/student/session', {});
  assert.equal(session.status, 200);
  const code = session.json.learner.code;
  const cookieValue = c.jar.get('lc_learner');
  assert.ok(cookieValue, '登录后应写回 lc_learner cookie');

  const [codePart, signature] = cookieValue.split('.');
  assert.equal(codePart, code, 'cookie 前半段是匿名编号');
  assert.match(signature, /^[A-Za-z0-9_-]{43}$/, '后半段应是 HMAC-SHA256 签名');
  assert.equal((await c('GET', '/api/student/progress')).status, 200, '正常流程不应受影响');

  // 直接带原始 cookie 头也应通过（不依赖浏览器的 cookie jar）
  const okHeader = await callWithCookie('GET', '/api/student/progress', `lc_learner=${encodeURIComponent(cookieValue)}`);
  assert.equal(okHeader.status, 200);

  const another = makeClient();
  const anotherSession = await another('POST', '/api/student/session', {});
  const anotherCode = anotherSession.json.learner.code;

  // 改编号但沿用原签名
  const forged = await callWithCookie('GET', '/api/student/progress', `lc_learner=${encodeURIComponent(`${anotherCode}.${signature}`)}`);
  assert.equal(forged.status, 401);
  assert.equal(forged.json.error.code, 'learner_cookie_invalid');

  // 签名被改动
  const badSig = await callWithCookie('GET', '/api/student/progress', `lc_learner=${encodeURIComponent(`${code}.${'A'.repeat(43)}`)}`);
  assert.equal(badSig.status, 401);

  // 旧格式（纯编号、无签名）视为失效
  const legacy = await callWithCookie('GET', '/api/student/progress', `lc_learner=${encodeURIComponent(anotherCode)}`);
  assert.equal(legacy.status, 401);
  assert.equal(legacy.json.error.code, 'learner_cookie_invalid');

  // 伪造 cookie 打开页面也要 401，并且服务端会清掉旧 cookie，提示重新输入编号
  const res = await fetch(`${base}/api/student/bootstrap`, { headers: { cookie: `lc_learner=${encodeURIComponent(`${anotherCode}.${signature}`)}` } });
  assert.equal(res.status, 401);
  assert.match(res.headers.getSetCookie().join(';'), /lc_learner=;/);
  const body = await res.json();
  assert.equal(body.error.code, 'learner_cookie_invalid');
});

test('安全：选择题只接受一个选项 id，自由文本 400；复测单选题下发选项且可提交', async () => {
  // 训练页：选择题不接受自由文本
  const c = makeClient();
  await c('POST', '/api/student/session', {});
  await c('POST', '/api/student/consent', { share: true, model: false });
  const list = await c('GET', '/api/student/exercises?course=english');
  const choice = list.json.exercises.find((e) => e.kind === 'choice');
  assert.ok(choice, '英语应有选择题');

  const freeText = await c('POST', '/api/student/attempts', { exerciseId: choice.id, body: 'A，因为材料里说 everyone 不对' });
  assert.equal(freeText.status, 400);
  assert.equal(freeText.json.error.code, 'invalid_choice');

  const detail = await c('GET', `/api/student/exercise/${choice.id}`);
  const optionId = detail.json.exercise.options[0].id;
  const picked = await c('POST', '/api/student/attempts', { exerciseId: choice.id, body: String(optionId).toUpperCase() });
  assert.equal(picked.status, 200);
  const stored = db.prepare('SELECT body FROM attempts WHERE id = ?').get(picked.json.attempt.id);
  assert.equal(stored.body, optionId, '选项应规范化成数据库里的选项 id（大小写按选项定义）');

  // 选择题的追问问的是“为什么选它”，学生回理由不能被判成“没选选项”
  const reflection = await c('POST', `/api/student/attempts/${picked.json.attempt.id}/message`, { text: '我选它是因为 everyone 把调查范围说大了。' });
  assert.equal(reflection.status, 200);
  assert.ok(reflection.json.turn.question.length > 0);
  assert.doesNotMatch(reflection.json.turn.observation, /先在选项里选一个/);

  // 复测页：在英语已发布题包里造一道单选复测，并给一名受试者开通（演示数据里没有单选复测）
  const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = 'english' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
  const retestInfo = db.prepare(`INSERT INTO exercises
    (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, checker_json, sort_order)
    VALUES (?, 'EN-RX-CH', 'retest', 'choice', '单选复测', '材料', '选一个', '', ?, ?, 999)`)
    .run(pack.id, JSON.stringify({ items: [{ key: 'k', label: '选项正确' }] }), JSON.stringify({
      kind: 'choice',
      options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }, { id: 'C', text: '丙' }, { id: 'D', text: '丁' }],
      answer: 'C',
      explain: '解析只在订正后给，复测永远不给',
    }));
  const participantInfo = db.prepare(`INSERT INTO participants (course_id, anon_code, claim_code, stratum, allocation, created_at)
    VALUES ('english', 'EN-X-CH', 'CHX123', 'A', 'assigned', ?)`)
    .run(new Date().toISOString());
  const participantId = Number(participantInfo.lastInsertRowid);
  db.prepare(`INSERT INTO pilot_sessions (participant_id, retest_exercise_id, training_end_at, updated_at)
    VALUES (?, ?, ?, ?)`).run(participantId, Number(retestInfo.lastInsertRowid), new Date(Date.now() - 50 * 3600 * 1000).toISOString(), new Date().toISOString());

  const rg = makeClient();
  const entered = await rg('POST', '/api/student/session', { code: 'EN-X-CH', claim: 'CHX123' });
  assert.equal(entered.status, 200);
  await rg('POST', '/api/student/consent', { share: true, model: false });

  const opened = await rg('GET', '/api/student/retest?course=english');
  assert.equal(opened.json.available, true);
  assert.equal(opened.json.open, true);
  assert.equal(opened.json.exercise.kind, 'choice');
  assert.ok(Array.isArray(opened.json.exercise.options) && opened.json.exercise.options.length >= 2, '选择题复测必须下发选项');
  assert.ok(opened.json.exercise.options.every((o) => o.id && o.text));
  const serialized = JSON.stringify(opened.json.exercise);
  assert.doesNotMatch(serialized, /"answer"/, '复测不得下发答案');
  assert.doesNotMatch(serialized, /"explain"/, '复测不得下发解析');
  assert.equal(opened.json.grading.usesModel, false);

  const submitted = await rg('POST', '/api/student/retest', { course: 'english', body: 'a' });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.json.early, false);
  const retestRow = db.prepare('SELECT body FROM attempts WHERE id = ?').get(submitted.json.attempt.id);
  assert.equal(retestRow.body, 'A', '复测选项应规范化成选项 id');
  const freeRetest = await rg('POST', '/api/student/retest', { course: 'english', body: '我觉得选 A，因为……' });
  assert.equal(freeRetest.status, 400);
  assert.equal(freeRetest.json.error.code, 'invalid_choice');
});

test('P0-3：未同意外部模型时复测不产生任何模型请求，转人工复核', async () => {
  const { config } = await import('../src/config.mjs');
  const realFetch = globalThis.fetch;
  let aiCalls = 0;
  config.ai.baseUrl = 'http://fake-consent.local';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'fake-model';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('http://fake-consent.local')) {
      aiCalls += 1;
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ k: 1, l: 1, m: 1, reason_k: 'ok', reason_l: 'ok', reason_m: 'ok', evidence: 'Fifteen of the 25 students we surveyed', confidence: 0.9 }) } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, options);
  };
  try {
    const participants = await assistant('GET', '/api/assistant/participants?course=english');
    const target = participants.json.participants.find((p) => p.code === 'E-C12');
    assert.ok(target, '应有 E-C12 受试者');
    await assistant('PATCH', `/api/assistant/session/${target.participantId}`, {
      trainingEndAt: new Date(Date.now() - 50 * 3600 * 1000).toISOString(),
    });

    const c = makeClient();
    await c('POST', '/api/student/session', { code: 'E-C12', claim: target.claimCode });
    await c('POST', '/api/student/consent', { share: true, model: false });

    const opened = await c('GET', '/api/student/retest?course=english');
    assert.equal(opened.json.grading.consentModel, false);
    assert.equal(opened.json.grading.usesModel, false);

    const submitted = await c('POST', '/api/student/retest', {
      course: 'english',
      body: 'Fifteen of the 25 students we surveyed wanted the library to open earlier at the weekend, so I suggest opening at 8:00 on Saturdays.',
    });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.json.autoGraded.done, false, '未同意模型时不能自动完成判分');
    assert.equal(submitted.json.autoGraded.modelUsed, false);
    assert.equal(aiCalls, 0, '未同意模型时不得产生任何外部模型请求');

    const row = db.prepare('SELECT source, verdict, evidence FROM scores WHERE attempt_id = ?').get(submitted.json.attempt.id);
    assert.equal(row.source, 'unavailable');
    assert.equal(row.verdict, 'pending');
    assert.match(row.evidence, /未同意/);

    // 老师复核页能看到 pending 的原因
    const review = await teacherEn('GET', '/api/teacher/review?course=english');
    const item = review.json.items.find((i) => i.attemptId === submitted.json.attempt.id);
    assert.ok(item, '待人工复核列表应包含这条复测');
    assert.equal(item.verdict, 'pending');
    assert.match(item.evidence, /未同意/);
  } finally {
    globalThis.fetch = realFetch;
    config.ai.baseUrl = '';
    config.ai.apiKey = '';
    config.ai.model = '';
  }
});

test('追问回复：学生可连续两轮回复，追问按顺序留痕', async () => {
  const c = makeClient();
  await c('POST', '/api/student/session', {});
  await c('POST', '/api/student/consent', { share: true, model: false });
  const list = await c('GET', '/api/student/exercises?course=english');
  const ex = list.json.exercises.find((e) => e.code === 'EN-T1');
  assert.ok(ex, '应有 EN-T1');
  const first = await c('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone needs the library open all night.' });
  assert.equal(first.status, 200);
  const attemptId = first.json.attempt.id;

  const reply1 = await c('POST', `/api/student/attempts/${attemptId}/message`, { text: '我写 everyone 时想指所有学生。' });
  assert.equal(reply1.status, 200);
  assert.ok(reply1.json.turn.question.length > 0, '回复后应给出下一个追问');
  const reply2 = await c('POST', `/api/student/attempts/${attemptId}/message`, { text: '改成 the 20 students we surveyed 更准确。' });
  assert.equal(reply2.status, 200);
  assert.ok(reply2.json.turn.question.length > 0);

  const detail = await c('GET', `/api/student/attempts/${attemptId}`);
  assert.equal(detail.json.turns.length, 3, '首次追问 + 两轮回复应各留一条记录');
  assert.deepEqual(detail.json.turns.map((t) => t.turnNo), [1, 2, 3]);
});

test('复测迟到窗口：迟测只标注不改判，超窗拒绝并记缺测', async () => {
  const now = Date.now();
  const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = 'english' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
  const makeLateStudent = (code, claim, trainingEndAt) => {
    const info = db.prepare(`INSERT INTO participants (course_id, anon_code, claim_code, group_code, stratum, allocation, created_at)
      VALUES ('english', ?, ?, 'coach', 'A', 'assigned', ?)`).run(code, claim, new Date().toISOString());
    const pid = Number(info.lastInsertRowid);
    db.prepare(`INSERT INTO pilot_sessions (participant_id, retest_exercise_id, training_end_at, updated_at)
      VALUES (?, (SELECT id FROM exercises WHERE pack_version_id = ? AND code = 'EN-R1'), ?, ?)`)
      .run(pid, pack.id, trainingEndAt, new Date().toISOString());
    return pid;
  };

  // 74 小时前结束练习：应测时刻 = 26 小时前，按时截止 = 2 小时前 → 正处于迟测窗口
  makeLateStudent('EN-L01', 'LATE01', new Date(now - 74 * 3600 * 1000).toISOString());
  const lateStudent = makeClient();
  const entered = await lateStudent('POST', '/api/student/session', { code: 'EN-L01', claim: 'LATE01' });
  assert.equal(entered.status, 200);
  await lateStudent('POST', '/api/student/consent', { share: true, model: false });

  const opened = await lateStudent('GET', '/api/student/retest?course=english');
  assert.equal(opened.status, 200);
  assert.equal(opened.json.available, true);
  assert.equal(opened.json.open, true);
  assert.equal(opened.json.inLateWindow, true, '应识别为迟测窗口');
  assert.ok(opened.json.lateUntil);
  assert.ok(opened.json.lateWindow.lateHours >= 0);

  const submitted = await lateStudent('POST', '/api/student/retest', {
    course: 'english',
    body: 'Fifteen of the 25 students we surveyed wanted the library to open earlier, so I suggest opening at 8:00 on Saturdays.',
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.json.late, true);
  assert.match(submitted.json.message, /迟测/);
  const row = db.prepare('SELECT late, early FROM attempts WHERE id = ?').get(submitted.json.attempt.id);
  assert.equal(row.late, 1);
  assert.equal(row.early, 0);

  const stats = await teacherEn('GET', '/api/teacher/course/english');
  assert.ok(stats.json.stats.late.pending >= 1, '迟测待评应单独计数');
  const csv = await teacherEn('GET', '/api/teacher/export?course=english');
  assert.match(csv.text, /迟测/);
  assert.match(csv.text, /迟测窗口截止/);

  // 超过迟测窗口：入口关闭，提交 409
  makeLateStudent('EN-L02', 'LATE02', new Date(now - 130 * 3600 * 1000).toISOString());
  const expiredStudent = makeClient();
  await expiredStudent('POST', '/api/student/session', { code: 'EN-L02', claim: 'LATE02' });
  await expiredStudent('POST', '/api/student/consent', { share: true, model: false });
  const closed = await expiredStudent('GET', '/api/student/retest?course=english');
  assert.equal(closed.json.open, false);
  assert.match(closed.json.reason, /迟测窗口/);
  const rejected = await expiredStudent('POST', '/api/student/retest', {
    course: 'english', body: 'Fifteen of the 25 students we surveyed wanted the library to open earlier.',
  });
  assert.equal(rejected.status, 409);
  assert.equal(rejected.json.error.code, 'retest_window_closed');
});

test('训练卡点报表：教师可见聚合与下钻，下钻不含作答正文', async () => {
  const c = makeClient();
  const session = await c('POST', '/api/student/session', {});
  const learnerCode = session.json.learner.code;
  await c('POST', '/api/student/consent', { share: true, model: false });
  const list = await c('GET', '/api/student/exercises?course=english');
  const ex = list.json.exercises.find((e) => e.code === 'EN-T1');
  assert.ok(ex, '应有 EN-T1');
  const firstBody = 'Everyone needs the library to stay open all night.';
  const first = await c('POST', '/api/student/attempts', { exerciseId: ex.id, body: firstBody, elapsedSec: 95 });
  assert.equal(first.status, 200);
  const attemptId = first.json.attempt.id;

  const hint1 = await c('POST', `/api/student/attempts/${attemptId}/hint`, { level: 1 });
  assert.equal(hint1.status, 200);
  const hint2 = await c('POST', `/api/student/attempts/${attemptId}/hint`, { level: 1 });
  assert.equal(hint2.status, 200);
  const msg = await c('POST', `/api/student/attempts/${attemptId}/message`, { text: '我想改成只指调查过的学生。' });
  assert.equal(msg.status, 200);
  const corr = await c('POST', `/api/student/attempts/${attemptId}/correction`, { body: 'Twelve of the 20 students surveyed wanted longer evening hours.' });
  assert.equal(corr.status, 200);

  const ins = await teacherEn('GET', '/api/teacher/training-insights?course=english');
  assert.equal(ins.status, 200);
  assert.ok(ins.json.totals.attempted >= 1);
  const item = ins.json.exercises.find((e) => e.code === 'EN-T1');
  assert.ok(item, '报表应包含 EN-T1');
  assert.ok(item.hintTotal >= 2, `提示数应累计，实际 ${item.hintTotal}`);
  assert.ok(item.avgRounds >= 0);
  assert.ok(item.correctedRows >= 1);
  assert.ok(typeof item.avgDurationSec === 'number');
  assert.ok(ins.json.retestWindow && ins.json.retestWindow.lateHours >= 0);

  const drill = await teacherEn('GET', `/api/teacher/training-insights?course=english&exerciseId=${ex.id}`);
  assert.equal(drill.status, 200);
  const row = drill.json.rows.find((r) => r.learnerCode === learnerCode);
  assert.ok(row, '下钻应能找到这名学生');
  assert.ok(row.hints >= 2 && row.rounds >= 1 && row.corrected === true);
  assert.ok(!JSON.stringify(drill.json.rows).includes(firstBody), '下钻不得返回训练作答正文');
  assert.ok(drill.json.rows.every((r) => !Object.hasOwn(r, 'body')));

  // 权限与跨课校验
  assert.equal((await teacherPg('GET', '/api/teacher/training-insights?course=english')).status, 403);
  assert.equal((await makeClient()('GET', '/api/teacher/training-insights?course=english')).status, 401);
  const pgExercise = db.prepare(`
    SELECT e.id FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
    WHERE p.status = 'published' AND p.course_id = 'programming' AND e.role = 'training' LIMIT 1
  `).get();
  const cross = await teacherEn('GET', `/api/teacher/training-insights?course=english&exerciseId=${pgExercise.id}`);
  assert.equal(cross.status, 404);
});

test('补判重跑：未同意模型不发请求；重跑幂等且不新增评分行', async () => {
  const { config } = await import('../src/config.mjs');
  let aiCalls = 0;
  config.ai.baseUrl = 'http://fake-retry.local';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'fake-model';
  const realFetchImpl = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('http://fake-retry.local')) {
      aiCalls += 1;
      const payload = {
        k: 1, l: 1, m: 1,
        reason_k: '有建议', reason_l: '引用了数据', reason_m: '范围合适',
        evidence: 'Fifteen of the 25 students we surveyed',
        confidence: 0.9,
      };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return realFetchImpl(url, options);
  };
  try {
    const pack = db.prepare("SELECT id FROM pack_versions WHERE course_id = 'english' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
    const exRow = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND code = 'EN-R1'").get(pack.id);
    assert.ok(exRow, '应有英语复测题 EN-R1');
    const body = 'Fifteen of the 25 students we surveyed wanted the library to open earlier at the weekend, so I suggest opening at 8:00 on Saturdays.';
    const learnerInfo = db.prepare(`INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at)
      VALUES ('S-RETRY01', 1, 0, ?, ?)`).run(new Date().toISOString(), new Date().toISOString());
    const learnerId = Number(learnerInfo.lastInsertRowid);
    const attemptInfo = db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
      VALUES (?, 'english', ?, ?, 'retest_first', ?, ?)`).run(learnerId, pack.id, exRow.id, body, new Date().toISOString());
    const attemptId = Number(attemptInfo.lastInsertRowid);
    db.prepare("INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (?, 'B-RETRY01', 'pending', '', 'unavailable', ?)")
      .run(attemptId, new Date().toISOString());

    const denied = await teacherEn('POST', '/api/teacher/grading/retry', { attemptId });
    assert.equal(denied.status, 409);
    assert.equal(denied.json.error.code, 'consent_missing');
    assert.equal(aiCalls, 0, '未同意模型时重跑不得发外部请求');

    db.prepare('UPDATE learners SET consent_model = 1 WHERE id = ?').run(learnerId);
    const firstRun = await teacherEn('POST', '/api/teacher/grading/retry', { attemptId });
    assert.equal(firstRun.status, 200);
    assert.equal(firstRun.json.unchanged, false);
    assert.equal(firstRun.json.autoGraded.done, true);
    assert.equal(aiCalls, 1);
    assert.equal(firstRun.json.score.verdict, 'pass');

    const secondRun = await teacherEn('POST', '/api/teacher/grading/retry', { attemptId });
    assert.equal(secondRun.status, 200);
    assert.equal(secondRun.json.unchanged, true, '已锁定的评分重跑应幂等');
    assert.equal(aiCalls, 1, '第二次重跑不应再调模型');
    const scoreCount = db.prepare('SELECT COUNT(*) AS n FROM scores WHERE attempt_id = ?').get(attemptId).n;
    assert.equal(scoreCount, 1, '重跑不得新增评分行');
  } finally {
    globalThis.fetch = realFetchImpl;
    config.ai.baseUrl = '';
    config.ai.apiKey = '';
    config.ai.model = '';
  }
});

test('知识点种子幂等，学生掌握度只看自己的证据且不泄露答案', async () => {
  const before = db.prepare("SELECT COUNT(*) AS n FROM knowledge_points WHERE course_id = 'english'").get().n;
  seedKnowledge(db, { courses: ['english'] });
  const after = db.prepare("SELECT COUNT(*) AS n FROM knowledge_points WHERE course_id = 'english'").get().n;
  assert.equal(after, before, '重复播种不应新增知识点');
  const tagged = db.prepare(`
    SELECT COUNT(DISTINCT ek.exercise_id) AS n FROM exercise_kc ek
    JOIN knowledge_points k ON k.id = ek.kp_id WHERE k.course_id = 'english'
  `).get().n;
  assert.ok(tagged >= 20, `英语已标注题数应覆盖试点题包，实际 ${tagged}`);

  const c = makeClient();
  const session = await c('POST', '/api/student/session', {});
  const learnerCode = session.json.learner.code;
  const overview = await c('GET', '/api/student/mastery');
  assert.equal(overview.status, 200);
  const english = overview.json.courses.find((item) => item.code === 'english');
  assert.ok(english.configured, '英语应已配置知识点');
  const empty = await c('GET', '/api/student/mastery?course=english');
  assert.equal(empty.json.available, true);
  assert.equal(empty.json.kps.length, 9);
  assert.ok(empty.json.recommend && empty.json.recommend.exerciseId, '没有记录时应推荐一道没做过的题');
  const serialized = JSON.stringify(empty.json);
  assert.doesNotMatch(serialized, /"answer"/, '掌握度接口不得返回答案');
  assert.doesNotMatch(serialized, /"explain"/, '掌握度接口不得返回解析');

  const list = await c('GET', '/api/student/exercises?course=english');
  const enT1 = list.json.exercises.find((e) => e.code === 'EN-T1');
  await c('POST', '/api/student/consent', { share: true, model: false });
  const submitted = await c('POST', '/api/student/attempts', {
    exerciseId: enT1.id, body: 'Everyone needs the library to stay open all night.', elapsedSec: 30,
  });
  assert.equal(submitted.status, 200);

  const detail = await c('GET', '/api/student/mastery?course=english');
  const kc1 = detail.json.kps.find((kp) => kp.name === '建议表达');
  assert.equal(kc1.scaffold.evidenceCount, 1, '首答应记入支架轨');
  assert.equal(kc1.independent.evidenceCount, 0, '训练不能推动独立轨');
  assert.equal(kc1.independent.state, 'insufficient');

  const other = makeClient();
  await other('POST', '/api/student/session', {});
  const otherDetail = await other('GET', '/api/student/mastery?course=english');
  const otherKc1 = otherDetail.json.kps.find((kp) => kp.name === '建议表达');
  assert.equal(otherKc1.scaffold.evidenceCount, 0, '不能读到别人的掌握度');
  assert.equal((await makeClient()('GET', '/api/student/mastery?course=english')).status, 401);
  void learnerCode;
});

test('知识点标签变更：已发布题包必须新版本；草稿可改并触发定向重算', async () => {
  const knowledge = await teacherEn('GET', '/api/teacher/knowledge?course=english');
  assert.equal(knowledge.status, 200);
  assert.ok(knowledge.json.kps.length >= 8);
  assert.ok(knowledge.json.exercises.length >= 7);
  const fallbackTagged = knowledge.json.exercises.find((ex) => ex.kpIds.length > 0);
  assert.ok(fallbackTagged, '试点题包应已有知识点标签');
  const suggestKp = knowledge.json.kps.find((kp) => kp.name === '建议表达');

  // 已发布题包不允许直接改标签（标签进签认哈希）
  const blocked = await teacherEn('PATCH', `/api/teacher/exercises/${fallbackTagged.id}/knowledge`, { kpIds: [suggestKp.id], weights: { [suggestKp.id]: 3 } });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'published_tag_edit_forbidden');

  // 新建草稿后允许改标签，且版本复制不丢标签
  const draft = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '知识点复制验证' });
  assert.equal(draft.status, 200);
  const newEnT1 = db.prepare("SELECT id FROM exercises WHERE pack_version_id = ? AND code = 'EN-T1'").get(draft.json.pack.id);
  const copied = db.prepare('SELECT COUNT(*) AS n FROM exercise_kc WHERE exercise_id = ?').get(newEnT1.id).n;
  assert.ok(copied >= 1, '新版本应复制知识点标签');
  const tagged = await teacherEn('PATCH', `/api/teacher/exercises/${newEnT1.id}/knowledge`, { kpIds: [suggestKp.id], weights: { [suggestKp.id]: 3 } });
  assert.equal(tagged.status, 200, '草稿版本允许改标签');
  assert.ok(tagged.json.masterySync && tagged.json.masterySync.recomputed >= 0, '改标签应返回掌握度重算结果');
  const tagRows = db.prepare('SELECT kp_id, weight FROM exercise_kc WHERE exercise_id = ?').all(newEnT1.id);
  assert.deepEqual(tagRows.map((row) => row.kp_id), [suggestKp.id]);
  assert.equal(tagRows[0].weight, 3);
  assert.ok(db.prepare("SELECT 1 AS ok FROM audits WHERE action = 'tag_exercise' LIMIT 1").get());

  const programming = await teacherPg('GET', '/api/teacher/knowledge?course=programming');
  assert.equal(programming.status, 200);
  const pgKp = programming.json.kps[0];
  const cross = await teacherEn('PATCH', `/api/teacher/exercises/${newEnT1.id}/knowledge`, { kpIds: [pgKp.id] });
  assert.equal(cross.status, 400);
  assert.equal(cross.json.error.code, 'invalid_kp');
  assert.equal((await teacherPg('PATCH', `/api/teacher/exercises/${newEnT1.id}/knowledge`, { kpIds: [] })).status, 403);

  const mastery = await teacherEn('GET', '/api/teacher/mastery?course=english');
  assert.equal(mastery.status, 200);
  assert.ok(mastery.json.kps.length >= 8);
  assert.ok(mastery.json.coverage.ratio > 0);
  assert.ok(mastery.json.kps.every((kp) => typeof kp.smallSample === 'boolean'));
  assert.ok(mastery.json.kps.some((kp) => kp.smallSample === true && kp.independentAvgPct === null), '小样本不给百分比');
});

test('复测锁定后按评分项产生独立证据；历史回填幂等', async () => {
  const learner = db.prepare("SELECT id FROM learners WHERE anon_code = 'E-T12'").get();
  assert.ok(learner, 'AI 自动判分测试里的 E-T12 应存在');
  const events = db.prepare("SELECT kind, COUNT(*) AS n FROM mastery_events WHERE learner_id = ? GROUP BY kind").all(learner.id);
  const independent = events.find((row) => row.kind === 'independent')?.n || 0;
  assert.equal(independent, 3, '复测三项 rubric 应各产生一条独立证据（人工改判覆盖同一事件）');
  const snapshot = db.prepare(`
    SELECT COUNT(*) AS n, SUM(independent_count) AS total FROM mastery WHERE learner_id = ?
  `).get(learner.id);
  assert.ok(snapshot.n >= 3);
  assert.equal(snapshot.total, 3);

  // 第一次回填会把历史上直接写入的作答补齐；第二次必须完全幂等
  backfillLearning(db);
  const before = {
    metrics: db.prepare('SELECT COUNT(*) AS n FROM attempt_metrics').get().n,
    events: db.prepare('SELECT COUNT(*) AS n FROM mastery_events').get().n,
    mastery: db.prepare('SELECT COUNT(*) AS n FROM mastery').get().n,
  };
  backfillLearning(db);
  const after = {
    metrics: db.prepare('SELECT COUNT(*) AS n FROM attempt_metrics').get().n,
    events: db.prepare('SELECT COUNT(*) AS n FROM mastery_events').get().n,
    mastery: db.prepare('SELECT COUNT(*) AS n FROM mastery').get().n,
  };
  assert.deepEqual(after, before, '重复回填不应新增指标/证据/快照行');
});

test('发布质量门：坏题阻断、修复后签认发布、编辑使签认失效', async () => {
  const draft = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '质量门验证' });
  assert.equal(draft.status, 200);
  const packId = draft.json.pack.id;
  const enT2 = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND code = 'EN-T2'").get(packId);
  const originalChecker = enT2.checker_json;
  const badChecker = { ...JSON.parse(originalChecker), answer: 'Z' };
  const patched = await teacherEn('PATCH', `/api/teacher/exercises/${enT2.id}`, { checker: badChecker });
  assert.equal(patched.status, 200);

  const validated = await teacherEn('POST', `/api/teacher/packs/${packId}/validate`, {});
  assert.equal(validated.status, 200);
  assert.equal(validated.json.validation.ok, false);
  assert.ok(validated.json.validation.severe.some((item) => item.code === 'answer_out_of_range'));

  const blockedPublish = await teacherEn('POST', `/api/teacher/packs/${packId}/publish`, {});
  assert.equal(blockedPublish.status, 409);
  assert.equal(blockedPublish.json.error.code, 'invalid_content');

  // 修复坏题 → 质量门通过 → 逐题签认 → 发布（演示模式）
  await teacherEn('PATCH', `/api/teacher/exercises/${enT2.id}`, { checker: JSON.parse(originalChecker) });
  const okValidation = await teacherEn('POST', `/api/teacher/packs/${packId}/validate`, {});
  assert.equal(okValidation.json.validation.ok, true);
  const signed = await teacherEn('POST', `/api/teacher/packs/${packId}/signoff`, {});
  assert.equal(signed.status, 200);
  assert.equal(signed.json.signoff.signed, signed.json.signoff.total);

  // 签认后编辑标题：该题签认失效，整包不再全签
  const enT1 = db.prepare("SELECT id FROM exercises WHERE pack_version_id = ? AND code = 'EN-T1'").get(packId);
  await teacherEn('PATCH', `/api/teacher/exercises/${enT1.id}`, { title: '被编辑过的标题' });
  const detail = await teacherEn('GET', '/api/teacher/course/english');
  const pack = detail.json.packs.find((item) => item.id === packId);
  assert.ok(pack.signoff.signed < pack.signoff.total, '编辑后签认应失效');

  const published = await teacherEn('POST', `/api/teacher/packs/${packId}/publish`, {});
  assert.equal(published.status, 200);
  assert.ok(published.json.pack.content_hash, '发布应写入内容哈希');
  assert.ok(published.json.validation.checkedAt);
});

test('试点模式：未逐题签认不能发布；签认后可发布', async () => {
  const { config } = await import('../src/config.mjs');
  const prevMode = config.mode;
  config.mode = 'pilot';
  try {
    const draft = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: '试点签认验证' });
    assert.equal(draft.status, 200);
    const packId = draft.json.pack.id;
    const blocked = await teacherEn('POST', `/api/teacher/packs/${packId}/publish`, {});
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.error.code, 'signoff_required');
    assert.ok(blocked.json.error.details.total > 0);

    const signed = await teacherEn('POST', `/api/teacher/packs/${packId}/signoff`, {});
    assert.equal(signed.status, 200);
    assert.equal(signed.json.signoff.signed, signed.json.signoff.total);
    const published = await teacherEn('POST', `/api/teacher/packs/${packId}/publish`, {});
    assert.equal(published.status, 200);
    assert.equal(published.json.pack.status, 'published');
  } finally {
    config.mode = prevMode;
  }
});

test('同意生命周期：改写同意文本版本、可撤回、可导出、可删除', async () => {
  const c = makeClient();
  const session = await c('POST', '/api/student/session', {});
  const learnerCode = session.json.learner.code;
  const initial = await c('GET', '/api/student/consent-state');
  assert.equal(initial.status, 200);
  assert.ok(initial.json.textVersion);
  assert.equal(initial.json.share, false);
  assert.equal(initial.json.model, false);

  const saved = await c('POST', '/api/student/consent', { share: true, model: true, notify: false });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.consent.share, true);
  assert.equal(saved.json.consent.model, true);
  assert.equal(saved.json.consent.notify, false);
  const after = await c('GET', '/api/student/consent-state');
  assert.equal(after.json.share, true);
  assert.equal(after.json.model, true);
  assert.equal(after.json.notify, false);
  assert.ok(after.json.history.length >= 3, '同意/撤回要留 consent_events');
  assert.ok(after.json.history.every((item) => item.textVersion), '事件带文本版本');

  // 撤回 model
  await c('POST', '/api/student/consent', { model: false });
  const revoked = await c('GET', '/api/student/consent-state');
  assert.equal(revoked.json.model, false);
  assert.ok(revoked.json.history.some((item) => item.purpose === 'model' && item.granted === false));

  // 做一次训练，导出自己数据
  const list = await c('GET', '/api/student/exercises?course=english');
  const ex = list.json.exercises.find((item) => item.code === 'EN-T1');
  await c('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone needs the library open all night.' });
  const exported = await c('GET', '/api/student/export');
  assert.equal(exported.status, 200);
  assert.equal(exported.json.learner.code, learnerCode);
  assert.ok(exported.json.attempts.some((attempt) => attempt.body.includes('Everyone needs')));
  assert.ok(Array.isArray(exported.json.coachTurns));
  assert.ok(Array.isArray(exported.json.consentEvents));
  assert.ok(!exported.text.includes('E-T01'), '导出不应包含其他学习者的数据');

  // 删除需要确认
  const rejected = await c('DELETE', '/api/student/data', { confirm: 'no' });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.json.error.code, 'confirm_required');
  const deleted = await c('DELETE', '/api/student/data', { confirm: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.ok, true);

  // 删除后：旧 cookie 失效、库里没有该学习者与作答
  const afterDelete = await c('GET', '/api/student/progress');
  assert.equal(afterDelete.status, 401);
  assert.equal(db.prepare('SELECT 1 AS ok FROM learners WHERE anon_code = ?').get(learnerCode), undefined);
  const attemptsLeft = db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE learner_id IN (SELECT id FROM learners WHERE anon_code = ?)').get(learnerCode).n;
  assert.equal(attemptsLeft, 0);
  assert.ok(db.prepare("SELECT 1 AS ok FROM audits WHERE action = 'delete_learner_data' ORDER BY id DESC LIMIT 1").get());
});

test('管理员导出：默认不含正文，full=1 才含且写审计；系统计数含新表', async () => {
  const admin2 = makeClient();
  const login = await admin2('POST', '/api/auth/login', { username: 'admin', password: 'admin-pass' });
  assert.equal(login.status, 200);
  const normal = await admin2('GET', '/api/admin/export');
  assert.equal(normal.status, 200);
  assert.ok(Array.isArray(normal.json.attempts));
  assert.equal(normal.json.attemptBodies, undefined, '默认导出不含正文');
  assert.ok(Array.isArray(normal.json.mastery) || normal.json.mastery.length === 0);
  assert.ok(Array.isArray(normal.json.knowledgePoints));

  const full = await admin2('GET', '/api/admin/export?full=1&reason=教学教研全量归档核查');
  assert.equal(full.status, 200);
  assert.ok(Array.isArray(full.json.attemptBodies) && full.json.attemptBodies.length >= 0);
  assert.ok(db.prepare("SELECT 1 AS ok FROM audits WHERE action = 'admin_export_full' ORDER BY id DESC LIMIT 1").get());

  const system = await admin2('GET', '/api/admin/system');
  assert.equal(system.status, 200);
  assert.ok(system.json.counts.knowledge_points >= 1);
  assert.ok(system.json.counts.attempt_metrics >= 0);
  assert.equal(typeof system.json.observability.pendingGrading, 'number');
  assert.equal(typeof system.json.observability.lateRetests, 'number');
  assert.equal(system.json.retestOnTimeGraceHours, 24);
  assert.equal(system.json.retestLateHours, 72);
  assert.equal((await teacherEn('GET', '/api/admin/export')).status, 403);
});

test('知识点 CSV：解析、导入、覆盖与导出（域层）', async () => {
  const { parseCsv, applyKcsCsv, exportKcsCsv, knowledgeCoverage } = await import('../src/domain/kcs-import.mjs');
  const parsed = parseCsv('a,b\n"含,逗号","含""引号"""\n');
  assert.deepEqual(parsed, [['a', 'b'], ['含,逗号', '含"引号"']]);

  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('ck','导入课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('ck', 1, 'draft', 'v1', '2026-01-01T00:00:00.000Z')").run();
  const checker = JSON.stringify({ kind: 'choice', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }], answer: 'A' });
  for (const code of ['Q1', 'Q2']) {
    db.prepare("INSERT INTO exercises (pack_version_id, code, role, kind, title, question, rubric_json, checker_json) VALUES (1, ?, 'training', 'choice', ?, 'q', ?, ?)")
      .run(code, code, JSON.stringify({ items: [{ key: 'k', label: '对' }] }), checker);
  }
  const csv = [
    'course,exercise_code,kp_code,kp_name,weight,rubric_key',
    'ck,Q1,K1,知识点一,3,',
    'ck,Q2,K1,知识点一,5,',
    'ck,Q2,K2,知识点二,2,',
    'ck,QX,K1,知识点一,3,',
    'ck,Q1,K1,知识点一,9,',
  ].join('\n');
  const report = applyKcsCsv(db, { course: 'ck', csv });
  assert.equal(report.tagsWritten, 3);
  assert.ok(report.errors.length >= 2, '未知题号与非法权重应报错');
  const coverage = knowledgeCoverage(db, 'ck');
  assert.equal(coverage.tagged, 2);
  assert.equal(coverage.weighted, 2);
  assert.equal(coverage.tagRatio, 1);
  assert.equal(coverage.difficultyRatio, 1);

  const exported = exportKcsCsv(db, 'ck');
  assert.match(exported, /ck,Q1,K1,知识点一,3,/);
  assert.equal(parseCsv(exported).length, 4);

  // 覆盖导入：Q1 改为 K2
  const replaceCsv = 'course,exercise_code,kp_code,kp_name,weight,rubric_key\nck,Q1,K2,知识点二,1,';
  applyKcsCsv(db, { course: 'ck', csv: replaceCsv, replace: true });
  const rows = db.prepare("SELECT k.code FROM exercise_kc ek JOIN knowledge_points k ON k.id=ek.kp_id JOIN exercises e ON e.id=ek.exercise_id WHERE e.code='Q1'").all();
  assert.deepEqual(rows.map((row) => row.code), ['K2']);

  // 只写草稿：把包改成 published 后必须拒绝
  db.prepare("UPDATE pack_versions SET status='published'").run();
  assert.throws(() => applyKcsCsv(db, { course: 'ck', csv }), /只能写入草稿版本/);
  db.close();
});

test('知识点 CSV 导入 API：仅草稿可导入，导出带难度与 rubric 映射', async () => {
  const before = await teacherEn('POST', '/api/teacher/knowledge/import', {
    course: 'english', csv: 'course,exercise_code,kp_code,kp_name,weight,rubric_key\nenglish,EN-T1,EN-KC1,建议表达,4,',
  });
  assert.equal(before.status, 409, '最新版本不是草稿时应拒绝导入');
  assert.equal(before.json.error.code, 'draft_required');

  const draft = await teacherEn('POST', '/api/teacher/packs/english/new-version', { label: 'CSV 导入验证' });
  assert.equal(draft.status, 200);
  // 新草稿继承了整包标签与难度，先导出留作恢复用
  const beforeExport = await teacherEn('GET', '/api/teacher/knowledge/export?course=english');
  assert.equal(beforeExport.status, 200);
  assert.match(beforeExport.text, /course,exercise_code,kp_code,kp_name,weight,rubric_key/);

  const csv = 'course,exercise_code,kp_code,kp_name,weight,rubric_key\nenglish,EN-T1,EN-KC1,建议表达,4,';
  const imported = await teacherEn('POST', '/api/teacher/knowledge/import', { course: 'english', csv, replace: true });
  assert.equal(imported.status, 200);
  assert.equal(imported.json.report.tagsWritten, 1);
  const coverage = imported.json.report.coverage;
  assert.equal(coverage.packStatus, 'draft');
  assert.ok(coverage.tagRatio < 0.5, '覆盖导入后只有一条标签');

  const exported = await teacherEn('GET', '/api/teacher/knowledge/export?course=english');
  assert.equal(exported.status, 200);
  assert.match(exported.text, /EN-T1,EN-KC1,建议表达,4,/);

  // 用导入前导出的完整 CSV 恢复：整包 100% 标签与难度、综合练习占比 ≤20%
  const restored = await teacherEn('POST', '/api/teacher/knowledge/import', { course: 'english', csv: beforeExport.text.replace(/^\uFEFF/, ''), replace: true });
  assert.equal(restored.status, 200);
  assert.equal(restored.json.report.coverage.tagRatio, 1);
  assert.equal(restored.json.report.coverage.difficultyRatio, 1);
  assert.ok(restored.json.report.coverage.fallbackRatio <= 0.2, '综合练习占比应 ≤20%');
});

test('F2 错题本＋复习：失败建项、到期开始、复习作答更新间隔、统计排除复习', async () => {
  const c = makeClient();
  const session = await c('POST', '/api/student/session', {});
  const learnerId = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(session.json.learner.code).id;
  await c('POST', '/api/student/consent', { share: true });
  const list = await c('GET', '/api/student/exercises?course=english');
  const wrongChoice = list.json.exercises.find((ex) => ex.code === 'EN-T2');
  assert.ok(wrongChoice);
  const wrongAnswer = wrongChoice.checker?.answer === 'A' ? 'B' : 'A';
  const first = await c('POST', '/api/student/attempts', { exerciseId: wrongChoice.id, body: wrongAnswer });
  assert.equal(first.status, 200);
  assert.equal(first.json.assessment.verdict, 'deny');
  const items = db.prepare('SELECT * FROM review_items WHERE learner_id = ? ORDER BY id DESC LIMIT 2').all(learnerId);
  assert.ok(items.length >= 2, '答错按知识点建复习项');
  assert.ok(items.every((item) => item.state === 'due' && item.due_at > new Date().toISOString()), '新错题次日到期');

  // 到期队列：挑一个同知识点还有未做题的复习项，把到期日拨到过去
  const kc2 = db.prepare("SELECT id FROM knowledge_points WHERE course_id='english' AND name='调查数据转述'").get();
  const reviewable = items.find((item) => item.kp_id === kc2.id) || items[0];
  db.prepare("UPDATE review_items SET due_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(reviewable.id);
  const queue = await c('GET', '/api/student/review');
  assert.equal(queue.status, 200);
  assert.ok(queue.json.counts.due >= 1);
  const dueItem = queue.json.due.find((item) => item.id === reviewable.id);
  assert.ok(dueItem);

  const started = await c('POST', `/api/student/review/${reviewable.id}/start`, {});
  assert.equal(started.status, 200);
  assert.ok(started.json.exercise.id !== wrongChoice.id, '复习应换一道没做过的题');
  const reviewAttempt = await c('POST', '/api/student/attempts', {
    exerciseId: started.json.exercise.id,
    body: wrongChoice.kind === 'choice' ? 'A' : 'Review answer',
    reviewItemId: reviewable.id,
  });
  assert.equal(reviewAttempt.status, 200);
  const itemAfter = db.prepare('SELECT * FROM review_items WHERE id = ?').get(reviewable.id);
  assert.ok(itemAfter.last_review_at, '复习后记录时间');
  assert.equal(itemAfter.reps, 1);
  assert.ok(db.prepare('SELECT 1 AS ok FROM review_logs WHERE review_item_id = ?').get(reviewable.id));
  assert.ok(db.prepare('SELECT 1 AS ok FROM attempts WHERE id = ? AND review_item_id IS NOT NULL').get(db.prepare("SELECT id FROM attempts WHERE review_item_id IS NOT NULL ORDER BY id DESC LIMIT 1").get().id));
  const ins = await teacherEn('GET', '/api/teacher/training-insights?course=english');
  assert.equal(ins.status, 200);
  assert.equal(ins.json.totals.attempted, db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE course_id='english' AND stage='first' AND review_item_id IS NULL").get().n, '复习作答不计入首答基线');

  // 暂停后队列不出现到期项
  const paused = await c('POST', `/api/student/review/${items[1].id}/pause`, { paused: true });
  assert.equal(paused.status, 200);
  assert.equal(db.prepare('SELECT state FROM review_items WHERE id = ?').get(items[1].id).state, 'paused');
});

test('F12 站内提醒：到期生成、去重、关闭、已读；通道自检', async () => {
  const { generateNotifications } = await import('../src/domain/notifications.mjs');
  const now = new Date();
  const setup = (anon, { trainingHoursAgo = 49, optOut = 0 } = {}) => {
    db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('programming', ?, 'coach', 'A', 'assigned', ?)")
      .run(anon, now.toISOString());
    const pid = Number(db.prepare("SELECT id FROM participants WHERE anon_code = ?").get(anon).id);
    db.prepare('INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES (?, ?, ?)')
      .run(pid, new Date(now.getTime() - trainingHoursAgo * 3600 * 1000).toISOString(), now.toISOString());
    db.prepare('INSERT INTO learners (anon_code, participant_id, consent_share, notify_opt_out, created_at, last_seen_at) VALUES (?, ?, 1, ?, ?, ?)')
      .run(anon, pid, optOut, now.toISOString(), now.toISOString());
    return pid;
  };
  const pid = setup('N-DUE-1');
  const first = generateNotifications(db, now);
  assert.ok(first.created >= 1);
  const second = generateNotifications(db, now);
  assert.equal(second.created, 0, '同一提醒不重复生成');
  const notif = db.prepare('SELECT * FROM notifications WHERE learner_id = (SELECT id FROM learners WHERE anon_code = ?) ORDER BY id DESC LIMIT 1').get('N-DUE-1');
  assert.equal(notif.kind, 'retest_due');
  assert.equal(notif.read_at, null);

  // 学生端读取与已读
  const c = makeClient();
  await c('POST', '/api/student/session', {});
  // 直接把新会话绑定到该学习者
  const sessionLearner = db.prepare("SELECT * FROM learners WHERE anon_code = 'N-DUE-1'").get();
  assert.ok(sessionLearner);
  const listed = await c('GET', '/api/student/notifications');
  assert.equal(listed.status, 200);
  assert.ok(Array.isArray(listed.json.items));
  const read = await c('POST', '/api/student/notifications/read-all', {});
  assert.equal(read.status, 200);
  void pid;

  // 关闭提醒的学生不生成
  setup('N-OPT-OUT', { optOut: 1 });
  const before = db.prepare('SELECT COUNT(*) AS n FROM notifications').get().n;
  generateNotifications(db, now);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notifications').get().n, before, '关闭提醒后不再生成');

  const test = await teacherPg('POST', '/api/teacher/notifications/test', {});
  assert.equal(test.status, 200);
  assert.ok(test.json.channels.inapp === true);
});

test('F3 等效复测卷：确定性分卷、提交锁定卷号、独立证据按卷题产生', async () => {
  const { upsertForm, assignForm } = await import('../src/domain/retest-forms.mjs');
  const pgPack = db.prepare("SELECT * FROM pack_versions WHERE course_id='programming' AND status='published' ORDER BY version_no DESC LIMIT 1").get();
  const pgRetest = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND code = 'PG-R1'").get(pgPack.id);
  assert.ok(pgRetest);
  // 清理旧卷，建 3 套（测试库只有一道复测题，用同一道题建 3 套验证分卷机制）
  db.prepare("DELETE FROM retest_form_items").run();
  db.prepare("DELETE FROM retest_forms WHERE course_id='programming'").run();
  for (const code of ['PG-A', 'PG-B', 'PG-C']) {
    upsertForm(db, { courseCode: 'programming', code, label: `测试卷 ${code}`, exerciseCodes: ['PG-R1'] });
  }
  const assigned = new Set();
  for (let i = 0; i < 30; i += 1) {
    const form = assignForm(db, { courseCode: 'programming', anonCode: `S-${i}` });
    assert.ok(form && ['PG-A', 'PG-B', 'PG-C'].includes(form.code));
    assert.equal(assignForm(db, { courseCode: 'programming', anonCode: `S-${i}` }).code, form.code, '同一学生固定卷');
    assigned.add(form.code);
  }
  assert.equal(assigned.size, 3, '哈希分配应覆盖 3 套卷');

  // 建一个已到复测窗口的受试者并绑定学习会话
  const now = new Date();
  db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('programming', 'F3-P1', 'coach', 'A', 'assigned', ?)")
    .run(now.toISOString());
  const pid = Number(db.prepare("SELECT id FROM participants WHERE anon_code='F3-P1'").get().id);
  db.prepare('INSERT INTO pilot_sessions (participant_id, training_end_at, retest_exercise_id, updated_at) VALUES (?, ?, ?, ?)')
    .run(pid, new Date(now.getTime() - 49 * 3600 * 1000).toISOString(), pgRetest.id, now.toISOString());
  const c = makeClient();
  const session = await c('POST', '/api/student/session', {});
  const sessionLearnerId = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(session.json.learner.code).id;
  await c('POST', '/api/student/consent', { share: true });
  db.prepare('UPDATE learners SET participant_id = ? WHERE id = ?').run(pid, sessionLearnerId);

  const view1 = await c('GET', '/api/student/retest?course=programming');
  assert.equal(view1.status, 200);
  assert.ok(view1.json.form, '应返回分配的卷');
  const view2 = await c('GET', '/api/student/retest?course=programming');
  assert.equal(view2.json.form.code, view1.json.form.code, '重复进入卷号固定');

  const submitted = await c('POST', '/api/student/retest', { course: 'programming', body: 'stock <= 3', explanation: '3 在边界上，所以要包含 3。' });
  assert.equal(submitted.status, 200);
  const attempt = db.prepare("SELECT * FROM attempts WHERE learner_id = ? AND stage='retest_first'").get(sessionLearnerId);
  assert.ok(attempt);
  assert.equal(attempt.retest_form_id, view1.json.form.id ?? db.prepare('SELECT id FROM retest_forms WHERE course_id=? AND code=?').get('programming', view1.json.form.code).id);
  const repeat = await c('POST', '/api/student/retest', { course: 'programming', body: 'stock <= 3', explanation: '3 在边界上，所以要包含 3。' });
  assert.equal(repeat.status, 200);
  assert.equal(repeat.json.repeated, true);
  // 程序题里的临界值解释由教师盲审判定，教师锁定后才产生独立证据
  const graded = await teacherPg('POST', '/api/teacher/review', { attemptId: attempt.id, k: 1, l: 1, evidence: '全部预置名单通过，也解释了 3 计入的原因' });
  assert.equal(graded.status, 200);
  const independentCount = db.prepare("SELECT COUNT(*) AS n FROM mastery_events WHERE kind='independent' AND attempt_id = ?").get(attempt.id).n;
  assert.ok(independentCount >= 1, '等效卷复测同样按卷题知识点产生独立证据');

  const teacherForms = await teacherPg('GET', '/api/teacher/retest-forms?course=programming');
  assert.equal(teacherForms.status, 200);
  assert.equal(teacherForms.json.forms.length, 3);
});

test('管理员 AI 用量账：按用途/按天汇总，不含正文', async () => {
  const { recordAiUsage, usageSummary } = await import('../src/domain/ai-usage.mjs');
  const { config } = await import('../src/config.mjs');
  const prevIn = config.ai.priceInPerM;
  const prevOut = config.ai.priceOutPerM;
  config.ai.priceInPerM = 2;
  config.ai.priceOutPerM = 8;
  try {
    const before = usageSummary(db, { days: 7 });
    recordAiUsage(db, { purpose: 'unit_test', model: 'm1', promptTokens: 1_000_000, completionTokens: 500_000 });
    recordAiUsage(db, { purpose: 'unit_test', model: 'm1', promptTokens: 0, completionTokens: 0 });
    const after = usageSummary(db, { days: 7 });
    assert.equal(after.totals.calls, before.totals.calls + 2);
    const purpose = after.byPurpose.find((row) => row.purpose === 'unit_test');
    assert.equal(purpose.calls, 2);
    assert.ok(Math.abs(purpose.cost - 6) < 0.0001, '成本 = 1M×2/1M + 0.5M×8/1M = 6 元');
    assert.ok(after.byDay.length >= 1);

    const adminUsage = await admin('GET', '/api/admin/usage?days=7');
    assert.equal(adminUsage.status, 200);
    assert.ok(adminUsage.json.totals.calls >= 2);
    assert.ok(Array.isArray(adminUsage.json.byPurpose));
    assert.equal(adminUsage.json.prices.inputPerM, 2);
    assert.equal((await teacherEn('GET', '/api/admin/usage')).status, 403);
    assert.equal((await makeClient()('GET', '/api/admin/usage')).status, 401);
  } finally {
    config.ai.priceInPerM = prevIn;
    config.ai.priceOutPerM = prevOut;
  }
});

test('教师端等效复测卷与复习到期视图可读', async () => {
  const forms = await teacherPg('GET', '/api/teacher/retest-forms?course=programming');
  assert.equal(forms.status, 200);
  assert.ok(forms.json.forms.length >= 1);
  assert.ok(forms.json.forms.every((form) => form.items.every((item) => item.role === 'retest')));
  const due = await teacherPg('GET', '/api/teacher/review-due?course=programming');
  assert.equal(due.status, 200);
  assert.equal(typeof due.json.counts.due, 'number');
  const course = await teacherPg('GET', '/api/teacher/course/programming');
  assert.equal(course.status, 200);
  assert.ok(course.json.review && typeof course.json.review.counts.due === 'number');
});

test('书架返回真实 book.id、未登录 loans 为数组且非法进度不崩溃', async () => {
  const anon = makeClient();
  const anonShelf = await anon('GET', '/api/books/shelf');
  assert.equal(anonShelf.status, 200);
  assert.ok(Array.isArray(anonShelf.json.loans));

  const client = makeClient();
  await client('POST', '/api/student/session', {});
  await client('POST', '/api/student/consent', { share: true });
  const list = await client('GET', '/api/books');
  const targetBook = list.json.books[list.json.books.length - 1];
  assert.ok(targetBook.id > 1, '选一本 id > 1 的书以验证不会被 book_shelf.id 覆盖');

  const putRes = await client('PUT', `/api/books/${targetBook.id}/shelf`, { status: 'reading', progress: 'not-a-number' });
  assert.equal(putRes.status, 200);
  assert.equal(putRes.json.shelf.progress, 0);

  const shelf = await client('GET', '/api/books/shelf');
  assert.equal(shelf.status, 200);
  assert.equal(shelf.json.items.length, 1);
  assert.equal(shelf.json.items[0].book.id, targetBook.id, '书架项的 book.id 必须是 books.id 而非 book_shelf.id');
  assert.equal(shelf.json.items[0].book.title, targetBook.title);
});

test('移除已有作答练习的知识点标签后 syncExerciseKcEvidence 正常定向重算且暂停改标签后不能直接 rollback 绕过签认', async () => {
  const { syncExerciseKcEvidence } = await import('../src/domain/mastery.mjs');
  const student = makeClient();
  await student('POST', '/api/student/session', {});
  await student('POST', '/api/student/consent', { share: true, model: false });

  const exRes = await student('GET', '/api/student/exercises?course=english');
  const ex = exRes.json.exercises[0];
  await student('POST', '/api/student/attempts', { exerciseId: ex.id, body: '这是一个用于测试知识点重算的首答尝试' });

  const kpsBefore = db.prepare('SELECT kp_id FROM exercise_kc WHERE exercise_id = ?').all(ex.id).map((r) => r.kp_id);
  assert.ok(kpsBefore.length > 0, '试点课程首题应有知识点标签');

  // 暂停当前已发布题包，移除该题的知识点标签并触发定向重算
  const pack = db.prepare("SELECT * FROM pack_versions WHERE course_id = 'english' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
  const paused = await teacherEn('POST', `/api/teacher/packs/${pack.id}/pause`, { reason: '回归测试' });
  assert.equal(paused.status, 200);

  const untag = await teacherEn('PATCH', `/api/teacher/exercises/${ex.id}/knowledge`, { kpIds: [] });
  assert.equal(untag.status, 200, '移除已有作答的题目标签不应因缺少 learner_id 抛 500');
  assert.ok(untag.json.masterySync.deletedEvents >= 1);

  // 暂停期间改标签已清空 signed_off_by，不能用 rollback 直接恢复发布绕过签认
  const bypass = await teacherEn('POST', `/api/teacher/packs/${pack.id}/rollback`, {});
  assert.equal(bypass.status, 409);
  assert.equal(bypass.json.error.code, 'signoff_required');

  // 恢复标签并重新签认后，才能恢复发布（不影响后续状态）
  const retag = await teacherEn('PATCH', `/api/teacher/exercises/${ex.id}/knowledge`, { kpIds: kpsBefore });
  assert.equal(retag.status, 200);
  const reSign = await teacherEn('POST', `/api/teacher/packs/${pack.id}/signoff`, {});
  assert.equal(reSign.status, 200);
  const restored = await teacherEn('POST', `/api/teacher/packs/${pack.id}/rollback`, {});
  assert.equal(restored.status, 200);
  assert.equal(restored.json.pack.status, 'published');
  assert.ok(typeof syncExerciseKcEvidence === 'function');
});

test('学生导出数据只包含已锁定的复测判分，未锁定评阅记录不提前暴露', async () => {
  const { exportLearnerData } = await import('../src/domain/privacy.mjs');
  const student = makeClient();
  const s = await student('POST', '/api/student/session', {});
  const learner = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(s.json.learner.code);
  const ex = db.prepare("SELECT id, pack_version_id FROM exercises WHERE role = 'retest' LIMIT 1").get();
  const now = new Date().toISOString();
  const a1 = Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, early, created_at)
                                VALUES (?, 'english', ?, ?, 'retest_first', 'unlocked answer', 'rule', 0, ?)`).run(learner.id, ex.pack_version_id, ex.id, now).lastInsertRowid);
  db.prepare(`INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, locked_at, created_at)
              VALUES (?, ?, 'pass', 'draft-only', 'human', NULL, ?)`).run(a1, `B-UNLOCKED-${a1}`, now);

  const beforeLock = exportLearnerData(db, learner.id);
  assert.equal(beforeLock.scores.length, 0, '未锁定的判分不应出现在学生导出里');

  db.prepare('UPDATE scores SET locked_at = ? WHERE attempt_id = ?').run(now, a1);
  const afterLock = exportLearnerData(db, learner.id);
  assert.equal(afterLock.scores.length, 1, '锁定后的判分允许随个人数据导出');
  assert.equal(afterLock.scores[0].verdict, 'pass');
});

test('教师端可按题包读取题目列表与单题签认状态，学生掌握度按知识点返回各自 nextExerciseId', async () => {
  const pack = db.prepare("SELECT * FROM pack_versions WHERE course_id = 'english' ORDER BY version_no DESC LIMIT 1").get();
  const res = await teacherEn('GET', `/api/teacher/packs/${pack.id}/exercises`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json.exercises) && res.json.exercises.length > 0);
  assert.equal(typeof res.json.exercises[0].signed, 'boolean');
  assert.equal(typeof res.json.exercises[0].question, 'string');
  // 跨课程教师应被 403 拒绝
  const forbidden = await teacherPg('GET', `/api/teacher/packs/${pack.id}/exercises`);
  assert.equal(forbidden.status, 403);

  const student = makeClient();
  await student('POST', '/api/student/session', {});
  const mastery = await student('GET', '/api/student/mastery?course=english');
  assert.equal(mastery.status, 200);
  assert.ok(mastery.json.kps.some((kp) => typeof kp.nextExerciseId === 'number' && kp.nextExerciseId > 0), '至少应有知识点返回各自的 nextExerciseId');
});

test('通行码 PIN 保护、自带题目苏格拉底陪练、全局读书笔记检索与复测识别 BYOK', async () => {
  const s1 = makeClient();
  const enterRes = await s1('POST', '/api/student/session', {});
  const code = enterRes.json.learner.code;

  // 1. 设置保护口令后，新设备无口令被 403 pin_required 拒绝，带正确口令放行
  const setPin = await s1('POST', '/api/student/pin', { pin: '2468' });
  assert.equal(setPin.status, 200);
  assert.equal(setPin.json.hasPin, true);

  const otherDevice = makeClient();
  const blocked = await otherDevice('POST', '/api/student/session', { code });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, 'pin_required');

  const allowed = await otherDevice('POST', '/api/student/session', { code, pin: '2468' });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.json.learner.code, code);

  // 2. 自带题目陪练：未同意保存记录 409，同意后缺初步尝试 400，带尝试 200 -> 追问 -> 解决
  const needConsentAsk = await s1('POST', '/api/student/custom-questions', { prompt: '求极限 lim x->0 sin(x)/x', firstTry: '我直接代入 0/0' });
  assert.equal(needConsentAsk.status, 409);
  assert.equal(needConsentAsk.json.error.code, 'consent_required');
  await s1('POST', '/api/student/consent', { share: true });
  const badAsk = await s1('POST', '/api/student/custom-questions', { prompt: '求极限 lim x->0 sin(x)/x', firstTry: '' });
  assert.equal(badAsk.status, 400);
  const created = await s1('POST', '/api/student/custom-questions', { prompt: '求极限 lim x->0 sin(x)/x', firstTry: '我直接代入 0/0 算不出来' });
  assert.equal(created.status, 200);
  assert.ok(created.json.item.turns.length === 1);
  const msg = await s1('POST', `/api/student/custom-questions/${created.json.item.id}/message`, { text: '可以用洛必达法则吗？' });
  assert.equal(msg.status, 200);
  assert.equal(msg.json.turns.length, 2);
  const resolved = await s1('POST', `/api/student/custom-questions/${created.json.item.id}/resolve`, { correction: '用重要极限或洛必达得 1' });
  assert.equal(resolved.status, 200);

  // 3. 全局读书笔记检索
  const books = await s1('GET', '/api/books');
  const bookId = books.json.books[0].id;
  await s1('POST', `/api/books/${bookId}/notes`, { chapter: '第2章', body: '独一无二的检索关键词XYZ' });
  const allNotes = await s1('GET', '/api/books/notes?q=XYZ');
  assert.equal(allNotes.status, 200);
  assert.equal(allNotes.json.total, 1);
  assert.equal(allNotes.json.notes[0].bookId, bookId);

  // 4. 学生自配 BYOK 后，复测接口识别 grading.byok === true（即使服务端 .env 未配全局模型）
  await s1('PUT', '/api/student/ai-config', { provider: 'ollama', model: 'qwen2.5:7b', enabled: true });
  const learnerRow = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(code);
  const past = new Date(Date.now() - 50 * 3600 * 1000).toISOString();
  db.prepare(`INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, retest_due_at, updated_at)
              VALUES (?, 'english', 2, ?, ?, ?)`).run(learnerRow.id, past, past, past);
  const retest = await s1('GET', '/api/student/retest?course=english');
  assert.equal(retest.status, 200);
  assert.equal(retest.json.available, true);
  assert.equal(retest.json.grading.modelConfigured, true);
  assert.equal(retest.json.grading.byok, true);
});

test('v5 回归：登录防爆破抗尾部空格、PIN 修改需旧口令、错因标签入周报、限时自测不泄答案与滚动复测回显', async () => {
  // 1. 后台登录防爆破不可被尾部空格绕过
  const brute = makeClient();
  const uname = 'brute_space_user';
  let got429 = false;
  for (let i = 0; i < 12; i += 1) {
    const res = await brute('POST', '/api/auth/login', { username: `${uname}${' '.repeat(i)}`, password: 'wrong' });
    if (res.status === 429) { got429 = true; break; }
  }
  assert.equal(got429, true, '带不同尾部空格的同一账号连续试错必须触发 429');

  // 2. 修改或关闭已有 PIN 必须提供正确 currentPin
  const s = makeClient();
  await s('POST', '/api/student/session', {});
  await s('POST', '/api/student/consent', { share: true, model: false });
  assert.equal((await s('POST', '/api/student/pin', { pin: '1357' })).status, 200);
  const noOld = await s('POST', '/api/student/pin', { pin: '' });
  assert.equal(noOld.status, 403);
  assert.equal(noOld.json.error.code, 'current_pin_required');
  const withOld = await s('POST', '/api/student/pin', { pin: '', currentPin: '1357' });
  assert.equal(withOld.status, 200);
  assert.equal(withOld.json.hasPin, false);

  // 3. 限时自测（Exam Mode）不泄露答案且错题记入复习、返回 attemptId；订正带 errorTag 进周报
  const examGet = await s('POST', '/api/student/exam/start', { course: 'physics', count: 3 });
  assert.equal(examGet.status, 200);
  assert.ok(examGet.json.items.length >= 1);
  assert.ok(!JSON.stringify(examGet.json).includes('"answer"'), '限时自测出卷绝不能泄露 answer');

  const firstItem = examGet.json.items[0];
  const examPost = await s('POST', '/api/student/exam', {
    examId: examGet.json.examId,
    answers: [{ exerciseId: firstItem.id, body: firstItem.kind === 'choice' ? firstItem.options[0].id : '999999' }],
  });
  assert.equal(examPost.status, 200);
  assert.equal(examPost.json.total, examGet.json.items.length);
  assert.equal(examPost.json.unanswered, examGet.json.items.length - 1);
  assert.equal(examPost.json.results[0].reference, undefined, '限时自测交卷不直接下发参考答案');
  const attId = examPost.json.results[0].attemptId;
  assert.ok(attId > 0);

  const corr = await s('POST', `/api/student/attempts/${attId}/correction`, {
    body: firstItem.kind === 'choice' ? firstItem.options[0].id : '10',
    errorTag: 'boundary_missed',
  });
  assert.equal(corr.status, 200);
  assert.equal(corr.json.correction.errorTag, 'boundary_missed');

  const report = await s('GET', '/api/student/ai-teacher/weekly-report');
  assert.equal(report.status, 200);
  assert.ok(report.json.errorBreakdown.some((e) => e.tag === 'boundary_missed' && e.count >= 1));

  // 4. 自学者复测回显 existingItems（含已锁定 verdict）并在满 48h 后解锁下一轮滚动复测
  const sRoll = makeClient();
  const ent = await sRoll('POST', '/api/student/session', {});
  await sRoll('POST', '/api/student/consent', { share: true, model: false });
  const lid = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(ent.json.learner.code).id;
  const past50 = new Date(Date.now() - 50 * 3600 * 1000).toISOString();
  db.prepare(`INSERT INTO course_milestones (learner_id, course_id, completed_count, completed_at, retest_due_at, updated_at)
              VALUES (?, 'programming', 2, ?, ?, ?)`).run(lid, past50, past50, past50);
  const r1 = await sRoll('GET', '/api/student/retest?course=programming');
  assert.equal(r1.status, 200);
  assert.equal(r1.json.open, true);
  const sub1 = await sRoll('POST', '/api/student/retest', {
    course: 'programming',
    body: 'late_days <= 3',
    explanation: '不超过3包含3本身',
  });
  assert.equal(sub1.status, 200);
  assert.equal(sub1.json.repeated, false);

  // 刚交完处于冷却期：open=false 但 existingItems 包含已提交记录
  const r2 = await sRoll('GET', '/api/student/retest?course=programming');
  assert.equal(r2.json.open, false);
  assert.equal(r2.json.existingItems.length, 1);
  assert.ok(['pass', 'fail', 'pending'].includes(r2.json.existingItems[0].verdict));

  // 将该次复测时间回拨 50 小时，并确保该活跃题包存在第 2 道未考复测题，模拟进入下一轮滚动 48h 复测
  const pgPack = db.prepare("SELECT id FROM pack_versions WHERE course_id = 'programming' AND status = 'published' ORDER BY version_no DESC LIMIT 1").get();
  const baseRt = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' LIMIT 1").get(pgPack.id);
  db.prepare(`INSERT OR IGNORE INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
              VALUES (?, 'PG-ROLL-2', 'retest', ?, '滚动复测第2题', ?, ?, ?, ?, '{}', '{}', '', ?, '', 999)`)
    .run(pgPack.id, baseRt.kind, baseRt.material, baseRt.question, baseRt.requirement, baseRt.rubric_json, baseRt.checker_json);
  db.prepare("UPDATE attempts SET created_at = ? WHERE learner_id = ? AND course_id = 'programming' AND stage = 'retest_first'")
    .run(past50, lid);
  const r3 = await sRoll('GET', '/api/student/retest?course=programming');
  assert.equal(r3.json.open, true, '满 48h 且仍有未考复测题时应解锁下一轮滚动复测');
  assert.equal(r3.json.rolling, true);
  assert.ok(r3.json.exercises.every((ex) => ex.id !== r2.json.existingItems[0].exerciseId));
  const missedRound = new Date(Date.now() - 121 * 3600 * 1000).toISOString();
  db.prepare("UPDATE attempts SET created_at = ? WHERE learner_id = ? AND course_id = 'programming' AND stage = 'retest_first'")
    .run(missedRound, lid);
  const missed = await sRoll('GET', '/api/student/retest?course=programming');
  assert.equal(missed.json.open, false);
  assert.equal(missed.json.missedRounds, 1);
  assert.ok(Date.parse(missed.json.dueAt) > Date.now());
  const blockedRolling = await sRoll('POST', '/api/student/retest', {
    course: 'programming', body: 'late_days <= 3', explanation: '不超过3包含3本身',
  });
  assert.equal(blockedRolling.json.error.code, 'rolling_retest_not_open');
  const nextRound = new Date(Date.now() - 170 * 3600 * 1000).toISOString();
  db.prepare("UPDATE attempts SET created_at = ? WHERE learner_id = ? AND course_id = 'programming' AND stage = 'retest_first'")
    .run(nextRound, lid);
  const reopened = await sRoll('GET', '/api/student/retest?course=programming');
  assert.equal(reopened.json.open, true);
  assert.equal(reopened.json.missedRounds, 1);
  const submitted = await sRoll('POST', '/api/student/retest', {
    course: 'programming',
    answers: reopened.json.exercises.map((item) => ({ exerciseId: item.id, body: 'late_days <= 3', explanation: '不超过3包含3本身' })),
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.json.repeated, false);
  assert.equal(submitted.json.early, false);
  assert.equal(submitted.json.late, false);
});

test('限时自测：明确同意、整卷计分、错题复习和到期草稿锁定', async () => {
  const student = makeClient();
  const entry = await student('POST', '/api/student/session', {});
  const start = { course: 'physics', count: 2 };
  assert.equal((await student('POST', '/api/student/exam/start', start)).json.error.code, 'consent_required');
  assert.equal((await student('GET', '/api/student/consent-state')).json.share, false);
  await student('POST', '/api/student/consent', { share: true });

  const exercise = db.prepare("SELECT * FROM exercises WHERE code = 'PH-T1'").get();
  const extra = db.prepare(`
    INSERT INTO exercises (pack_version_id, code, role, kind, title, question, checker_json, sort_order)
    VALUES (?, 'PH-EXAM-FIXTURE', 'training', 'numeric', '自测补充题', '1+1 等于多少？', ?, 999)
  `).run(exercise.pack_version_id, JSON.stringify({ kind: 'numeric', expected: 2 }));
  try {
    const opened = await student('POST', '/api/student/exam/start', start);
    assert.equal(opened.status, 200);
    assert.equal(opened.json.items.length, 2);
    const firstExamId = opened.json.examId;
    const handIn = { examId: firstExamId, answers: [{ exerciseId: exercise.id, body: 'a' }] };
    const graded = await student('POST', '/api/student/exam', handIn);
    assert.equal(graded.status, 200);
    assert.equal(graded.json.correct, 1);
    assert.equal(graded.json.total, 2);
    assert.equal(graded.json.unanswered, 1);
    assert.equal(graded.json.accuracyPct, 50);
    assert.deepEqual((await student('POST', '/api/student/exam', handIn)).json, graded.json);

    const next = await student('POST', '/api/student/exam/start', { ...start, restart: true });
    const nextId = next.json.examId;
    assert.notEqual(nextId, firstExamId);
    const saved = await student('PATCH', '/api/student/exam', { examId: nextId, answers: [{ exerciseId: exercise.id, body: 'b' }] });
    assert.equal(saved.status, 200);
    const resumed = await student('POST', '/api/student/exam/start', start);
    assert.equal(resumed.json.examId, nextId);
    assert.equal(resumed.json.drafts[exercise.id], 'b');
    const expired = Date.now() - 1000;
    db.prepare('UPDATE exam_sessions SET started_at_ms = ?, deadline_at_ms = ? WHERE id = ?').run(expired - 900_000, expired, nextId);
    const tooLate = await student('PATCH', '/api/student/exam', { ...handIn, examId: nextId });
    assert.equal(tooLate.json.error.code, 'exam_closed');
    const final = await student('POST', '/api/student/exam', { ...handIn, examId: nextId });
    assert.equal(final.status, 200);
    assert.equal(final.json.timedOut, true);
    assert.equal(final.json.elapsedSec, 900);
    assert.equal(final.json.correct, 0);
    assert.equal(final.json.reviewQueued, 1);
    const original = db.prepare('SELECT body FROM attempts WHERE id = ?').get(graded.json.results[0].attemptId);
    assert.equal(original.body, 'a');
    const learner = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(entry.json.learner.code);
    assert.ok(db.prepare('SELECT 1 FROM review_items WHERE learner_id = ? AND source_exercise_id = ?').get(learner.id, exercise.id));
  } finally {
    db.prepare('DELETE FROM exam_sessions WHERE learner_id = (SELECT id FROM learners WHERE anon_code = ?)').run(entry.json.learner.code);
    db.prepare('DELETE FROM exercises WHERE id = ?').run(extra.lastInsertRowid);
  }
});

test('v9 回归：progress 返回首答 verdict 与 14 天活跃热力，generate-variant 校验 consent_model', async () => {
  const s = makeClient();
  const entry = await s('POST', '/api/student/session', {});
  assert.equal(entry.status, 200);
  await s('POST', '/api/student/consent', { share: true, model: false });

  // 未同意外部模型时，generate-variant 必须被 409 model_consent_required 拦截
  const kp = db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'programming' LIMIT 1").get();
  const blockedVar = await s('POST', '/api/student/ai-teacher/generate-variant', { course: 'programming', kpId: kp.id });
  assert.equal(blockedVar.status, 409);
  assert.equal(blockedVar.json.error.code, 'model_consent_required');

  // 提交一道训练题后，progress 返回 first.verdict、14 天 activity 与 streakDays >= 1
  const exList = await s('GET', '/api/student/exercises?course=programming');
  const firstEx = exList.json.exercises[0];
  const answerBody = firstEx.kind === 'choice' ? 'A' : 'score >= 60';
  const sub = await s('POST', '/api/student/attempts', { exerciseId: firstEx.id, body: answerBody });
  assert.equal(sub.status, 200);

  const prog = await s('GET', '/api/student/progress');
  assert.equal(prog.status, 200);
  assert.equal(prog.json.activity.length, 14);
  assert.ok(prog.json.streakDays >= 1);
  const progCourse = prog.json.courses.find((c) => c.code === 'programming');
  const progItem = progCourse.items.find((i) => i.exerciseId === firstEx.id);
  assert.ok(progItem.first.verdict, 'progress 应包含首答 verdict 以区分首答通过与待订正');
});

test('v11 回归：BYOK 跨供应商禁串用密钥、图书馆与收藏校验同意、删除数据脱敏 ai_usage、首答幂等完整返回与费曼反讲', async () => {
  const s = makeClient();
  const entry = await s('POST', '/api/student/session', {});
  assert.equal(entry.status, 200);
  const learnerRow = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(entry.json.learner.code);

  // 1. 未同意保存记录时，书架、笔记、借阅与自查收藏均返回 409 consent_required
  const books = await s('GET', '/api/books');
  const bookId = books.json.books[0].id;
  assert.equal((await s('PUT', `/api/books/${bookId}/shelf`, { status: 'want' })).status, 409);
  assert.equal((await s('POST', `/api/books/${bookId}/notes`, { body: '测试笔记' })).status, 409);
  assert.equal((await s('POST', `/api/books/${bookId}/borrow`, {})).status, 409);
  assert.equal((await s('POST', '/api/student/favorites', { text: '测试自查问题', courseId: 'english' })).status, 409);

  // 2. BYOK 切换供应商不得跨平台串用旧 Key
  const saveDs = await s('PUT', '/api/student/ai-config', { provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-deepseek-secret-1234', enabled: true });
  assert.equal(saveDs.status, 200);
  const switchNoKey = await s('PUT', '/api/student/ai-config', { provider: 'moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-latest', apiKey: '', enabled: true });
  assert.equal(switchNoKey.status, 400, '切换需要密钥的新平台且留空 Key 应拦截，不得沿用旧平台密钥');
  const switchLocal = await s('PUT', '/api/student/ai-config', { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', apiKey: '', enabled: true });
  assert.equal(switchLocal.status, 200);
  assert.equal(switchLocal.json.config.hasKey, false, '切换到免密本地平台时必须清空旧云端密文');

  // 3. 同意后首答重复提交命中幂等分支仍返回 assessment + 费曼反讲正常工作
  await s('POST', '/api/student/consent', { share: true, model: false });
  const exList = await s('GET', '/api/student/exercises?course=programming');
  const firstEx = exList.json.exercises[0];
  const ans = firstEx.kind === 'choice' ? 'A' : 'score >= 60';
  const a1 = await s('POST', '/api/student/attempts', { exerciseId: firstEx.id, body: ans });
  assert.equal(a1.status, 200);
  const a2 = await s('POST', '/api/student/attempts', { exerciseId: firstEx.id, body: ans });
  assert.equal(a2.status, 200);
  assert.equal(a2.json.alreadySubmitted, true);
  assert.ok(a2.json.assessment?.verdict, '幂等分支必须补齐 assessment.verdict');

  const feyn = await s('POST', `/api/student/attempts/${a1.json.attempt.id}/feynman`, {});
  assert.equal(feyn.status, 200);
  assert.ok(feyn.json.turn?.observation?.includes('费曼反讲'));

  // 4. 删除个人数据后 ai_usage 对应 learner_id 必须置 NULL
  db.prepare("INSERT INTO ai_usage (at, purpose, model, learner_id, prompt_tokens, completion_tokens, latency_ms, cost_estimate) VALUES (?, 'test', 'm', ?, 10, 10, 50, 0)")
    .run(new Date().toISOString(), learnerRow.id);
  const delRes = await s('DELETE', '/api/student/data', { confirm: 'DELETE' });
  assert.equal(delRes.status, 200);
  const leftLink = db.prepare('SELECT COUNT(*) AS n FROM ai_usage WHERE learner_id = ?').get(learnerRow.id).n;
  assert.equal(leftLink, 0, '删除个人数据后 ai_usage 不得残留原 learner_id 关联');
});

test('v12 综合回归：复习防死锁/自动解阻、自信度高错优先、自带题入复习、分步列式防泄密、教师增题/采纳与 PWA 清单', async () => {
  const { startReview, studentReviewQueue } = await import('../src/domain/review.mjs');

  // 1. manifest.webmanifest 静态服务返回正确 MIME
  const manifestRes = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifestRes.status, 200);
  assert.ok((manifestRes.headers.get('content-type') || '').includes('manifest+json'));

  // 2. 学生会话 + BYOK 配置返回 consentModel（Bug #5）
  const s = makeClient();
  const sess = await s('POST', '/api/student/session', {});
  assert.equal(sess.status, 200);
  const learnerId = db.prepare('SELECT id FROM learners WHERE anon_code = ?').get(sess.json.learner.code).id;
  await s('POST', '/api/student/consent', { share: true, model: false });

  const aiSave = await s('PUT', '/api/student/ai-config', {
    provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', apiKey: '', enabled: true,
  });
  assert.equal(aiSave.status, 200);
  assert.equal(aiSave.json.consentModel, true, 'PUT ai-config 应同步返回最新 consentModel');
  const aiDel = await s('DELETE', '/api/student/ai-config');
  assert.equal(aiDel.status, 200);
  assert.equal(typeof aiDel.json.consentModel, 'boolean', 'DELETE ai-config 应返回 consentModel');

  // 3. 自信度校准 + 高自信错题立即入复习队列（Rec #1）与分步列式核对（Rec #3）
  const exList = await s('GET', '/api/student/exercises?course=programming');
  const ex1 = exList.json.exercises[0];
  const stepOk = await s('POST', `/api/student/exercise/${ex1.id}/step-check`, { stepText: '先判断边界条件并写出比较式' });
  assert.equal(stepOk.status, 200);
  assert.ok(stepOk.json.message || stepOk.json.status);

  const retestEx = db.prepare(`
    SELECT e.id FROM exercises e
    JOIN pack_versions pv ON pv.id = e.pack_version_id AND pv.status = 'published'
    WHERE e.role = 'retest' LIMIT 1
  `).get();
  const stepBlocked = await s('POST', `/api/student/exercise/${retestEx.id}/step-check`, { stepText: '尝试列式' });
  assert.equal(stepBlocked.status, 403, '48h 复测题严禁调用分步列式核对');

  const wrongBody = ex1.kind === 'choice' ? 'Z' : 'x > 999999';
  const submitRes = await s('POST', '/api/student/attempts', {
    exerciseId: ex1.id, body: ex1.kind === 'choice' ? (ex1.options?.[ex1.options.length - 1]?.id || 'A') : wrongBody, confidence: 'sure',
  });
  assert.equal(submitRes.status, 200);
  const attRow = db.prepare('SELECT confidence FROM attempts WHERE id = ?').get(submitRes.json.attempt.id);
  assert.equal(attRow.confidence, 'sure');

  // 4. Bug #1：startReview 清理失效的 chosen_exercise_id + in_progress 即使 due_at 在未来也留在 due
  const revRow = db.prepare('SELECT * FROM review_items WHERE learner_id = ? LIMIT 1').get(learnerId);
  if (revRow) {
    const futureIso = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
    db.prepare("UPDATE review_items SET state = 'in_progress', chosen_exercise_id = ?, due_at = ? WHERE id = ?")
      .run(ex1.id, futureIso, revRow.id);
    const q1 = studentReviewQueue(db, learnerId);
    assert.ok(q1.due.some((item) => item.id === revRow.id), 'in_progress 复习项即使 due_at 在未来也应留在 due 列表');
    const started = startReview(db, { learnerId, itemId: revRow.id });
    assert.notEqual(started.exercise?.id, ex1.id, '已作答过的失效 chosen_exercise_id 必须被清除并重新选题');
  }

  // 5. Bug #2：blocked 复习项在有未做新题时自动解阻
  const kpAny = db.prepare(`
    SELECT kp.id, kp.course_id FROM knowledge_points kp
    JOIN exercise_kc ek ON ek.kp_id = kp.id
    JOIN exercises e ON e.id = ek.exercise_id
    JOIN pack_versions pv ON pv.id = e.pack_version_id AND pv.status = 'published'
    WHERE e.role = 'training' AND kp.course_id = 'english'
    LIMIT 1
  `).get();
  if (kpAny) {
    const nowIso = new Date().toISOString();
    db.prepare(`INSERT OR REPLACE INTO review_items (learner_id, kp_id, due_at, stability, difficulty, reps, lapses, state, created_at, updated_at)
      VALUES (?, ?, ?, 1, 0.3, 0, 1, 'blocked', ?, ?)`).run(learnerId, kpAny.id, nowIso, nowIso, nowIso);
    const qAfter = studentReviewQueue(db, learnerId);
    const unblocked = db.prepare('SELECT state FROM review_items WHERE learner_id = ? AND kp_id = ?').get(learnerId, kpAny.id);
    assert.equal(unblocked.state, 'due', '当知识点存在未做新题时，blocked 复习项应自动解阻');
    assert.ok(qAfter.due.some((item) => item.kpId === kpAny.id));
  }

  // 6. Rec #2：自带题归档关联 KP 并加入间隔复习队列
  const cq = await s('POST', '/api/student/custom-questions', {
    courseId: 'english', prompt: '这是一道测试自带题目，考查核心范围词辨析。', firstTry: '我觉得选 A',
  });
  assert.equal(cq.status, 200);
  const resolved = await s('POST', `/api/student/custom-questions/${cq.json.item.id}/resolve`, {
    correction: '已彻底想通范围词与限定条件', kpId: kpAny?.id || null, addToReview: true,
  });
  assert.equal(resolved.status, 200);
  if (kpAny) assert.equal(resolved.json.reviewQueued, true);

  // 7. Bug #6 + Rec #4 + Rec #6：教师编辑 KP 保留 weight、草稿新增题、AI 变式列表与采纳
  const createdDraft = await teacherPg('POST', '/api/teacher/packs/programming/new-version', { label: 'v12-draft' });
  assert.equal(createdDraft.status, 200);
  const draftPack = createdDraft.json.pack;
  const createdEx = await teacherPg('POST', `/api/teacher/packs/${draftPack.id}/exercises`, {
    code: `PG-V12-${Date.now() % 10000}`,
    title: 'v12 新增草稿单选题',
    kind: 'choice',
    role: 'training',
    material: '数组下标从 0 开始。',
    question: '长度为 5 的数组最后一个下标是？',
    options: [{ id: 'A', text: '4' }, { id: 'B', text: '5' }],
    referenceAnswer: 'A',
    referenceExplanation: '长度 5 的合法下标为 0..4。',
  });
  assert.equal(createdEx.status, 200);
  const newExId = createdEx.json.exercise.id;
  const pgKp = db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'programming' LIMIT 1").get();
  if (pgKp) {
    db.prepare("INSERT OR REPLACE INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 0.5, 'k')")
      .run(newExId, pgKp.id);
    const patchKp = await teacherPg('PATCH', `/api/teacher/exercises/${newExId}/knowledge`, { kpIds: [pgKp.id] });
    assert.equal(patchKp.status, 200);
    const kept = db.prepare('SELECT weight, rubric_key FROM exercise_kc WHERE exercise_id = ? AND kp_id = ?').get(newExId, pgKp.id);
    assert.equal(kept.weight, 0.5, 'PATCH knowledge 必须保留已有权重');
    assert.equal(kept.rubric_key, 'k', 'PATCH knowledge 必须保留已有 rubric_key');
  }

  const aiVars = await teacherPg('GET', '/api/teacher/ai-variants?course=programming');
  assert.equal(aiVars.status, 200);
  assert.ok(Array.isArray(aiVars.json.items));
});

test('v13 综合回归：CSRF/Content-Type 防护、通道自检 ok、备份下载、草稿题删除与学习包安全导入', async () => {
  // 1. Bug #5：跨站 Sec-Fetch-Site / 错配 Origin 返回 403，非 JSON Content-Type 返回 415
  const csrfSfs = await fetch(`${base}/api/student/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
    body: '{}',
  });
  assert.equal(csrfSfs.status, 403);

  const csrfOrigin = await fetch(`${base}/api/student/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' },
    body: '{}',
  });
  assert.equal(csrfOrigin.status, 403);

  const badCt = await fetch(`${base}/api/student/session`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: '{"code":"X"}',
  });
  assert.equal(badCt.status, 415);

  // 2. Bug #3：通知通道自检返回顶层 ok: true
  const notifyTest = await admin('POST', '/api/teacher/notifications/test', {});
  assert.equal(notifyTest.status, 200);
  assert.equal(notifyTest.json.ok, true);

  // 3. Bug #2 + Rec #8：完整导出记录 reason 到审计；管理员备份与安全下载 .db
  const expFull = await admin('GET', '/api/admin/export?full=1&reason=v13-audit-check');
  assert.equal(expFull.status, 200);
  const auditRes = await admin('GET', '/api/admin/audit?limit=10');
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.json.audits.some((a) => a.action === 'admin_export_full' && a.detail?.reason === 'v13-audit-check'));

  const { config } = await import('../src/config.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const prevBackupDir = config.backupDir;
  const bDir = mkdtempSync(join(tmpdir(), 'lc-v13-dl-'));
  config.backupDir = bDir;
  try {
    const bk = await admin('POST', '/api/admin/backup', {});
    assert.equal(bk.status, 200);
    assert.equal(bk.json.backup.ok, true);
    const dl = await admin('GET', `/api/admin/backups/${encodeURIComponent(bk.json.backup.name)}/download`);
    assert.equal(dl.status, 200);
    const badDl = await admin('GET', '/api/admin/backups/..%2Fsecret.db/download');
    assert.equal(badDl.status, 400);
  } finally {
    config.backupDir = prevBackupDir;
    rmSync(bDir, { recursive: true, force: true });
  }

  // 4. Rec #7：教师可删除草稿题，但禁止删除已发布题
  const pubEx = db.prepare("SELECT e.id FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id WHERE p.course_id = 'programming' AND p.status = 'published' LIMIT 1").get();
  const delPub = await teacherPg('DELETE', `/api/teacher/exercises/${pubEx.id}`);
  assert.equal(delPub.status, 409);

  const newDraft = await teacherPg('POST', '/api/teacher/packs/programming/new-version', { label: 'v13-del-test' });
  const created = await teacherPg('POST', `/api/teacher/packs/${newDraft.json.pack.id}/exercises`, {
    code: `PG-DEL-${Date.now() % 10000}`, title: '待删草稿题', kind: 'open', role: 'training', question: '测试删除？',
  });
  const delDraft = await teacherPg('DELETE', `/api/teacher/exercises/${created.json.exercise.id}`);
  assert.equal(delDraft.status, 200);
  assert.equal(delDraft.json.ok, true);

  // 5. Rec #6：个人学习包导入恢复收藏/自带题，但绝不导入伪造复测成绩
  const s = makeClient();
  await s('POST', '/api/student/session', {});
  await s('POST', '/api/student/consent', { share: true });
  const imp = await s('POST', '/api/student/data/import', {
    pack: {
      favorites: [{ courseId: 'english', text: '导入的自查问题：有没有以偏概全？' }],
      customQuestions: [{ courseId: 'physics', prompt: '导入自带题：求简谐振子最大速度', firstTry: 'v = wA' }],
      scores: [{ attemptId: 999999, verdict: 'pass' }],
    },
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.json.imported.favorites, 1);
  assert.equal(imp.json.imported.customQuestions, 1);
  const favs = await s('GET', '/api/student/favorites');
  assert.ok(favs.json.favorites.some((f) => f.text.includes('以偏概全')));
});

test('v14 综合回归：随题考前备忘贴、导出导入迁移与教师题包版本 Diff 对比', async () => {
  // 1. 随题备忘贴保存、读取与学习包导入导出
  const s = makeClient();
  await s('POST', '/api/student/session', {});
  await s('POST', '/api/student/consent', { share: true });
  const exList = await s('GET', '/api/student/exercises?course=english');
  const ex = exList.json.exercises[0];
  const att = await s('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Twelve of the 20 students wanted longer hours.' });
  assert.equal(att.status, 200);

  const savedNote = await s('PUT', `/api/student/exercise/${ex.id}/note`, { note: '考前提醒：注意限定词 all 与 some' });
  assert.equal(savedNote.status, 200);
  assert.equal(savedNote.json.note, '考前提醒：注意限定词 all 与 some');

  const detail = await s('GET', `/api/student/attempts/${att.json.attempt.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.personalNote, '考前提醒：注意限定词 all 与 some');

  const prog = await s('GET', '/api/student/progress');
  const progItem = prog.json.courses.find((c) => c.code === 'english')?.items.find((i) => i.exerciseId === ex.id);
  assert.equal(progItem?.personalNote, '考前提醒：注意限定词 all 与 some');

  // 2. 教师题包草稿 vs 线上版本 Diff 对比
  const draftRes = await teacherPg('POST', '/api/teacher/packs/programming/new-version', { label: 'v14-diff-test' });
  assert.equal(draftRes.status, 200);
  const draftId = draftRes.json.pack.id;
  await teacherPg('POST', `/api/teacher/packs/${draftId}/exercises`, {
    code: `PG-DIFF-${Date.now() % 10000}`, title: 'Diff 新增题', kind: 'open', role: 'training', question: '测试新增？',
  });
  const diff = await teacherPg('GET', `/api/teacher/packs/${draftId}/diff`);
  assert.equal(diff.status, 200);
  assert.ok(diff.json.added.some((x) => x.title === 'Diff 新增题'));
  assert.ok(diff.json.baseVersionNo >= 1);
});

test('v15 综合回归：畸形双斜杠 URL、/healthz HEAD/查询串、备忘贴全链路、自测草稿合并、草稿失效签认、自带题删除与教师试判/导入导出', async () => {
  // 1. Bug 4：双斜杠畸形路径返回 400 而非 500；/healthz 支持 HEAD 与查询参数
  const badUrl = await fetch(`${base}//%00`);
  assert.equal(badUrl.status, 400);
  const hzQuery = await fetch(`${base}/healthz?ts=123`);
  assert.equal(hzQuery.status, 200);
  const hzHead = await fetch(`${base}/healthz?ts=123`, { method: 'HEAD' });
  assert.equal(hzHead.status, 200);
  assert.equal(await hzHead.text(), '');

  // 2. Bug 1：writeCredentialsFile 写入本地演示口令文件
  const { writeCredentialsFile } = await import('../src/seed/run.mjs');
  const tmpCred = join(tmpdir(), `lc-cred-${Date.now()}.txt`);
  try {
    const res = writeCredentialsFile([
      { displayName: '管理员', username: 'admin', password: 'secret-demo-password', origin: 'generated' },
      { displayName: '环境账号', username: 'envuser', password: 'hidden', origin: 'env' },
    ], tmpCred);
    assert.equal(res.written, true);
    const txt = readFileSync(tmpCred, 'utf8');
    assert.ok(txt.includes('secret-demo-password'));
    assert.ok(!txt.includes('hidden'));
  } finally {
    rmSync(tmpCred, { force: true });
  }

  // 3. Bug 5：未作答题先存随题备忘贴，GET /exercise/:id、GET /progress 与 POST /attempts 均透出
  const s = makeClient();
  await s('POST', '/api/student/session', {});
  await s('POST', '/api/student/consent', { share: true });
  const exList = await s('GET', '/api/student/exercises?course=english');
  const ex = exList.json.exercises[0];
  const putNote = await s('PUT', `/api/student/exercise/${ex.id}/note`, { note: '先记一条考前避坑提醒' });
  assert.equal(putNote.status, 200);
  const exDetail = await s('GET', `/api/student/exercise/${ex.id}`);
  assert.equal(exDetail.json.personalNote, '先记一条考前避坑提醒');
  const progBefore = await s('GET', '/api/student/progress');
  const noteOnlyItem = progBefore.json.courses.find((c) => c.code === 'english')?.items.find((i) => i.exerciseId === ex.id);
  assert.equal(noteOnlyItem?.personalNote, '先记一条考前避坑提醒');
  const firstAtt = await s('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Twelve of the 20 students wanted longer hours.' });
  assert.equal(firstAtt.status, 200);
  assert.equal(firstAtt.json.personalNote, '先记一条考前避坑提醒');

  // 4. Bug 8：限时自测交卷合并已有 drafts_json，不抹掉前序自动保存的答案
  const examStart = await s('POST', '/api/student/exam/start', { course: 'programming', count: 2, restart: true });
  assert.equal(examStart.status, 200);
  const [q1, q2] = examStart.json.items;
  const ans1 = q1.kind === 'choice' ? q1.options[0].id : (q1.kind === 'numeric' ? '1' : 'score >= 60');
  const ans2 = q2.kind === 'choice' ? q2.options[0].id : (q2.kind === 'numeric' ? '1' : 'score >= 60');
  const patch1 = await s('PATCH', '/api/student/exam', { examId: examStart.json.examId, answers: [{ exerciseId: q1.id, body: ans1 }] });
  assert.equal(patch1.status, 200);
  const submitMerged = await s('POST', '/api/student/exam', { examId: examStart.json.examId, answers: [{ exerciseId: q2.id, body: ans2 }] });
  assert.equal(submitMerged.status, 200);
  assert.equal(submitMerged.json.answered, 2, '交卷传入增量答案时应合并已存草稿，两题均应计为已作答');

  // 5. 建议 4：自带题可删除
  const cq = await s('POST', '/api/student/custom-questions', { prompt: '测试可删除的自带题目内容', firstTry: '先写一个思路', courseId: 'physics' });
  assert.equal(cq.status, 200);
  const delCq = await s('DELETE', `/api/student/custom-questions/${cq.json.item.id}`);
  assert.equal(delCq.status, 200);
  assert.equal(delCq.json.ok, true);

  // 6. Bug 7 + 建议 6 + 建议 7：草稿增删改重置签认与质量门、教师实时试判沙盒、题包 JSON 导出与草稿导入
  const draft = await teacherPg('POST', '/api/teacher/packs/programming/new-version', { label: 'v15-meta-test' });
  const packId = draft.json.pack.id;
  await teacherPg('POST', `/api/teacher/packs/${packId}/signoff`, {});
  await teacherPg('POST', `/api/teacher/packs/${packId}/validate`, {});
  const beforeEdit = db.prepare('SELECT signed_off_by, validation_json FROM pack_versions WHERE id = ?').get(packId);
  assert.ok(beforeEdit.signed_off_by);
  assert.notEqual(beforeEdit.validation_json, '{}');

  const added = await teacherPg('POST', `/api/teacher/packs/${packId}/exercises`, {
    code: `PG-V15-${Date.now() % 10000}`, title: 'v15 试判测试题', kind: 'program', role: 'training',
    question: '判断是否及格', checker: { kind: 'program', fields: ['score'], expected: 'score >= 60' },
  });
  assert.equal(added.status, 200);
  const afterAdd = db.prepare('SELECT signed_off_by, validation_json FROM pack_versions WHERE id = ?').get(packId);
  assert.equal(afterAdd.signed_off_by, null, '草稿新增题目后应自动失效整包签认');
  assert.equal(afterAdd.validation_json, '{}', '草稿新增题目后应自动清空旧质量门快照');

  // 教师实时试判沙盒
  const tryOk = await teacherPg('POST', `/api/teacher/exercises/${added.json.exercise.id}/try`, { body: 'score >= 60' });
  assert.equal(tryOk.status, 200);
  assert.equal(tryOk.json.verdict, 'accept');
  const tryBad = await teacherPg('POST', `/api/teacher/exercises/${added.json.exercise.id}/try`, { body: 'score > 60' });
  assert.equal(tryBad.status, 200);
  assert.equal(tryBad.json.verdict, 'deny');

  // 题包 JSON 导出与导入草稿
  const exp = await teacherPg('GET', `/api/teacher/packs/${packId}/export`);
  assert.equal(exp.status, 200);
  assert.ok(Array.isArray(exp.json.exercises) && exp.json.exercises.length > 0);
  const imp = await teacherPg('POST', `/api/teacher/packs/${packId}/import-exercises`, {
    exercises: [{ code: `PG-IMP-${Date.now() % 10000}`, title: 'JSON 导入题', kind: 'choice', role: 'training', question: '选 A？', checker: { kind: 'choice', options: [{ id: 'A', text: '是' }, { id: 'B', text: '否' }], answer: 'A' } }],
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.json.added, 1);
});
