// 试点课程等效复测内容准备：确保最新版本是草稿，并在草稿里补齐 2 道新复测题。
// 用法：npm run seed-pilot-retest
// 之后：npm run import-kcs -- src/seed/kcs/english.csv --course=english --replace --publish
// 最后：npm run seed-retest-forms

import { openDatabase, transaction, nowIso } from '../db.mjs';
import { createDraftVersionTx, latestPackVersion } from '../domain/packs.mjs';

const RETEST_CONTENT = {
  english: [
    {
      code: 'EN-R2',
      title: '独立复测：自习室 24 小时开放（30 人 / 18 人）',
      material: `STUDY ROOMS — SURVEY (Week 10)\nWe asked 30 students: "Would you use the study rooms if they opened 24 hours a day?"\n18 said yes. 9 said no. 3 were not sure.\nNobody was asked about the library, and nobody was asked about weekend hours.`,
      question: '请独立写两句英文：第一句用调查结果说明情况，第二句向学校提出建议。',
      requirement: '复测期间不提供提示和讲评；只提交你自己的两句。',
      rubric: { items: [{ key: 'k', label: '建议清楚' }, { key: 'l', label: '数据准确' }, { key: 'm', label: '结论范围恰当' }], passAll: true, note: '三项各 1 分，三项全满足计达标；允许不同措辞，由教师盲评。' },
      hints: { level1: { text: '复测期间不提供提示。' }, level2: { text: '复测期间不提供提示。' } },
      insufficient: { ask: '复测期间不提供提示，请直接提交你的作答。', summary: '复测中未提供提示。' },
      commentary: '复测讲评：检查建议清楚、数据准确（18 / 30）、结论范围恰当（不能说成所有学生，也不能说成图书馆）。',
      checker: { kind: 'english', expect: { count: 18, total: 30, label: '30 人中有 18 人愿意使用 24 小时自习室' } },
      pairCode: 'EN-R2',
    },
    {
      code: 'EN-R3',
      title: '独立复测：借用笔记本电脑（40 人 / 24 人）',
      material: `LAPTOP LOANS — SURVEY (Week 11)\nWe asked 40 students: "Would you borrow a laptop from the library for a week?"\n24 said yes. 11 said no. 5 gave no answer.\nStudents were only asked about weekday loans.`,
      question: '请独立写两句英文：第一句用调查结果说明情况，第二句向图书馆提出建议。',
      requirement: '复测期间不提供提示和讲评；只提交你自己的两句。',
      rubric: { items: [{ key: 'k', label: '建议清楚' }, { key: 'l', label: '数据准确' }, { key: 'm', label: '结论范围恰当' }], passAll: true, note: '三项各 1 分，三项全满足计达标；允许不同措辞，由教师盲评。' },
      hints: { level1: { text: '复测期间不提供提示。' }, level2: { text: '复测期间不提供提示。' } },
      insufficient: { ask: '复测期间不提供提示，请直接提交你的作答。', summary: '复测中未提供提示。' },
      commentary: '复测讲评：检查建议清楚、数据准确（24 / 40）、结论范围恰当（只覆盖工作日借阅、不能扩大为周末或长期借阅）。',
      checker: { kind: 'english', expect: { count: 24, total: 40, label: '40 人中有 24 人愿意借一周' } },
      pairCode: 'EN-R3',
    },
  ],
  programming: [
    {
      code: 'PG-R2',
      title: '独立复测：统计年龄不小于 18 岁的人',
      material: '题目：给定一组年龄 age，统计“年龄不小于 18 岁”的人数。\n测试名单：空名单 []、只有 18、17 与 18 与 19、18 与 18（重复临界值）。',
      question: '请写出统计“年龄不小于 18 岁”的条件，提交后系统会按预置名单给出结果。',
      requirement: '只写条件本身；复测期间不提供提示和讲评。',
      rubric: { items: [{ key: 'k', label: '全部预置测试通过' }, { key: 'l', label: '能正确解释临界值' }], passAll: true, note: '所有预置输入通过且学生能解释临界值才达标；临界值解释由教师判断。' },
      hints: { level1: { text: '复测期间不提供提示。' }, level2: { text: '复测期间不提供提示。' } },
      insufficient: { ask: '复测期间不提供提示，请直接提交你的条件。', summary: '复测中未提供提示。' },
      commentary: '复测讲评：检查 age >= 18 是否通过空名单、只有 18、17/18/19 混合、以及 18 与 18 重复四组数据，并能解释 18 计入。',
      checker: {
        kind: 'program', fields: ['age'],
        lists: [
          { label: '空名单', rows: [], expectedCount: 0 },
          { label: '只有 18', rows: [{ age: 18 }], expectedCount: 1 },
          { label: '17、18、19', rows: [{ age: 17 }, { age: 18 }, { age: 19 }], expectedCount: 2 },
          { label: '18、18（重复临界值）', rows: [{ age: 18 }, { age: 18 }], expectedCount: 2 },
        ],
      },
      pairCode: 'PG-R2',
    },
    {
      code: 'PG-R3',
      title: '独立复测：统计及格人数（不低于 60 分）',
      material: '题目：给定一组分数 score，统计“及格（不低于 60 分）”的人数。\n测试名单：空名单 []、只有 60、59 与 60 与 61、60 与 60（重复临界值）。',
      question: '请写出统计“及格（不低于 60 分）”的条件，提交后系统会按预置名单给出结果。',
      requirement: '只写条件本身；复测期间不提供提示和讲评。',
      rubric: { items: [{ key: 'k', label: '全部预置测试通过' }, { key: 'l', label: '能正确解释临界值' }], passAll: true, note: '所有预置输入通过且学生能解释临界值才达标；临界值解释由教师判断。' },
      hints: { level1: { text: '复测期间不提供提示。' }, level2: { text: '复测期间不提供提示。' } },
      insufficient: { ask: '复测期间不提供提示，请直接提交你的条件。', summary: '复测中未提供提示。' },
      commentary: '复测讲评：检查 score >= 60 是否通过空名单、只有 60、59/60/61 混合、以及 60 与 60 重复四组数据，并能解释 60 计入。',
      checker: {
        kind: 'program', fields: ['score'],
        lists: [
          { label: '空名单', rows: [], expectedCount: 0 },
          { label: '只有 60', rows: [{ score: 60 }], expectedCount: 1 },
          { label: '59、60、61', rows: [{ score: 59 }, { score: 60 }, { score: 61 }], expectedCount: 2 },
          { label: '60、60（重复临界值）', rows: [{ score: 60 }, { score: 60 }], expectedCount: 2 },
        ],
      },
      pairCode: 'PG-R3',
    },
  ],
};

const db = openDatabase();
for (const [courseCode, definitions] of Object.entries(RETEST_CONTENT)) {
  let pack = latestPackVersion(db, courseCode);
  if (!pack || pack.status !== 'draft') {
    const created = transaction(db, (tx) => createDraftVersionTx(tx, courseCode, {
      label: '试点内容整理 · 知识点＋等效复测卷',
      createdBy: 'seed-pilot-retest',
    }));
    console.log(`[${courseCode}] 新建草稿 v${created.versionNo}（id=${created.id}）`);
    pack = db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(created.id);
  }
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM exercises WHERE pack_version_id = ?').get(pack.id).n;
  let order = maxSort;
  for (const definition of definitions) {
    const exists = db.prepare('SELECT id FROM exercises WHERE pack_version_id = ? AND code = ?').get(pack.id, definition.code);
    if (exists) { console.log(`[${courseCode}] ${definition.code} 已存在，跳过`); continue; }
    order += 1;
    db.prepare(`INSERT INTO exercises
      (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json,
       insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, ?, 'retest', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(pack.id, definition.code, definition.retestKind || (courseCode === 'english' ? 'english' : 'program'),
        definition.title, definition.material, definition.question, definition.requirement,
        JSON.stringify(definition.rubric), JSON.stringify(definition.hints), JSON.stringify(definition.insufficient),
        definition.commentary, JSON.stringify(definition.checker), definition.pairCode, order);
    console.log(`[${courseCode}] 新增复测题 ${definition.code}`);
  }
  console.log(`[${courseCode}] 草稿 v${pack.version_no} 就绪；下一步导入知识点 CSV 并发布。`);
}
db.close();
