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
  const trainingEnd = new Date(now.getTime() - 72 * 3600 * 1000).toISOString();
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
      .run(Number(learner.lastInsertRowid), pid, packId, exerciseId, new Date(now.getTime() - 10 * 3600 * 1000).toISOString());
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
