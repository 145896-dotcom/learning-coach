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
import { exportLearnerData, importLearnerStudyPack } from '../src/domain/privacy.mjs';
import { unblockReviewItemsForKp, studentReviewQueue } from '../src/domain/review.mjs';
import { assess } from '../src/domain/checker.mjs';

function makeTestApp() {
  const db = openDatabase({ file: ':memory:' });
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

test('Bug 2 & 建议 8：跨设备学习包导出→全新库导入无损往返（自带题 kpId、备忘贴防跨课串台、非法课程收藏过滤）', () => {
  const db1 = openDatabase({ file: ':memory:' });
  const db2 = openDatabase({ file: ':memory:' });
  seedDatabase(db1, { force: true });
  seedKnowledge(db1);
  seedDatabase(db2, { force: true });
  seedKnowledge(db2);
  try {
    const ts = nowIso();
    const l1 = Number(db1.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-EXP-1', 1, 0, ?, ?)").run(ts, ts).lastInsertRowid);
    const kp = db1.prepare("SELECT id, code FROM knowledge_points WHERE course_id = 'calculus' LIMIT 1").get();
    assert.ok(kp, '应存在微积分知识点');
    db1.prepare(`
      INSERT INTO custom_questions (learner_id, course_id, kp_id, prompt, first_try, turns_json, correction, resolved, created_at, updated_at)
      VALUES (?, 'calculus', ?, '求极限 lim(x->0) sin(x)/x 的严格证明', '用夹逼准则尝试', '[]', '通过单位圆面积不等式夹逼得证', 1, ?, ?)
    `).run(l1, kp.id, ts, ts);

    const calcEx = db1.prepare(`
      SELECT e.id, e.code FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE p.course_id = 'calculus' AND p.status = 'published' AND e.role = 'training' ORDER BY e.sort_order LIMIT 1
    `).get();
    db1.prepare('INSERT INTO exercise_notes (learner_id, exercise_id, note, updated_at) VALUES (?, ?, ?, ?)')
      .run(l1, calcEx.id, '微积分专属备忘贴-严禁串台', ts);

    const exported = exportLearnerData(db1, l1);
    assert.equal(exported.customQuestions[0].kpCode, kp.code, '导出自带题必须包含跨库稳定的 kpCode');
    assert.equal(exported.exerciseNotes[0].courseId, 'calculus', '导出备忘贴必须包含 courseId');

    // 人为注入一条非法课程收藏，验证导入时不会污染 english
    exported.favorites.push({ courseId: 'non_existent_course', text: '非法课程收藏测试' });
    exported.favorites.push({ courseId: 'physics', text: '物理有效收藏测试' });

    const l2 = Number(db2.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-IMP-2', 1, 0, ?, ?)").run(ts, ts).lastInsertRowid);
    const imp = importLearnerStudyPack(db2, l2, exported);
    assert.equal(imp.ok, true);
    assert.equal(imp.imported.customQuestions, 1);
    assert.equal(imp.imported.exerciseNotes, 1);
    assert.equal(imp.imported.favorites, 1, '非法课程收藏必须被过滤，不污染 english');

    const restoredCq = db2.prepare('SELECT course_id, kp_id FROM custom_questions WHERE learner_id = ?').get(l2);
    const kpInDb2 = db2.prepare("SELECT id FROM knowledge_points WHERE course_id = 'calculus' AND code = ?").get(kp.code);
    assert.equal(restoredCq.kp_id, kpInDb2.id, '导入自带题必须完整还原 kp_id');

    const restoredNote = db2.prepare(`
      SELECT en.note, p.course_id, e.code FROM exercise_notes en
      JOIN exercises e ON e.id = en.exercise_id
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE en.learner_id = ?
    `).get(l2);
    assert.equal(restoredNote.course_id, 'calculus', '导入备忘贴必须精准落在原课程微积分上');
    assert.equal(restoredNote.code, calcEx.code);
    assert.equal(restoredNote.note, '微积分专属备忘贴-严禁串台');
  } finally {
    db1.close();
    db2.close();
  }
});

test('Bug 3 & Bug 7：复习队列不虚假唤醒无题知识点；判定器 checker 省略 kind 时回退 exercise.kind', () => {
  const db = openDatabase({ file: ':memory:' });
  seedDatabase(db, { force: true });
  seedKnowledge(db);
  try {
    const ts = nowIso();
    const learnerId = Number(db.prepare("INSERT INTO learners (anon_code, consent_share, consent_model, created_at, last_seen_at) VALUES ('L-REV-3', 1, 0, ?, ?)").run(ts, ts).lastInsertRowid);
    const kp = db.prepare("SELECT id FROM knowledge_points WHERE course_id = 'calculus' LIMIT 1").get();
    // 把该知识点下所有已发布训练题都标记为已首答，使题池彻底耗尽
    const exRows = db.prepare(`
      SELECT e.id, e.pack_version_id FROM exercise_kc ek
      JOIN exercises e ON e.id = ek.exercise_id
      JOIN pack_versions p ON p.id = e.pack_version_id
      WHERE ek.kp_id = ? AND p.status = 'published' AND e.role = 'training'
    `).all(kp.id);
    for (const ex of exRows) {
      db.prepare("INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, mode, created_at) VALUES (?, 'calculus', ?, ?, 'first', '1', 'rule', ?)")
        .run(learnerId, ex.pack_version_id, ex.id, ts);
    }
    const future = new Date(Date.now() + 7 * 86400_000).toISOString();
    db.prepare(`
      INSERT INTO review_items (learner_id, kp_id, due_at, stability, difficulty, reps, lapses, state, created_at, updated_at)
      VALUES (?, ?, ?, 0, 0.3, 0, 0, 'blocked', ?, ?)
    `).run(learnerId, kp.id, future, ts, ts);

    const woken = unblockReviewItemsForKp(db, { courseCode: 'calculus' });
    assert.equal(woken, 0, '无未做新题时不得虚假唤醒 blocked 复习项');
    const stillBlocked = db.prepare('SELECT state FROM review_items WHERE learner_id = ? AND kp_id = ?').get(learnerId, kp.id);
    assert.equal(stillBlocked.state, 'blocked');

    // studentReviewQueue 自动清理已失效 chosen_exercise_id
    if (exRows[0]) {
      db.prepare("UPDATE review_items SET state = 'in_progress', chosen_exercise_id = ? WHERE learner_id = ? AND kp_id = ?")
        .run(exRows[0].id, learnerId, kp.id);
      const q = studentReviewQueue(db, learnerId);
      const item = [...q.due, ...q.upcoming, ...q.blocked].find((i) => i.kpId === kp.id);
      assert.equal(item.resumable, false, '已首答失效的 chosen_exercise_id 应被自动清理');
    }

    // Bug 7: checker 省略 kind 时回退 exercise.kind
    const numRes = assess({ kind: 'numeric', checker: { expected: 9.8, tolerance: 0.1, unit: 'm/s^2' } }, '9.8 m/s^2');
    assert.equal(numRes.kind, 'numeric');
    assert.equal(numRes.verdict, 'accept');
    const openRes = assess({ kind: 'open', checker: {} }, '这里是一个完整的开放题分析回答');
    assert.equal(openRes.kind, 'open');
  } finally {
    db.close();
  }
});

test('Bug 1 & 建议 1/3/5/6 API 闭环：跨课深链、全局搜题、阅读计划续期、草稿题上下排序与备忘跨版继承', async () => {
  const { base, credentials, close } = await makeTestApp();
  try {
    const adminLogin = await req(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: credentials.admin },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.cookie;

    // 1. 建议 1：跨 17 门课全局搜题接口
    const searchRes = await req(base, `/api/student/exercises/search?q=${encodeURIComponent('高等数学')}`);
    assert.equal(searchRes.status, 200);
    assert.ok(Array.isArray(searchRes.json.items) && searchRes.json.items.length >= 1, '全局搜题应命中高等数学课程相关题目');
    assert.ok(searchRes.json.items[0].courseCode && searchRes.json.items[0].courseName);

    // 2. Bug 1：GET /api/student/exercise/:id 与 /attempts/:id 均返回 courseId 与 books
    const enter = await req(base, '/api/student/session', { method: 'POST', body: {} });
    const stuCookie = enter.cookie;
    await req(base, '/api/student/consent', { method: 'POST', body: { share: true, model: false }, cookie: stuCookie });

    const exList = await req(base, '/api/student/exercises?course=physics', { cookie: stuCookie });
    const phyEx = exList.json.exercises[0];
    const exDetail = await req(base, `/api/student/exercise/${phyEx.id}`, { cookie: stuCookie });
    assert.equal(exDetail.status, 200);
    assert.equal(exDetail.json.exercise.courseId, 'physics', 'GET /exercise/:id 必须返回 courseId');
    assert.ok(Array.isArray(exDetail.json.books), 'GET /exercise/:id 必须返回课程关联教材 books');

    // 先在 v1 写备忘贴并提交首答
    await req(base, `/api/student/exercise/${phyEx.id}/note`, {
      method: 'PUT',
      body: { note: '物理 v1 考前备忘' },
      cookie: stuCookie,
    });
    const sub = await req(base, '/api/student/attempts', {
      method: 'POST',
      body: { exerciseId: phyEx.id, body: 'A' },
      cookie: stuCookie,
    });
    if (sub.status === 200) {
      const attDetail = await req(base, `/api/student/attempts/${sub.json.attempt.id}`, { cookie: stuCookie });
      assert.equal(attDetail.status, 200);
      assert.equal(attDetail.json.exercise.courseId, 'physics', 'GET /attempts/:id 必须返回 exercise.courseId');
      assert.ok(Array.isArray(attDetail.json.books));
    }

    // 3. 建议 5 & 6：新建草稿 → 上下移动排序 → 发布新版 → 验证备忘贴跨版自动继承
    const draft = await req(base, '/api/teacher/packs/physics/new-version', {
      method: 'POST',
      body: { label: 'v17排序测试' },
      cookie: adminCookie,
    });
    assert.equal(draft.status, 200);
    const draftExs1 = await req(base, `/api/teacher/packs/${draft.json.pack.id}/exercises`, { cookie: adminCookie });
    const firstId = draftExs1.json.exercises[0].id;
    const secondId = draftExs1.json.exercises[1].id;
    const moveRes = await req(base, `/api/teacher/exercises/${secondId}/move`, {
      method: 'POST',
      body: { direction: 'up' },
      cookie: adminCookie,
    });
    assert.equal(moveRes.status, 200);
    assert.equal(moveRes.json.moved, true);
    const draftExs2 = await req(base, `/api/teacher/packs/${draft.json.pack.id}/exercises`, { cookie: adminCookie });
    assert.equal(draftExs2.json.exercises[0].id, secondId, '上移后原第 2 题应变为第 1 题');
    assert.equal(draftExs2.json.exercises[1].id, firstId);

    // 发布新版，验证 v1 的随题备忘贴自动继承到新版同题号题目
    const pub = await req(base, `/api/teacher/packs/${draft.json.pack.id}/publish`, {
      method: 'POST',
      body: {},
      cookie: adminCookie,
    });
    assert.equal(pub.status, 200);
    const newPhyList = await req(base, '/api/student/exercises?course=physics', { cookie: stuCookie });
    const sameCodeNewEx = newPhyList.json.exercises.find((e) => e.code === phyEx.code);
    assert.ok(sameCodeNewEx && sameCodeNewEx.id !== phyEx.id);
    const newExDetail = await req(base, `/api/student/exercise/${sameCodeNewEx.id}`, { cookie: stuCookie });
    assert.equal(newExDetail.json.personalNote, '物理 v1 考前备忘', '新版同题号题目应自动继承旧版考前备忘贴');

    // 4. 建议 3：电子图书馆阅读计划一键续期（最多 2 次）
    const books = await req(base, '/api/books');
    const bookId = books.json.books[0].id;
    const borrow = await req(base, `/api/books/${bookId}/borrow`, { method: 'POST', body: {}, cookie: stuCookie });
    assert.equal(borrow.status, 200);
    const r1 = await req(base, `/api/books/${bookId}/renew`, { method: 'POST', body: {}, cookie: stuCookie });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.loan.renewals, 1);
    const r2 = await req(base, `/api/books/${bookId}/renew`, { method: 'POST', body: {}, cookie: stuCookie });
    assert.equal(r2.status, 200);
    assert.equal(r2.json.loan.renewals, 2);
    const r3 = await req(base, `/api/books/${bookId}/renew`, { method: 'POST', body: {}, cookie: stuCookie });
    assert.equal(r3.status, 409);
    assert.equal(r3.json.error.code, 'max_renewals_reached');
  } finally {
    await close();
  }
});

test('Bug 4 & 建议 7：Windows 便携脚本 SHA-256 验签、防跨目录误杀与动态端口契约', () => {
  const psRaw = readFileSync(join(ROOT, 'scripts', 'bootstrap.ps1'));
  assert.equal(psRaw.subarray(0, 3).toString('hex'), 'efbbbf', 'bootstrap.ps1 必须保留 UTF-8 BOM');
  const psText = psRaw.toString('utf8');
  assert.ok(psText.includes('Get-FileHash') && psText.includes('SHA256'), 'bootstrap.ps1 必须执行 SHA-256 完整性校验');
  assert.ok(psText.includes('$DisplayPort'), 'bootstrap.ps1 应支持读取 .env 自定义端口');

  const stopText = readFileSync(join(ROOT, 'scripts', 'legacy', 'stop.cmd'), 'utf8');
  assert.ok(!stopText.includes("-or $_.CommandLine -like '*src\\server.mjs*'"), 'stop.cmd 不得宽泛匹配其他目录的 src\\server.mjs');
  assert.ok(stopText.includes('$root'), 'stop.cmd 必须限定在当前项目目录');

  const startText = readFileSync(join(ROOT, 'scripts', 'legacy', 'start.cmd'), 'utf8');
  assert.ok(startText.includes('SHOW_PORT'), 'start.cmd 应读取 .env 自定义端口回显');
});
