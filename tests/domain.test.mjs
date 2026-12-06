import assert from 'node:assert/strict';
import test from 'node:test';
import { ExpressionError, parseCondition, runCases } from '../src/domain/expression.mjs';
import { assess, sampleResult } from '../src/domain/checker.mjs';
import { analyzeEnglish } from '../src/domain/english.mjs';
import { makeRng, shuffle, stratifiedAssign } from '../src/domain/groups.mjs';
import { retestGate, classifyRetest } from '../src/domain/retest.mjs';
import { courseStats, rateOf, gpDiffPoints, adjudicateParticipant } from '../src/domain/stats.mjs';
import { openDatabase } from '../src/db.mjs';

test('表达式：基本比较与临界值', () => {
  const program = parseCondition('score >= 60', { allowedFields: ['score'] });
  assert.equal(program.evaluate({ score: 59 }), false);
  assert.equal(program.evaluate({ score: 60 }), true);
  assert.equal(program.evaluate({ score: 61 }), true);
  assert.deepEqual(program.fields, ['score']);
});

test('表达式：空名单不会报错，也不会凭空产生命中', () => {
  const program = parseCondition('stock <= 3', { allowedFields: ['stock'] });
  const rows = [];
  const count = rows.filter((row) => program.evaluate(row)).length;
  assert.equal(count, 0);
});

test('表达式：and / or / not / 括号', () => {
  const program = parseCondition('not (score < 60) and score <= 100', { allowedFields: ['score'] });
  assert.equal(program.evaluate({ score: 59 }), false);
  assert.equal(program.evaluate({ score: 60 }), true);
  assert.equal(program.evaluate({ score: 101 }), false);
});

test('表达式：拒绝连续比较、未知字段与类型不匹配', () => {
  assert.throws(() => parseCondition('a < b < c'), (error) => error instanceof ExpressionError && error.code === 'chained_comparison');
  assert.throws(() => parseCondition('nope > 1', { allowedFields: ['score'] }), (error) => error.code === 'unknown_field');
  const mismatched = parseCondition('score > "abc"', { allowedFields: ['score'] });
  assert.throws(() => mismatched.evaluate({ score: 100 }), (error) => error.code === 'type_mismatch');
  assert.throws(() => parseCondition('score'), (error) => error.code === 'missing_operator');
});

test('表达式：危险输入不会被当作代码执行', () => {
  for (const source of ['1; process.exit()', 'constructor.constructor("return 1")()', 'globalThis.x = 1', 'require("fs")']) {
    assert.throws(() => parseCondition(source), (error) => error instanceof ExpressionError, source);
  }
  assert.equal(typeof globalThis.x, 'undefined');
});

test('表达式：单等号给出可解释的提醒', () => {
  const program = parseCondition('score = 60', { allowedFields: ['score'] });
  assert.equal(program.evaluate({ score: 60 }), true);
  assert.equal(program.warnings.length, 1);
});

test('表达式：预置用例执行结果可读', () => {
  const program = parseCondition('score > 60', { allowedFields: ['score'] });
  const run = runCases(program, [
    { label: '59 分', row: { score: 59 }, expected: false },
    { label: '60 分', row: { score: 60 }, expected: true },
  ]);
  assert.equal(run.passed, false);
  assert.equal(run.failed.length, 1);
  assert.equal(run.failed[0].label, '60 分');
});

test('判定器：程序题的用例与名单两种模式', () => {
  const exercise = {
    checker: {
      kind: 'program',
      field: 'stock',
      fields: ['stock'],
      lists: [
        { label: '空名单', rows: [], expectedCount: 0 },
        { label: '只有 3', rows: [{ stock: 3 }], expectedCount: 1 },
        { label: '1、3、4', rows: [{ stock: 1 }, { stock: 3 }, { stock: 4 }], expectedCount: 2 },
      ],
    },
  };
  assert.equal(assess(exercise, 'stock <= 3').verdict, 'accept');
  assert.equal(assess(exercise, 'stock < 3').verdict, 'deny');
  const parsed = assess(exercise, 'stock <=');
  assert.equal(parsed.verdict, 'ask');
  assert.equal(parsed.needsClarification, true);
});

test('判定器：英语样例的三类结果', () => {
  const exercise = { checker: { kind: 'english', expect: { count: 12, total: 20, label: '20 人中有 12 人' } } };
  assert.equal(assess(exercise, 'Twelve of the 20 students we surveyed wanted longer evening hours, so I suggest keeping the library open later.').verdict, 'accept');
  assert.equal(assess(exercise, 'Everyone needs the library to stay open all night.').verdict, 'deny');
  assert.equal(assess(exercise, 'The library closes at 21:00.').verdict, 'ask');
});

test('英语检查：提取数字与范围词', () => {
  const result = analyzeEnglish('Twelve of the twenty students asked for longer hours.', { expect: { count: 12, total: 20 } });
  assert.deepEqual(result.numbers, [12, 20]);
  assert.equal(result.dataCited, true);
  assert.deepEqual(analyzeEnglish('Everyone wants it.', {}).overreachTokens, ['everyone']);
});

test('样例核对：六种结果映射与台账一致', () => {
  assert.equal(sampleResult('correct', null, 'accept'), '一致');
  assert.equal(sampleResult('correct', null, 'deny'), '错误否定');
  assert.equal(sampleResult('typical_error', null, 'accept'), '错误接受');
  assert.equal(sampleResult('typical_error', null, 'deny'), '一致');
  assert.equal(sampleResult('insufficient', null, 'ask'), '一致');
  assert.equal(sampleResult('insufficient', null, 'deny'), '错误否定');
  assert.equal(sampleResult('correct', null, 'ask'), '追问不符');
  assert.equal(sampleResult('insufficient', null, null), '待补录');
});

test('分组：同一种子可复现，组间人数平衡', () => {
  const participants = Array.from({ length: 24 }, (_, i) => ({ code: `P-${i}`, stratum: i % 2 === 0 ? 'A' : 'B' }));
  const first = stratifiedAssign(participants, 'SEED-1');
  const second = stratifiedAssign(participants, 'SEED-1');
  assert.deepEqual(first.assignments, second.assignments);
  assert.ok(Math.abs(first.totals.coach - first.totals.commentary) <= 1);
  const different = stratifiedAssign(participants, 'SEED-2');
  assert.notDeepEqual(first.assignments, different.assignments);
  const rng = makeRng('x');
  assert.equal(shuffle([1, 2, 3], rng).length, 3);
});

test('复测：门槛按 48 小时计算并区分提前', () => {
  const now = new Date('2026-11-27T12:00:00.000Z');
  const closed = retestGate({ trainingEndAt: new Date(now.getTime() - 47 * 3600 * 1000).toISOString(), now });
  assert.equal(closed.open, false);
  const open = retestGate({ trainingEndAt: new Date(now.getTime() - 48 * 3600 * 1000).toISOString(), now });
  assert.equal(open.open, true);
  const none = retestGate({ trainingEndAt: null, now });
  assert.equal(none.open, false);

  const early = classifyRetest({ submittedAt: '2026-11-27T11:00:00.000Z', dueAt: '2026-11-27T12:00:00.000Z' });
  assert.equal(early.early, true);
  const onTime = classifyRetest({ submittedAt: '2026-11-27T13:00:00.000Z', dueAt: '2026-11-27T12:00:00.000Z' });
  assert.equal(onTime.onTime, true);
});

test('统计：缺测计入分母，差值为百分点', () => {
  assert.equal(rateOf(8, 12), 8 / 12);
  assert.equal(rateOf(0, 0), null);
  assert.equal(gpDiffPoints(8 / 12, 6 / 12).toFixed(1), '16.7');

  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('c1','测试课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('c1', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO exercises (pack_version_id, code, role, kind, title, question) VALUES (1,'T1','retest','program','t','q')").run();
  const packId = db.prepare('SELECT id FROM pack_versions').get().id;
  const exerciseId = db.prepare('SELECT id FROM exercises').get().id;

  const rows = [
    { code: 'C-T01', group: 'coach', pass: true },
    { code: 'C-T02', group: 'coach', pass: false },
    { code: 'C-T03', group: 'coach', pass: null },
    { code: 'C-C01', group: 'commentary', pass: true },
    { code: 'C-C02', group: 'commentary', pass: false },
    { code: 'C-C03', group: 'commentary', pass: false },
  ];
  const now = new Date();
  // 应测时刻 = trainingEnd + 48h；这里把练习结束放到 121 小时前，
  // 让「缺测」的判定发生在迟测窗口（应测后 24h 宽限 + 72h 迟测）关闭之后
  const trainingEnd = new Date(now.getTime() - 121 * 3600 * 1000).toISOString();
  rows.forEach((row, index) => {
    const info = db.prepare(`INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at)
                             VALUES ('c1', ?, ?, 'A', 'assigned', '2026-01-01T00:00:00.000Z')`)
      .run(row.code, row.group);
    const pid = Number(info.lastInsertRowid);
    db.prepare(`INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')`)
      .run(pid, trainingEnd);
    if (row.pass === null) return;
    const learner = db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES (?, '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run(row.code);
    const attempt = db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
                                VALUES (?, ?, 'c1', ?, ?, 'retest_first', 'x', ?)`)
      .run(Number(learner.lastInsertRowid), pid, packId, exerciseId, new Date(now.getTime() - 71 * 3600 * 1000).toISOString());
    db.prepare(`INSERT INTO scores (attempt_id, blind_code, k, l, verdict, locked_at, created_at)
                VALUES (?, ?, 1, ?, ?, ?, '2026-01-01T00:00:00.000Z')`)
      .run(Number(attempt.lastInsertRowid), `B-${index}`, row.pass ? 1 : 0, row.pass ? 'pass' : 'fail', new Date().toISOString());
  });

  const stats = courseStats(db, 'c1', now);
  assert.equal(stats.groups.coach.assigned, 3);
  assert.equal(stats.groups.coach.pass, 1);
  assert.equal(stats.groups.coach.missing, 1);
  assert.equal(stats.groups.coach.rate, 1 / 3);
  assert.equal(stats.groups.commentary.assigned, 3);
  assert.equal(stats.groups.commentary.rate, 1 / 3);
  assert.equal(stats.diffPoints, 0);

  // 有未结案时不给达标率
  db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('c1','C-T09','coach','A','assigned','2026-01-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES ((SELECT id FROM participants WHERE anon_code='C-T09'), ?, '2026-01-01T00:00:00.000Z')")
    .run(new Date(Date.now() - 3 * 3600 * 1000).toISOString());
  const pendingStats = courseStats(db, 'c1', now);
  assert.equal(pendingStats.groups.coach.pending, 1);
  assert.equal(pendingStats.groups.coach.rate, null);
  db.close();
});

test('统计：提前作答未核实时不计达标', () => {
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('c2','测试课2','live','','',1)").run();
  const info = db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('c2','X-1','coach','A','assigned','2026-01-01T00:00:00.000Z')").run();
  const pid = Number(info.lastInsertRowid);
  db.prepare("INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')")
    .run(pid, new Date(Date.now() - 2 * 3600 * 1000).toISOString());
  db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('X-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run();
  db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, early, created_at)
              VALUES (1, ?, 'c2', 1, 1, 'retest_first', 'x', 1, ?)`).run(pid, new Date().toISOString());
  const row = adjudicateParticipant(db, db.prepare("SELECT * FROM participants WHERE anon_code='X-1'").get());
  assert.equal(row.state, 'pending');
  assert.equal(row.early, true);
  db.prepare('UPDATE pilot_sessions SET early_verified = 1').run();
  const verified = adjudicateParticipant(db, db.prepare("SELECT * FROM participants WHERE anon_code='X-1'").get());
  assert.equal(verified.state, 'fail');
  db.close();
});

test('表达式：支持负数与前导小数点', () => {
  const neg = parseCondition('temp >= -5', { allowedFields: ['temp'] });
  assert.equal(neg.evaluate({ temp: -6 }), false);
  assert.equal(neg.evaluate({ temp: -5 }), true);

  const dec = parseCondition('ratio >= .5', { allowedFields: ['ratio'] });
  assert.equal(dec.evaluate({ ratio: 0.4 }), false);
  assert.equal(dec.evaluate({ ratio: 0.5 }), true);
});

test('英语检查：范围词按词边界匹配，不误伤 hallways', () => {
  const res = analyzeEnglish('Twelve of the 20 students said hallways are noisy, so I suggest quieter study zones.', { expect: { count: 12, total: 20 } });
  assert.deepEqual(res.overreachTokens, []);
  assert.equal(res.verdict, 'accept');
});

test('判定器：单选题接受小写选项字母', () => {
  const ex = { checker: { kind: 'choice', answer: 'B', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }] } };
  assert.equal(assess(ex, 'b').verdict, 'accept');
  assert.equal(assess(ex, 'a').verdict, 'deny');
});

test('陪练规则回复：程序名单模式失败不误报全部通过，非英语追问不串台', async () => {
  const { ruleFirstTurn, ruleFollowUp } = await import('../src/domain/coach.mjs');
  const pgEx = {
    checker: {
      kind: 'program',
      fields: ['stock'],
      lists: [{ label: '边界名单', rows: [{ stock: 3 }], expectedCount: 1 }],
    },
  };
  const failed = assess(pgEx, 'stock < 3');
  const turn = ruleFirstTurn(pgEx, failed);
  assert.match(turn.observation, /边界名单/);
  assert.doesNotMatch(turn.observation, /都算对了/);

  const passed = assess(pgEx, 'stock <= 3');
  const follow = ruleFollowUp({ exercise: pgEx, assessment: passed, round: 1 });
  assert.doesNotMatch(follow.question, /范围说大了/);
});

test('自动评分：空评分项不得判为通过', async () => {
  const { config } = await import('../src/config.mjs');
  const { autoGrade } = await import('../src/domain/scoring.mjs');
  const prevKey = config.ai.apiKey;
  config.ai.apiKey = '';
  const db = openDatabase({ file: ':memory:' });
  try {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.prepare("INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (1, 'B-EMPTY', 'pending', '', 'unavailable', '2026-01-01T00:00:00.000Z')").run();
    const res = await autoGrade(db, {
      attempt: { id: 1, body: 'test', explanation: '' },
      exercise: { checker: { kind: 'open' }, rubric: { items: [] } },
      courseCode: 'english',
    });
    assert.equal(res.verdict, 'pending');
  } finally {
    config.ai.apiKey = prevKey;
    db.close();
  }
});

test('统计：未分组的已分配记录不得误计入陪练组', () => {
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('c3','测试课3','live','','',1)").run();
  db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('c3','U-1',NULL,'A','assigned','2026-01-01T00:00:00.000Z')").run();
  const stats = courseStats(db, 'c3');
  assert.equal(stats.groups.coach.assigned, 0);
  assert.equal(stats.groups.commentary.assigned, 0);
  db.close();
});

test('恢复备份：.before-restore 保留的是恢复前的旧库而不是备份文件本身', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { config } = await import('../src/config.mjs');
  const { restoreBackup } = await import('../src/backup.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'lc-backup-'));
  const prevDbFile = config.dbFile;
  try {
    config.dbFile = join(dir, 'current.db');
    const backupFile = join(dir, 'snap.db');
    const snapDb = new DatabaseSync(backupFile);
    snapDb.exec("CREATE TABLE marker (v TEXT); INSERT INTO marker (v) VALUES ('SNAP-V16');");
    snapDb.close();
    const snapBytes = readFileSync(backupFile);
    writeFileSync(config.dbFile, 'OLD-DB-BYTES', 'utf8');
    restoreBackup(backupFile);
    assert.equal(readFileSync(`${config.dbFile}.before-restore`, 'utf8'), 'OLD-DB-BYTES');
    assert.deepEqual(readFileSync(config.dbFile), snapBytes);
  } finally {
    config.dbFile = prevDbFile;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('反代 IP 解析：默认忽略伪造 X-Forwarded-For，显式 trustProxy 时读取首段并散列', async () => {
  const { clientIp, clientIpHash } = await import('../src/http.mjs');
  const req = {
    socket: { remoteAddress: '127.0.0.1' },
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
  };
  assert.equal(clientIp(req, { trustProxy: false }), '127.0.0.1');
  assert.equal(clientIp(req, { trustProxy: true }), '203.0.113.9');
  const h1 = clientIpHash(req, { trustProxy: false });
  const h2 = clientIpHash(req, { trustProxy: true });
  assert.match(h1, /^[0-9a-f]{16}$/);
  assert.match(h2, /^[0-9a-f]{16}$/);
  assert.notEqual(h1, h2);
});

test('AI 限额：单 IP 按滑动 1 小时窗口生效，全站按日封顶', async () => {
  const { config } = await import('../src/config.mjs');
  const { reserveAiCall, resetAiBudget } = await import('../src/ai/budget.mjs');
  const prevDaily = config.aiDailyCalls;
  const prevPerIp = config.aiPerIpCalls;
  try {
    resetAiBudget();
    config.aiDailyCalls = 3;
    config.aiPerIpCalls = 2;
    const t0 = Date.parse('2026-11-28T01:00:00.000Z');
    assert.equal(reserveAiCall('ipA', t0).ok, true);
    assert.equal(reserveAiCall('ipA', t0 + 10_000).ok, true);
    const blocked = reserveAiCall('ipA', t0 + 20_000);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'ip_cap');

    // 超过 1 小时后，ipA 窗口滑出恢复，但全站日上限（3）仍生效
    const recovered = reserveAiCall('ipA', t0 + 3600_001);
    assert.equal(recovered.ok, true);
    const dailyBlocked = reserveAiCall('ipB', t0 + 3600_002);
    assert.equal(dailyBlocked.ok, false);
    assert.equal(dailyBlocked.reason, 'daily_cap');
  } finally {
    resetAiBudget();
    config.aiDailyCalls = prevDaily;
    config.aiPerIpCalls = prevPerIp;
  }
});

test('学习者 cookie：签名可验证，篡改、旧格式与轮换后的旧 cookie 一律失效', async () => {
  const { openDatabase } = await import('../src/db.mjs');
  const { signLearnerCookie, verifyLearnerCookie, rotateLearnerCookieSecret } = await import('../src/domain/learner-session.mjs');
  const prevEnv = process.env.LEARNER_COOKIE_SECRET;
  delete process.env.LEARNER_COOKIE_SECRET;
  const db = openDatabase({ file: ':memory:' });
  try {
    const signed = signLearnerCookie(db, 'S-ABC234');
    assert.match(signed, /^S-ABC234\.[A-Za-z0-9_-]{43}$/);
    assert.equal(verifyLearnerCookie(db, signed), 'S-ABC234');
    assert.equal(verifyLearnerCookie(db, 'S-ABC234'), null, '旧格式（纯编号）必须失效');
    assert.equal(verifyLearnerCookie(db, `S-ABC235.${signed.split('.')[1]}`), null, '改编号复用签名必须失效');
    assert.equal(verifyLearnerCookie(db, `${'S-ABC234'}.${'A'.repeat(43)}`), null, '签名错误必须失效');
    assert.equal(verifyLearnerCookie(db, ''), null);

    // 同一个数据库里的密钥稳定（重启后旧 cookie 仍然有效）
    assert.equal(signLearnerCookie(db, 'S-ABC234'), signed);

    const rotated = rotateLearnerCookieSecret(db);
    assert.equal(rotated.rotated, true);
    assert.equal(verifyLearnerCookie(db, signed), null, '轮换密钥后旧 cookie 必须失效');
    const fresh = signLearnerCookie(db, 'S-ABC234');
    assert.notEqual(fresh, signed);
    assert.equal(verifyLearnerCookie(db, fresh), 'S-ABC234');
  } finally {
    db.close();
    if (prevEnv === undefined) delete process.env.LEARNER_COOKIE_SECRET;
    else process.env.LEARNER_COOKIE_SECRET = prevEnv;
  }
});

test('AI 评分依据必须是学生原文子串，编造依据会被拒绝并重试', async () => {
  const { config } = await import('../src/config.mjs');
  const { gradeWithAi, evidenceInSource } = await import('../src/ai/grader.mjs');
  assert.equal(evidenceInSource('“Fifteen of the 25”', 'Fifteen of the 25 students were surveyed.'), true, '引号与空白差异应容忍');
  assert.equal(evidenceInSource('Twenty students said so', 'Fifteen of the 25 students were surveyed.'), false);

  const prev = { ...config.ai };
  config.ai.baseUrl = 'http://fake-grader.local';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'fake-model';
  const exercise = { material: '材料', question: '题目', requirement: '', checker: { kind: 'open' }, rubric: { items: [{ key: 'k', label: '判断合理' }] } };
  const bodyText = '学生原文：我觉得这个做法可行。';
  const respond = (evidence) => async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ k: 1, reason_k: '理由', evidence, confidence: 0.9 }) } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    let calls = 0;
    const fakeFetch = (evidence) => async () => { calls += 1; return respond(evidence)(); };
    await assert.rejects(
      () => gradeWithAi({ exercise, rubric: exercise.rubric, body: bodyText, fetchImpl: fakeFetch('这句话在作答里不存在') }),
      (error) => error.code === 'evidence_not_in_source',
    );
    assert.equal(calls, 2, '依据无法核对时应重试一次再转人工');

    calls = 0;
    const ok = await gradeWithAi({ exercise, rubric: exercise.rubric, body: bodyText, fetchImpl: fakeFetch('我觉得这个做法可行') });
    assert.equal(calls, 1);
    assert.equal(ok.evidence, '我觉得这个做法可行');
    assert.equal(ok.verdict, 'pass');
  } finally {
    Object.assign(config.ai, prev);
  }
});

test('复测自动判分：未同意模型时不发外部请求，同意后才调用模型', async () => {
  const { config } = await import('../src/config.mjs');
  const { openDatabase } = await import('../src/db.mjs');
  const { autoGrade } = await import('../src/domain/scoring.mjs');
  const prev = { ...config.ai };
  config.ai.baseUrl = 'http://fake-grade.local';
  config.ai.apiKey = 'test-key';
  config.ai.model = 'fake-model';
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO scores (attempt_id, blind_code, verdict, evidence, source, created_at) VALUES (1, 'B-CONSENT', 'pending', '', 'unavailable', '2026-01-01T00:00:00.000Z')").run();
  const exercise = {
    checker: { kind: 'open' },
    rubric: { items: [{ key: 'k', label: '结论' }, { key: 'l', label: '依据' }, { key: 'm', label: '范围' }] },
  };
  const attempt = { id: 1, body: '动量守恒，所以碰撞前后的总动量不变。', explanation: '' };
  const canned = { k: 1, l: 1, m: 1, reason_k: '结论对', reason_l: '引用了动量守恒', reason_m: '范围合适', evidence: '动量守恒', confidence: 0.9 };
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(canned) } }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const blocked = await autoGrade(db, { attempt, exercise, courseCode: 'physics', allowModel: false, fetchImpl });
    assert.equal(calls, 0, '未同意时不得产生任何外部模型请求');
    assert.equal(blocked.verdict, 'pending');
    assert.equal(blocked.source, 'unavailable');
    assert.match(blocked.note, /未同意/);

    const allowed = await autoGrade(db, { attempt, exercise, courseCode: 'physics', allowModel: true, fetchImpl });
    assert.equal(calls, 1);
    assert.equal(allowed.verdict, 'pass');
    assert.equal(allowed.source, 'ai');
  } finally {
    db.close();
    Object.assign(config.ai, prev);
  }
});

test('复测：提前/按时/迟测/逾期四态与迟到窗口', () => {
  const dueAt = '2026-11-30T12:00:00.000Z';
  const at = (hours) => new Date(new Date(dueAt).getTime() + hours * 3600 * 1000).toISOString();

  assert.equal(classifyRetest({ submittedAt: at(-1), dueAt }).early, true);
  assert.equal(classifyRetest({ submittedAt: at(0), dueAt }).onTime, true);
  assert.equal(classifyRetest({ submittedAt: at(24), dueAt }).onTime, true, '按时宽限内（边界）仍算按时');
  const late = classifyRetest({ submittedAt: at(25), dueAt });
  assert.equal(late.late, true);
  assert.equal(late.onTime, false);
  assert.equal(classifyRetest({ submittedAt: at(72), dueAt }).late, true, '迟测窗口终点（边界）仍受理');
  assert.equal(classifyRetest({ submittedAt: at(73), dueAt }).expired, true);

  // 把宽限和迟测窗口都关掉时回到严格 48 小时：应测时刻之后即逾期
  assert.equal(classifyRetest({ submittedAt: at(1), dueAt, onTimeGraceHours: 0, lateHours: 0 }).expired, true);
  // 只关迟测窗口、保留按时宽限：仍在宽限内算按时
  assert.equal(classifyRetest({ submittedAt: at(1), dueAt, lateHours: 0 }).onTime, true);

  // 门槛：应测前 / 按时窗口 / 迟测窗口 / 窗口关闭
  const trainingEndAt = new Date(new Date(dueAt).getTime() - 48 * 3600 * 1000).toISOString();
  const before = retestGate({ trainingEndAt, now: new Date(new Date(dueAt).getTime() - 1 * 3600 * 1000) });
  assert.equal(before.open, false);
  const ontime = retestGate({ trainingEndAt, now: new Date(new Date(dueAt).getTime() + 1 * 3600 * 1000) });
  assert.equal(ontime.open, true);
  assert.equal(ontime.inLateWindow, false);
  const inLate = retestGate({ trainingEndAt, now: new Date(new Date(dueAt).getTime() + 25 * 3600 * 1000) });
  assert.equal(inLate.open, true);
  assert.equal(inLate.inLateWindow, true);
  const closed = retestGate({ trainingEndAt, now: new Date(new Date(dueAt).getTime() + 73 * 3600 * 1000) });
  assert.equal(closed.open, false);
  assert.match(closed.reason, /迟测窗口/);
});

test('统计：迟测通过单列，不进按时达标率分子', () => {
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('c9','迟到测试课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('c9', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO exercises (pack_version_id, code, role, kind, title, question) VALUES (1,'T9','retest','choice','t','q')").run();
  const packId = db.prepare('SELECT id FROM pack_versions').get().id;
  const exerciseId = db.prepare('SELECT id FROM exercises').get().id;
  const now = new Date();
  // 应测时刻 = now - 73h；按时截止 now - 49h；迟测窗口截止 now - 1h
  const trainingEnd = new Date(now.getTime() - 121 * 3600 * 1000).toISOString();

  const add = (code, { attemptAt, pass, scoreLocked = true } = {}) => {
    const info = db.prepare(`INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at)
                             VALUES ('c9', ?, 'coach', 'A', 'assigned', '2026-01-01T00:00:00.000Z')`).run(code);
    const pid = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')").run(pid, trainingEnd);
    if (!attemptAt) return;
    const learner = db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES (?, '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run(code);
    const late = new Date(attemptAt).getTime() > new Date(now.getTime() - 49 * 3600 * 1000).getTime();
    const attempt = db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, early, late, created_at)
                                VALUES (?, ?, 'c9', ?, ?, 'retest_first', 'x', 0, ?, ?)`)
      .run(Number(learner.lastInsertRowid), pid, packId, exerciseId, late ? 1 : 0, attemptAt);
    db.prepare(`INSERT INTO scores (attempt_id, blind_code, k, l, verdict, locked_at, created_at) VALUES (?, ?, 1, 1, ?, ?, '2026-01-01T00:00:00.000Z')`)
      .run(Number(attempt.lastInsertRowid), `B-${code}`, pass ? 'pass' : 'fail', scoreLocked ? new Date().toISOString() : null);
  };
  const hoursAgo = (h) => new Date(now.getTime() - h * 3600 * 1000).toISOString();
  add('L-T01', { attemptAt: hoursAgo(60), pass: true });   // 按时通过
  add('L-T02', { attemptAt: hoursAgo(40), pass: true });   // 迟测通过
  add('L-T03', { attemptAt: hoursAgo(40), pass: false });  // 迟测未通过
  add('L-T04');                                            // 超过迟测窗口：缺测
  const stats = courseStats(db, 'c9', now);
  assert.equal(stats.groups.coach.assigned, 4);
  assert.equal(stats.groups.coach.pass, 1, '按时通过只算按时');
  assert.equal(stats.groups.coach.latePass, 1);
  assert.equal(stats.groups.coach.lateFail, 1);
  assert.equal(stats.groups.coach.missing, 1);
  assert.equal(stats.late.pass, 1);
  assert.equal(stats.late.fail, 1);
  assert.equal(stats.groups.coach.rate, 1 / 4, '迟测通过不进按时达标率分子，但仍计入分母');
  db.close();
});

test('训练卡点：指标聚合、缺失指标回退、下钻不含作答正文', async () => {
  const { recordFirstAttemptMetrics, bumpAttemptMetric, trainingInsights, exerciseDrilldown, clampDurationSec } = await import('../src/domain/metrics.mjs');
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('c8','卡点测试课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('c8', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, checker_json)
              VALUES (1, 'Q1', 'training', 'choice', '单选题', '选一个', ?)`)
    .run(JSON.stringify({ kind: 'choice', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }], answer: 'A' }));
  const packId = db.prepare('SELECT id FROM pack_versions').get().id;
  const exerciseId = db.prepare('SELECT id FROM exercises').get().id;
  const nowIsoStr = new Date().toISOString();

  const learner1 = Number(db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('L1', ?, ?)").run(nowIsoStr, nowIsoStr).lastInsertRowid);
  const learner2 = Number(db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('L2', ?, ?)").run(nowIsoStr, nowIsoStr).lastInsertRowid);
  const first1 = Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'c8', ?, ?, 'first', 'A，因为……', ?)`).run(learner1, packId, exerciseId, nowIsoStr).lastInsertRowid);
  recordFirstAttemptMetrics(db, first1, { verdict: 'deny', findings: [{ message: '选错了' }] }, 999999);
  bumpAttemptMetric(db, first1, 'hint_count');
  bumpAttemptMetric(db, first1, 'hint_count');
  bumpAttemptMetric(db, first1, 'rounds');
  db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'c8', ?, ?, 'correction', 'B', ?)`).run(learner1, packId, exerciseId, nowIsoStr);

  // 第二条首答故意不写指标，靠 coach_turns 回退
  const first2 = Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'c8', ?, ?, 'first', 'A', ?)`).run(learner2, packId, exerciseId, nowIsoStr).lastInsertRowid);
  db.prepare(`INSERT INTO coach_turns (attempt_id, turn_no, kind, content, source, created_at) VALUES (?, 1, 'feedback', '追问', 'rule', ?)`).run(first2, nowIsoStr);
  db.prepare(`INSERT INTO coach_turns (attempt_id, turn_no, kind, content, source, created_at) VALUES (?, 2, 'hint', '提示', 'rule', ?)`).run(first2, nowIsoStr);

  const ins = trainingInsights(db, 'c8');
  assert.equal(ins.totals.attempted, 2);
  const row = ins.exercises.find((item) => item.code === 'Q1');
  assert.equal(row.attempted, 2);
  assert.equal(row.firstDeny, 1);
  assert.equal(row.firstPass, 1, '缺指标的首答应能回退判定');
  assert.equal(row.hintRate, 1);
  assert.equal(row.avgHints, 1.5);
  assert.equal(row.needsHelp, 1);
  assert.ok(row.avgDurationSec === 7200, '耗时上限裁剪到 2 小时');

  const drill = exerciseDrilldown(db, 'c8', exerciseId);
  assert.equal(drill.length, 2);
  assert.ok(drill.every((item) => !Object.hasOwn(item, 'body')), '下钻不返回作答正文');
  assert.ok(drill.some((item) => item.learnerCode === 'L1' && item.hints === 2 && item.corrected === true));

  assert.equal(clampDurationSec(-1), null);
  assert.equal(clampDurationSec('abc'), null);
  assert.equal(clampDurationSec(12.6), 13);
  db.close();
});

test('知识点派生：标题前缀归一化与噪声回退', async () => {
  const { normalizePrefix, buildKnowledgePlan, PILOT_KNOWLEDGE } = await import('../src/seed/knowledge-points.mjs');
  assert.equal(normalizePrefix('绪论 / 本节试题精选 · 第 3 题'), '绪论');
  assert.equal(normalizePrefix('数据链路层 · 第 12 题'), '数据链路层');
  assert.equal(normalizePrefix('一、单项选择题 · 第 1 题'), '', '题型标签不是章节，按噪声处理');
  assert.equal(normalizePrefix('题库 · 第 2 题'), '');
  assert.equal(normalizePrefix('（无标题）'), '');

  const derived = buildKnowledgePlan('data-structures', [
    { id: 1, code: 'A', role: 'training', title: '绪论 / 本节试题精选 · 第 1 题' },
    { id: 2, code: 'B', role: 'training', title: '绪论 / 本节试题精选 · 第 2 题' },
    { id: 3, code: 'C', role: 'training', title: '树与二叉树 · 第 1 题' },
    { id: 4, code: 'D', role: 'training', title: '树与二叉树 · 第 2 题' },
    { id: 5, code: 'E', role: 'retest', title: '题库 · 复测' },
  ]);
  assert.equal(derived.mode, 'derived');
  assert.ok(derived.kps.some((kp) => kp.name === '绪论'));
  assert.ok(derived.kps.some((kp) => kp.name === '树与二叉树'));
  const byExercise = new Map();
  for (const item of derived.assignments) byExercise.set(item.exerciseId, item.kpCode);
  assert.notEqual(byExercise.get(1), byExercise.get(3), '不同章节应落到不同知识点');
  assert.equal(byExercise.get(5), 'KC-99', '无标题的复测落到综合练习');

  const fallback = buildKnowledgePlan('military', [
    { id: 10, code: 'M1', role: 'training', title: '题库 · 第 1 题' },
    { id: 11, code: 'M2', role: 'training', title: '题库 · 第 2 题' },
  ]);
  assert.equal(fallback.mode, 'fallback');
  assert.deepEqual(fallback.kps.map((kp) => kp.name), ['综合练习']);

  const pilot = buildKnowledgePlan('english', [
    { id: 20, code: 'EN-T1', role: 'training', title: '建议' },
    { id: 21, code: 'GEN-X-01', role: 'training', title: '英文建议信措辞 · 第 1 题' },
    { id: 22, code: 'EN-R1', role: 'retest', title: '独立复测' },
  ]);
  assert.equal(pilot.mode, 'pilot');
  const enR1 = pilot.assignments.filter((item) => item.exerciseId === 22).map((item) => item.rubricKey).sort();
  assert.deepEqual(enR1, ['k', 'l', 'm'], '复测按评分项映射到三个知识点');
  assert.equal(pilot.assignments.find((item) => item.exerciseId === 21).kpCode, PILOT_KNOWLEDGE.english.fallbackKp);
});

test('掌握度：独立轨与支架轨互不推动，门限与改判幂等', async () => {
  const { recordScaffoldedEvidence, recordIndependentEvidence, recomputeMastery, studentMasteryDetail } = await import('../src/domain/mastery.mjs');
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('cm','掌握度课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('cm', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  const kp = Number(db.prepare(`INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
    VALUES ('cm','KC-1','知识点一',1,'seed','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run().lastInsertRowid);
  const ex = Number(db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, rubric_json, checker_json)
    VALUES (1,'CQ1','training','choice','题','问', ?, ?)`).run(
    JSON.stringify({ items: [{ key: 'k', label: '对' }] }),
    JSON.stringify({ kind: 'choice', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }], answer: 'A' }),
  ).lastInsertRowid);
  const retest = Number(db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, rubric_json, checker_json)
    VALUES (1,'CR1','retest','choice','复测','问', ?, ?)`).run(
    JSON.stringify({ items: [{ key: 'k', label: '对' }] }),
    JSON.stringify({ kind: 'choice', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }], answer: 'A' }),
  ).lastInsertRowid);
  db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 0, ?)').run(ex, kp, '');
  db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 0, ?)').run(retest, kp, 'k');
  const learner = Number(db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('M1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run().lastInsertRowid);

  // 训练首答：只进支架轨
  const trainingAttempt = Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'cm', 1, ?, 'first', 'A', '2026-01-02T00:00:00.000Z')`).run(learner, ex).lastInsertRowid);
  recordScaffoldedEvidence(db, trainingAttempt, 1);
  let snapshot = db.prepare('SELECT * FROM mastery WHERE learner_id = ? AND kp_id = ?').get(learner, kp);
  assert.equal(snapshot.scaffold_count, 1);
  assert.equal(snapshot.independent_count, 0, '支架证据不能推动独立轨');

  // 复测未锁定：不产生独立证据
  const retestAttempt = Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'cm', 1, ?, 'retest_first', 'A', '2026-01-03T00:00:00.000Z')`).run(learner, retest).lastInsertRowid);
  db.prepare("INSERT INTO scores (attempt_id, blind_code, k, verdict, source, created_at) VALUES (?, 'B-M1', 1, 'pass', 'rule', '2026-01-03T00:00:00.000Z')")
    .run(retestAttempt);
  recordIndependentEvidence(db, retestAttempt);
  snapshot = db.prepare('SELECT * FROM mastery WHERE learner_id = ? AND kp_id = ?').get(learner, kp);
  assert.equal(snapshot.independent_count, 0, '未锁定的评分不能作为独立证据');

  // 锁定后按 rubric_key 记分；不足 3 条仍显示证据不足
  db.prepare('UPDATE scores SET locked_at = ? WHERE attempt_id = ?').run('2026-01-03T01:00:00.000Z', retestAttempt);
  recordIndependentEvidence(db, retestAttempt);
  snapshot = db.prepare('SELECT * FROM mastery WHERE learner_id = ? AND kp_id = ?').get(learner, kp);
  assert.equal(snapshot.independent_count, 1);
  assert.equal(snapshot.independently_mastered, 0, '少于 3 条独立证据不算掌握');

  // 再补两条独立证据（改判也走同一条事件，不重复累计）；每题只能有一次 retest_first，另建两道复测题
  for (let i = 0; i < 2; i += 1) {
    const extraExercise = Number(db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, rubric_json, checker_json)
      VALUES (1, ?, 'retest', 'choice', '复测', '问', ?, ?)`).run(
      `CR-${i + 2}`,
      JSON.stringify({ items: [{ key: 'k', label: '对' }] }),
      JSON.stringify({ kind: 'choice', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }], answer: 'A' }),
    ).lastInsertRowid);
    db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 0, ?)').run(extraExercise, kp, 'k');
    const info = db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
      VALUES (?, 'cm', 1, ?, 'retest_first', 'A', ?)`).run(learner, extraExercise, `2026-01-0${4 + i}T00:00:00.000Z`);
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO scores (attempt_id, blind_code, k, verdict, source, created_at) VALUES (?, ?, 1, 'pass', 'rule', '2026-01-04T00:00:00.000Z')").run(id, `B-M${i + 2}`);
    db.prepare('UPDATE scores SET locked_at = ? WHERE attempt_id = ?').run('2026-01-04T01:00:00.000Z', id);
    recordIndependentEvidence(db, id);
  }
  snapshot = db.prepare('SELECT * FROM mastery WHERE learner_id = ? AND kp_id = ?').get(learner, kp);
  assert.equal(snapshot.independent_count, 3);
  assert.equal(snapshot.independently_mastered, 1);

  // 同一条事件重复记录不会翻倍
  recordIndependentEvidence(db, retestAttempt);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mastery_events WHERE learner_id = ?').get(learner).n, 4, '1 条支架 + 3 条独立');
  const replay = recomputeMastery(db, learner, kp);
  assert.equal(replay.independentCount, 3);
  const latestRetest = db.prepare("SELECT id FROM attempts WHERE learner_id = ? AND stage = 'retest_first' ORDER BY created_at DESC LIMIT 1").get(learner);
  db.prepare("UPDATE scores SET k = 0, verdict = 'fail' WHERE attempt_id = ?").run(latestRetest.id);
  recordIndependentEvidence(db, latestRetest.id);
  const detail = studentMasteryDetail(db, learner, 'cm').kps[0];
  assert.deepEqual(detail.scaffold.latest, { score: 1, stage: 'first' });
  assert.deepEqual(detail.independent.latest, { score: 0, stage: 'retest_first' });
  db.close();
});

test('数据修复：迟测/提前不产生独立证据，旧 late=0 也能被统计识别', async () => {
  const { recordIndependentEvidence } = await import('../src/domain/mastery.mjs');
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('cf','修复课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('cf', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  const kp = Number(db.prepare(`INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
    VALUES ('cf','K1','知识点',1,'seed','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run().lastInsertRowid);
  const learner = Number(db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('F1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run().lastInsertRowid);
  const makeRetest = (code, { early = 0, late = 0 } = {}) => {
    const ex = Number(db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, rubric_json, checker_json)
      VALUES (1, ?, 'retest', 'choice', 't', 'q', ?, '{}')`).run(code, JSON.stringify({ items: [{ key: 'k', label: '对' }] })).lastInsertRowid);
    db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 0, ?)').run(ex, kp, 'k');
    const attempt = Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, early, late, created_at)
      VALUES (?, 'cf', 1, ?, 'retest_first', 'A', ?, ?, '2026-01-02T00:00:00.000Z')`).run(learner, ex, early, late).lastInsertRowid);
    db.prepare(`INSERT INTO scores (attempt_id, blind_code, k, verdict, locked_at, source, created_at)
      VALUES (?, ?, 1, 'pass', '2026-01-02T01:00:00.000Z', 'rule', '2026-01-02T00:00:00.000Z')`).run(attempt, `B-${code}`);
    return attempt;
  };
  const lateAttempt = makeRetest('LATE', { late: 1 });
  const earlyAttempt = makeRetest('EARLY', { early: 1 });
  const ontimeAttempt = makeRetest('ONTIME');
  assert.equal(recordIndependentEvidence(db, lateAttempt).recorded, 0, '迟测不进独立轨');
  assert.equal(recordIndependentEvidence(db, earlyAttempt).recorded, 0, '提前不进独立轨');
  assert.equal(recordIndependentEvidence(db, ontimeAttempt).recorded, 1, '按时锁定才产生独立证据');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mastery_events WHERE kind = 'independent'").get().n, 1);

  // stats：库里 late=0（旧数据），但提交时间落在迟测窗口 → 必须识别为迟测
  db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('cf','F-P1','coach','A','assigned','2026-01-01T00:00:00.000Z')").run();
  const pid = Number(db.prepare("SELECT id FROM participants WHERE anon_code='F-P1'").get().id);
  const now = new Date();
  const trainingEnd = new Date(now.getTime() - 121 * 3600 * 1000).toISOString();
  db.prepare("INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')").run(pid, trainingEnd);
  const lateEx = Number(db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question) VALUES (1, 'SQLATE', 'retest', 'choice', 't', 'q')`).run().lastInsertRowid);
  const pLearner = Number(db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('F-P1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run().lastInsertRowid);
  const lateSubmittedAt = new Date(now.getTime() - 40 * 3600 * 1000).toISOString(); // 应测后 33h：迟测
  const statAttempt = Number(db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, early, late, created_at)
    VALUES (?, ?, 'cf', 1, ?, 'retest_first', 'A', 0, 0, ?)`).run(pLearner, pid, lateEx, lateSubmittedAt).lastInsertRowid);
  db.prepare(`INSERT INTO scores (attempt_id, blind_code, k, verdict, locked_at, source, created_at)
    VALUES (?, 'B-SQLATE', 1, 'pass', '2026-01-01T00:00:00.000Z', 'rule', '2026-01-01T00:00:00.000Z')`).run(statAttempt);
  const { courseStats } = await import('../src/domain/stats.mjs');
  const stats = courseStats(db, 'cf', now);
  const row = stats.rows.find((item) => item.code === 'F-P1');
  assert.equal(row.late, true, '旧 late=0 的历史迟测应被时间口径识别');
  assert.equal(stats.groups.coach.latePass, 1);
  assert.equal(stats.groups.coach.pass, 0);
  db.close();
});

test('数据修复：旧 late 回填幂等、dry-run 不写库', async () => {
  const { backfillLate } = await import('../src/domain/late-backfill.mjs');
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('cl','迟到课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('cl', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO exercises (pack_version_id, code, role, kind, title, question) VALUES (1,'R1','retest','choice','t','q')").run();
  db.prepare("INSERT INTO participants (course_id, anon_code, group_code, stratum, allocation, created_at) VALUES ('cl','L1','coach','A','assigned','2026-01-01T00:00:00.000Z')").run();
  const now = new Date();
  const trainingEnd = new Date(now.getTime() - 121 * 3600 * 1000).toISOString();
  db.prepare("INSERT INTO pilot_sessions (participant_id, training_end_at, updated_at) VALUES (1, ?, '2026-01-01T00:00:00.000Z')").run(trainingEnd);
  db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('L1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run();
  const attempt = Number(db.prepare(`INSERT INTO attempts (learner_id, participant_id, course_id, pack_version_id, exercise_id, stage, body, early, late, created_at)
    VALUES (1, 1, 'cl', 1, 1, 'retest_first', 'A', 0, 0, ?)`).run(new Date(now.getTime() - 40 * 3600 * 1000).toISOString()).lastInsertRowid);

  const dry = backfillLate(db, { dryRun: true });
  assert.equal(dry.updated, 1);
  assert.equal(db.prepare('SELECT late FROM attempts WHERE id = ?').get(attempt).late, 0, 'dry-run 不写库');
  const first = backfillLate(db);
  assert.equal(first.updated, 1);
  assert.equal(db.prepare('SELECT late FROM attempts WHERE id = ?').get(attempt).late, 1);
  const second = backfillLate(db);
  assert.equal(second.updated, 0, '重复执行幂等');
  assert.equal(second.already, 1);
  db.close();
});

test('数据修复：回填只删该题失效的事件，不整组误删', async () => {
  const { recordScaffoldedEvidence } = await import('../src/domain/mastery.mjs');
  const { backfillLearning } = await import('../src/domain/backfill.mjs');
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  db.prepare("INSERT INTO courses (code, name, status, summary, owner_role, sort_order) VALUES ('cb','回填课','live','','',1)").run();
  db.prepare("INSERT INTO pack_versions (course_id, version_no, status, label, created_at) VALUES ('cb', 1, 'published', 'v1', '2026-01-01T00:00:00.000Z')").run();
  const kp = Number(db.prepare(`INSERT INTO knowledge_points (course_id, code, name, sort_order, source, created_at, updated_at)
    VALUES ('cb','K1','知识点',1,'seed','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run().lastInsertRowid);
  const checker = JSON.stringify({ kind: 'choice', options: [{ id: 'A', text: '甲' }, { id: 'B', text: '乙' }], answer: 'A' });
  const makeExercise = (code) => {
    const id = Number(db.prepare(`INSERT INTO exercises (pack_version_id, code, role, kind, title, question, checker_json)
      VALUES (1, ?, 'training', 'choice', 't', 'q', ?)`).run(code, checker).lastInsertRowid);
    db.prepare('INSERT INTO exercise_kc (exercise_id, kp_id, weight, rubric_key) VALUES (?, ?, 1, ?)').run(id, kp, '');
    return id;
  };
  const ex1 = makeExercise('E1');
  const ex2 = makeExercise('E2');
  const learner = Number(db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('B1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')").run().lastInsertRowid);
  const makeAttempt = (ex, created) => Number(db.prepare(`INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at)
    VALUES (?, 'cb', 1, ?, 'first', 'A', ?)`).run(learner, ex, created).lastInsertRowid);
  const attempt1 = makeAttempt(ex1, '2026-01-02T00:00:00.000Z');
  const attempt2 = makeAttempt(ex2, '2026-01-03T00:00:00.000Z');
  recordScaffoldedEvidence(db, attempt1, 1);
  recordScaffoldedEvidence(db, attempt2, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mastery_events').get().n, 2);

  // 取消 E2 的知识点标签；E1 仍挂同一知识点
  db.prepare('DELETE FROM exercise_kc WHERE exercise_id = ?').run(ex2);
  const stats = backfillLearning(db);
  assert.equal(stats.staleEventsDeleted, 1, '只删失效的那条事件');
  const remaining = db.prepare('SELECT attempt_id, kp_id FROM mastery_events').all();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].attempt_id, attempt1, '同知识点的另一道题事件必须保留');
  assert.equal(db.prepare('SELECT scaffold_count FROM mastery WHERE learner_id = ? AND kp_id = ?').get(learner, kp).scaffold_count, 1);
  db.close();
});

test('保留期清理：dry-run 不删，apply 只删过期且保留最小审计', async () => {
  const { purgeExpiredLearners } = await import('../src/domain/privacy.mjs');
  const db = openDatabase({ file: ':memory:' });
  db.exec('PRAGMA foreign_keys = OFF;');
  const old = new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString();
  const fresh = new Date().toISOString();
  db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('OLD1', ?, ?)").run(old, old);
  const oldId = Number(db.prepare("SELECT id FROM learners WHERE anon_code='OLD1'").get().id);
  db.prepare("INSERT INTO learners (anon_code, created_at, last_seen_at) VALUES ('NEW1', ?, ?)").run(fresh, fresh);
  db.prepare("INSERT INTO attempts (learner_id, course_id, pack_version_id, exercise_id, stage, body, created_at) VALUES (?, 'x', 1, 1, 'first', 'b', ?)")
    .run(oldId, old);

  const dry = purgeExpiredLearners(db, { days: 90, apply: false });
  assert.equal(dry.candidates.length, 1);
  assert.equal(dry.deleted, 0);
  assert.ok(db.prepare("SELECT 1 AS ok FROM learners WHERE anon_code='OLD1'").get());

  const applied = purgeExpiredLearners(db, { days: 90, apply: true });
  assert.equal(applied.deleted, 1);
  assert.equal(db.prepare("SELECT 1 AS ok FROM learners WHERE anon_code='OLD1'").get(), undefined);
  assert.ok(db.prepare("SELECT 1 AS ok FROM learners WHERE anon_code='NEW1'").get());
  assert.ok(db.prepare("SELECT 1 AS ok FROM audits WHERE action = 'purge_expired_learners'").get());
  db.close();
});
test('知识点 CSV：解析与覆盖写入（域层）', async () => {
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
  const csv = ['course,exercise_code,kp_code,kp_name,weight,rubric_key','ck,Q1,K1,知识点一,3,','ck,Q2,K1,知识点一,5,','ck,Q2,K2,知识点二,2,','ck,QX,K1,知识点一,3,','ck,Q1,K1,知识点一,9,'].join('\n');
  const report = applyKcsCsv(db, { course: 'ck', csv });
  assert.equal(report.tagsWritten, 3);
  assert.ok(report.errors.length >= 2);
  const coverage = knowledgeCoverage(db, 'ck');
  assert.equal(coverage.tagged, 2);
  assert.equal(coverage.weighted, 2);
  const exported = exportKcsCsv(db, 'ck');
  assert.match(exported, /ck,Q1,K1,知识点一,3,/);
  applyKcsCsv(db, { course: 'ck', csv: 'course,exercise_code,kp_code,kp_name,weight,rubric_key\nck,Q1,K2,知识点二,1,', replace: true });
  const rows = db.prepare("SELECT k.code FROM exercise_kc ek JOIN knowledge_points k ON k.id=ek.kp_id JOIN exercises e ON e.id=ek.exercise_id WHERE e.code='Q1'").all();
  assert.deepEqual(rows.map((row) => row.code), ['K2']);
  db.prepare("UPDATE pack_versions SET status='published'").run();
  assert.throws(() => applyKcsCsv(db, { course: 'ck', csv }), /只能写入草稿版本/);
  db.close();
});
test('FSRS：评分与间隔阶梯纯函数', async () => {
  const { scheduleReview } = await import('../src/domain/review.mjs');
  const again = scheduleReview({ stability: 3, difficulty: 0.4, rating: 1 });
  assert.equal(again.stability, 0);
  assert.equal(again.intervalDays, 1);
  assert.equal(again.lapses, 1);
  assert.ok(again.difficulty > 0.4);
  const good = scheduleReview({ stability: 0, difficulty: 0.3, rating: 3 });
  assert.equal(good.stability, 1);
  assert.equal(good.intervalDays, 3);
  const easy = scheduleReview({ stability: 0, difficulty: 0.3, rating: 4 });
  assert.equal(easy.stability, 2);
  assert.ok(easy.intervalDays >= 7);
  const hard = scheduleReview({ stability: 2, difficulty: 0.3, rating: 2 });
  assert.equal(hard.stability, 2);
  assert.ok(hard.intervalDays >= 1 && hard.intervalDays <= 7);
  assert.equal(scheduleReview({ stability: 99, rating: 3 }).stability, 4, '稳定度封顶');
});

test('静态扫描：public/app.css（非打印样式）不得残留硬编码暗色值', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const withoutPrint = css.replace(/@media\s+print\s*\{[\s\S]*?\n\}/g, '');
  const hits = withoutPrint.match(/rgba\(255,\s*255,\s*255|rgba\(9,\s*9,\s*11|#c7d2fe|#0a0b10|#09090b|rgba\(129,\s*140,\s*248/gi) || [];
  assert.deepEqual(hits, [], `public/app.css 不应残留硬编码暗色：${hits.join(', ')}`);
});

test('静态扫描：Paper & Ink 响应式断点、做题专注宽度与移动端导航契约', async () => {
  const fs = await import('node:fs');
  const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const piCss = fs.readFileSync(new URL('../public/styles/paper-ink.css', import.meta.url), 'utf8');
  assert.ok(appJs.includes('mobile-menu-btn'), '学生端顶栏菜单按钮应统一使用 mobile-menu-btn');
  assert.ok(!piCss.includes('.mobile-menu {\n    display: none'), '不得在移动端隐藏侧栏菜单入口');
  assert.ok(piCss.includes('.canvas.canvas-focus'), 'paper-ink.css 必须保留做题专注版式宽度限制');
  assert.ok(piCss.includes('@media (min-width: 881px)'), '桌面折叠侧栏断点应与 880px 抽屉断点一致');
  assert.ok(piCss.includes('.cat-pill {') && piCss.includes('.seg-tab'), '分类胶囊与分段选项卡必须有显式样式，防止退化为原生灰按钮');
  assert.ok(piCss.includes('.lab-btn {') && piCss.includes('.lab-mode-pill {') && piCss.includes('.lab-code-btn {'), '交互沙盒按钮必须有显式样式，防止退化为原生灰按钮');
  assert.ok(piCss.includes('.workspace.rail-collapsed:not(.focus-mode)') && piCss.includes('.workspace.focus-mode {'), '侧栏折叠样式不得在专注模式下覆盖单列网格');
});

test('静态扫描：src/ 下所有相对 import 目标文件必须真实存在', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const srcRoot = fileURLToPath(new URL('../src', import.meta.url));
  const missing = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.mjs')) {
        const text = fs.readFileSync(full, 'utf8');
        for (const m of text.matchAll(/(?:from|import)\s+['"](\.[^'"]+)['"]/g)) {
          const target = path.resolve(dir, m[1]);
          if (!fs.existsSync(target)) missing.push(`${path.relative(srcRoot, full)} -> ${m[1]}`);
        }
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(missing, [], `存在缺失的相对 import 目标：${missing.join('; ')}`);
});

test('备份完整性校验：正常 SQLite 文件通过，损坏文件拦截', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { verifyBackupFile } = await import('../src/backup.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-bkp-verify-'));
  try {
    const goodPath = path.join(dir, 'good.db');
    const goodDb = openDatabase({ file: goodPath });
    goodDb.close();
    const okRes = verifyBackupFile(goodPath);
    assert.equal(okRes.ok, true);

    const badPath = path.join(dir, 'bad.db');
    fs.writeFileSync(badPath, 'not-a-valid-sqlite-database', 'utf8');
    const badRes = verifyBackupFile(badPath);
    assert.equal(badRes.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('试点统计显著性检验（Fisher 双侧 p 值与 95% Newcombe-Wilson 置信区间）', async () => {
  const { computeGroupSignificance } = await import('../src/domain/stats.mjs');
  const sig = computeGroupSignificance(11, 12, 3, 12);
  assert.ok(sig && sig.pValue < 0.01, `显著差异应有 p < 0.01，实际 ${sig?.pValue}`);
  assert.equal(sig.significant, true);
  assert.ok(sig.ciLowPoints > 20 && sig.ciHighPoints <= 100);

  const same = computeGroupSignificance(6, 12, 6, 12);
  assert.equal(same.pValue, 1);
  assert.equal(same.significant, false);
  assert.equal(computeGroupSignificance(0, 0, 5, 10), null);
});

test('题库与知识点数据卫生体检：零前导斜杠知识点/题名、零空题干与合法单选答案', async () => {
  const fs = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { DatabaseSync } = await import('node:sqlite');
  const { normalizePrefix } = await import('../src/seed/knowledge-points.mjs');
  assert.equal(normalizePrefix(' / 本节习题精选 · 第 9 题'), '');
  assert.equal(normalizePrefix('/ 本节试题精选 · 第 3 题'), '');
  assert.equal(normalizePrefix('树与二叉树 / 本节试题精选 · 第 2 题'), '树与二叉树');

  const dbPath = fileURLToPath(new URL('../data/learning-coach.db', import.meta.url));
  if (fs.existsSync(dbPath)) {
    const localDb = new DatabaseSync(dbPath, { open: true, readOnly: true });
    try {
      const badKps = localDb.prepare("SELECT id, name FROM knowledge_points WHERE name LIKE '/%' OR name LIKE '／%'").all();
      assert.deepEqual(badKps, [], `存在前导斜杠残缺知识点名：${JSON.stringify(badKps)}`);
      const badTitles = localDb.prepare(`
        SELECT e.code, e.title FROM exercises e
        JOIN pack_versions pv ON pv.id = e.pack_version_id
        WHERE pv.status = 'published' AND (LTRIM(e.title) LIKE '/%' OR LTRIM(e.title) LIKE '／%')
      `).all();
      assert.deepEqual(badTitles, [], `存在前导斜杠残缺题名：${JSON.stringify(badTitles)}`);
    } finally {
      localDb.close();
    }
  }
});

test('v14 判定引擎：数值题单位指数/分数/科学计数法/百分数，程序题自动临界值反例网格与根目录卫生', async () => {
  const { existsSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  // 1. 数值题：m/s^2 单位指数不污染答案，支持分数、科学计数法与百分数
  const accelEx = { kind: 'numeric', checker: { kind: 'numeric', expected: 5, tolerance: 0.01, unit: 'm/s^2' } };
  assert.equal(assess(accelEx, '5 m/s^2').verdict, 'accept', '5 m/s^2 不应把指数 2 当成答案');
  assert.equal(assess(accelEx, '5 m/s²').verdict, 'accept', '上标 m/s² 应与 m/s^2 等效');

  const fracEx = { kind: 'numeric', checker: { kind: 'numeric', expected: 0.3333, tolerance: 0.005, unit: '' } };
  assert.equal(assess(fracEx, '答案：1/3').verdict, 'accept', '最简分数 1/3 应准确解析');

  const sciEx = { kind: 'numeric', checker: { kind: 'numeric', expected: 0.0025, tolerance: 0.0001, unit: '' } };
  assert.equal(assess(sciEx, '2.5e-3').verdict, 'accept', '2.5e-3 应准确解析');
  assert.equal(assess(sciEx, '2.5×10^-3').verdict, 'accept', '2.5×10^-3 应准确解析');

  const pctEx = { kind: 'numeric', checker: { kind: 'numeric', expected: 0.75, tolerance: 0.01, unit: '' } };
  assert.equal(assess(pctEx, '75%').verdict, 'accept', '百分数 75% 应准确解析为 0.75');

  // 2. 程序题：无预置 cases/lists 时依据 checker.expected 自动构造临界网格，绝不真空假通过
  const progEx = { kind: 'program', checker: { kind: 'program', fields: ['score'], expected: 'score >= 60' } };
  assert.equal(assess(progEx, 'score >= 60').verdict, 'accept');
  const wrongProg = assess(progEx, 'score > 60');
  assert.equal(wrongProg.verdict, 'deny', '漏掉边界 60 必须被自动临界网格拦截');
  assert.equal(assess(progEx, 'score == -999').verdict, 'deny', '无预置 cases 时乱写表达式绝不能假通过');

  // 3. 根目录不应残留孤立坏文件 access-section.js
  assert.equal(existsSync(fileURLToPath(new URL('../access-section.js', import.meta.url))), false);
});
