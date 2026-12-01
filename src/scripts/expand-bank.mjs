// 开源学术题库扩充脚本：从 MIT/Apache 公开评测集（CMMLU / AGIEval）拉取大学学科选择题，
// 经过严格结构与去重校验后，安全追加到 9 门薄弱基础课的当前已发布题包中（不破坏已有题目与知识点标签），
// 同时为每门课补齐多道 48h 独立留存测验题（role='retest'）。
//
// 用法：npm run expand-bank

import { openDatabase, transaction } from '../db.mjs';
import { seedKnowledge } from '../seed/knowledge-run.mjs';

const CMMLU_MIRRORS = [
  (name) => `https://cdn.jsdelivr.net/gh/haonan-li/CMMLU@master/data/test/${name}.csv`,
  (name) => `https://raw.githubusercontent.com/haonan-li/CMMLU/master/data/test/${name}.csv`,
  (name) => `https://cdn.statically.io/gh/haonan-li/CMMLU@master/data/test/${name}.csv`,
];

const AGIEVAL_MIRRORS = [
  (name) => `https://cdn.jsdelivr.net/gh/ruixiangcui/AGIEval@main/data/v1_1/${name}.jsonl`,
  (name) => `https://raw.githubusercontent.com/ruixiangcui/AGIEval/main/data/v1_1/${name}.jsonl`,
  (name) => `https://cdn.statically.io/gh/ruixiangcui/AGIEval@main/data/v1_1/${name}.jsonl`,
];

async function fetchWithMirrors(mirrors, name) {
  let lastErr = null;
  for (let round = 0; round < 3; round += 1) {
    for (const buildUrl of mirrors) {
      const url = buildUrl(name);
      try {
        const res = await fetch(url, {
          headers: { 'user-agent': 'learning-coach-expander' },
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.text();
      } catch (err) {
        lastErr = err;
      }
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw lastErr || new Error(`Failed to fetch ${name}`);
}

/** RFC 4180 兼容 CSV 解析器（支持引号内逗号与换行） */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  return rows;
}

function cleanText(text) {
  return String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
}

function normKey(text) {
  return cleanText(text).replace(/\s+/g, '').replace(/[，。！？；、,.!?;:："'“”‘’（）()]/g, '').toLowerCase().slice(0, 80);
}

async function loadCmmluSubject(subject, topicLabel) {
  const text = await fetchWithMirrors(CMMLU_MIRRORS, subject);
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const qIdx = header.indexOf('question');
  const aIdx = header.indexOf('a');
  const bIdx = header.indexOf('b');
  const cIdx = header.indexOf('c');
  const dIdx = header.indexOf('d');
  const ansIdx = header.indexOf('answer');
  if (qIdx < 0 || aIdx < 0 || ansIdx < 0) return [];

  const out = [];
  for (const r of rows.slice(1)) {
    const stem = cleanText(r[qIdx]);
    const options = [
      { id: 'A', text: cleanText(r[aIdx]) },
      { id: 'B', text: cleanText(r[bIdx]) },
      { id: 'C', text: cleanText(r[cIdx]) },
      { id: 'D', text: cleanText(r[dIdx]) },
    ];
    const answer = cleanText(r[ansIdx]).toUpperCase().slice(0, 1);
    if (stem.length < 6 || !['A', 'B', 'C', 'D'].includes(answer)) continue;
    if (options.some((o) => !o.text)) continue;
    if (new Set(options.map((o) => o.text)).size !== 4) continue;
    out.push({
      topic: topicLabel,
      stem,
      options,
      answer,
      explain: `正确答案是 ${answer}（${options.find((o) => o.id === answer)?.text}）。建议回看「${topicLabel}」的核心概念与限定条件，核对其他干扰项偏差所在。`,
      source: `CMMLU (${subject}, MIT)`,
    });
  }
  return out;
}

async function loadAgiEvalSubject(subject, topicLabel) {
  const text = await fetchWithMirrors(AGIEVAL_MIRRORS, subject);
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const out = [];
  for (const line of lines) {
    let item;
    try { item = JSON.parse(line); } catch { continue; }
    const passage = cleanText(item.passage || '');
    const question = cleanText(item.question || '');
    const rawOpts = Array.isArray(item.options) ? item.options : [];
    const label = cleanText(item.label || '').toUpperCase().slice(0, 1);
    if (!question || rawOpts.length < 4 || !['A', 'B', 'C', 'D'].includes(label)) continue;
    const options = rawOpts.slice(0, 4).map((opt, idx) => {
      const id = ['A', 'B', 'C', 'D'][idx];
      const stripped = cleanText(String(opt).replace(/^\(?[A-D]\)?[.:：、\s]+/i, ''));
      return { id, text: stripped };
    });
    if (options.some((o) => !o.text)) continue;
    if (new Set(options.map((o) => o.text)).size !== 4) continue;
    const stem = passage ? `${passage.slice(0, 900)}\n\nQuestion: ${question}` : question;
    if (stem.length < 10) continue;
    out.push({
      topic: topicLabel,
      stem,
      options,
      answer: label,
      explain: `正确选项为 ${label}（${options.find((o) => o.id === label)?.text}）。核对题干或材料中的关键证据句，排除与原文范围不符的干扰项。`,
      source: `AGIEval (${subject}, MIT)`,
    });
  }
  return out;
}

const EXPANSION_PLAN = [
  {
    course: 'english',
    prefix: 'EN-EX',
    targetAdd: 180,
    retestAdd: 6,
    sources: [
      { kind: 'agieval', name: 'sat-en-without-passage', topic: '英文阅读与推理', limit: 90 },
      { kind: 'agieval', name: 'logiqa-en', topic: '英文逻辑辨析', limit: 110 },
    ],
  },
  {
    course: 'programming',
    prefix: 'PG-EX',
    targetAdd: 220,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'computer_science', topic: '计算机基础与程序', limit: 140 },
      { kind: 'cmmlu', name: 'computer_security', topic: '程序安全与系统逻辑', limit: 80 },
      { kind: 'cmmlu', name: 'machine_learning', topic: '算法与机器学习基础', limit: 60 },
    ],
  },
  {
    course: 'physics',
    prefix: 'PH-EX',
    targetAdd: 200,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'conceptual_physics', topic: '概念物理', limit: 120 },
      { kind: 'cmmlu', name: 'high_school_physics', topic: '力学与电磁基础', limit: 100 },
    ],
  },
  {
    course: 'engineering-physics',
    prefix: 'EP-EX',
    targetAdd: 200,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'electrical_engineering', topic: '电工与电磁应用', limit: 130 },
      { kind: 'cmmlu', name: 'astronomy', topic: '天体力学与光学', limit: 90 },
    ],
  },
  {
    course: 'chemistry',
    prefix: 'CH-EX',
    targetAdd: 190,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'high_school_chemistry', topic: '化学反应与结构', limit: 130 },
      { kind: 'cmmlu', name: 'food_science', topic: '应用化学与物质分析', limit: 80 },
    ],
  },
  {
    course: 'linear-algebra',
    prefix: 'LA-EX',
    targetAdd: 160,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'college_mathematics', topic: '高等代数与矩阵', limit: 105 },
      { kind: 'cmmlu', name: 'high_school_mathematics', topic: '向量与空间解析', limit: 80 },
    ],
  },
  {
    course: 'probability',
    prefix: 'PR-EX',
    targetAdd: 190,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'college_actuarial_science', topic: '概率精算与随机变量', limit: 110 },
      { kind: 'cmmlu', name: 'college_medical_statistics', topic: '数理统计与假设检验', limit: 100 },
    ],
  },
  {
    course: 'academic-writing',
    prefix: 'AW-EX',
    targetAdd: 200,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'logical', topic: '论证与逻辑严密性', limit: 120 },
      { kind: 'cmmlu', name: 'journalism', topic: '新闻与学术规范表达', limit: 100 },
    ],
  },
  {
    course: 'reading',
    prefix: 'RD-EX',
    targetAdd: 220,
    retestAdd: 6,
    sources: [
      { kind: 'cmmlu', name: 'philosophy', topic: '哲学思辨阅读', limit: 90 },
      { kind: 'cmmlu', name: 'sociology', topic: '社会学与证据阅读', limit: 90 },
      { kind: 'cmmlu', name: 'chinese_literature', topic: '人文经典阅读', limit: 80 },
    ],
  },
];

async function run() {
  const db = openDatabase();
  let totalAddedTraining = 0;
  let totalAddedRetest = 0;

  for (const plan of EXPANSION_PLAN) {
    const pack = db.prepare("SELECT * FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(plan.course);
    if (!pack) {
      console.warn(`[skip] ${plan.course} 没有已发布题包`);
      continue;
    }

    const existingRows = db.prepare('SELECT code, material, question, sort_order FROM exercises WHERE pack_version_id = ?').all(pack.id);
    const seenCodes = new Set(existingRows.map((r) => r.code));
    const seenStems = new Set(existingRows.map((r) => normKey(r.material || r.question)));
    let maxOrder = existingRows.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), 0);

    const collected = [];
    for (const src of plan.sources) {
      try {
        const items = src.kind === 'agieval'
          ? await loadAgiEvalSubject(src.name, src.topic)
          : await loadCmmluSubject(src.name, src.topic);
        let picked = 0;
        for (const item of items) {
          if (picked >= src.limit) break;
          const k = normKey(item.stem);
          if (!k || seenStems.has(k)) continue;
          seenStems.add(k);
          collected.push(item);
          picked += 1;
        }
        console.log(`  [${plan.course}] 拉取 ${src.kind}/${src.name} -> 有效 ${picked} 题`);
      } catch (err) {
        console.warn(`  [${plan.course}] 拉取 ${src.kind}/${src.name} 失败：${err.message}`);
      }
    }

    const toInsert = collected.slice(0, plan.targetAdd + plan.retestAdd);
    if (!toInsert.length) continue;

    const retestCount = Math.min(plan.retestAdd, Math.max(1, Math.floor(toInsert.length * 0.05)));
    const trainingItems = toInsert.slice(0, toInsert.length - retestCount);
    const retestItems = toInsert.slice(toInsert.length - retestCount);

    let seq = 1;
    const nextCode = (isRetest) => {
      while (true) {
        const c = `${plan.prefix}${isRetest ? 'R' : ''}-${String(seq).padStart(3, '0')}`;
        seq += 1;
        if (!seenCodes.has(c)) { seenCodes.add(c); return c; }
      }
    };

    transaction(db, (tx) => {
      const insertStmt = tx.prepare(`
        INSERT INTO exercises (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json, insufficient_json, commentary, checker_json, pair_code, sort_order)
        VALUES (?, ?, ?, 'choice', ?, ?, ?, '选择一个最符合题意的选项', ?, ?, '{}', ?, ?, '', ?)
      `);
      const insertOne = (item, role) => {
        maxOrder += 1;
        const code = nextCode(role === 'retest');
        const title = `${item.topic} · ${item.stem.replace(/\s+/g, ' ').slice(0, 26)}`;
        const rubricJson = JSON.stringify({ items: [{ key: 'k', label: '准确辨析并选中正确项' }], note: item.source });
        const hintsJson = JSON.stringify({
          level1: { text: `先回到「${item.topic}」的定义或题干限定词，排除两个明显不符的选项。`, question: '你最先能排除哪一个干扰项？为什么？' },
          level2: { text: '对比剩下两个选项里的关键差异词，回到题意逐项核对。', question: '哪个关键条件直接决定了唯一正确项？' },
        });
        const checkerJson = JSON.stringify({
          kind: 'choice',
          options: item.options,
          answer: item.answer,
          explain: item.explain,
        });
        insertStmt.run(
          pack.id, code, role, title, item.stem, '请选择最符合题意的一项：',
          rubricJson, hintsJson, `${item.explain}\n—— 来源：${item.source}`, checkerJson, maxOrder,
        );
      };

      for (const item of trainingItems) insertOne(item, 'training');
      for (const item of retestItems) insertOne(item, 'retest');
    });

    totalAddedTraining += trainingItems.length;
    totalAddedRetest += retestItems.length;
    console.log(`✔ ${plan.course}: 新增 ${trainingItems.length} 道训练题 + ${retestItems.length} 道 48h 复测题`);
  }

  console.log('\n正在为新增题目自动派生并挂接知识点…');
  seedKnowledge(db, { quiet: false });
  console.log(`\n全部完成：共新增 ${totalAddedTraining} 道训练题 + ${totalAddedRetest} 道 48h 独立复测题！`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
