// 题库抓取：npm run scrape -- <source> [--limit N]
// 支持两种来源：结构化 JSON，以及人写的 Markdown 题库（题干 / A-D 选项 / 答案 / 解析）。
// 每条都记录来源与许可，输出成可直接 import 的 JSON。

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../config.mjs';

const RAW_BASE = 'https://raw.githubusercontent.com/tianxingleo/dlut-nihongo-quiz/HEAD/';
const REPO = 'https://github.com/tianxingleo/dlut-nihongo-quiz';
const LICENSE = 'Apache-2.0（仓库的代码与整理数据）；原始试卷版权归命题单位/任课教师，仅用于本地演示，二次分发需自行取得授权';

const SOURCES = {
  japanese: {
    course: 'japanese',
    prefix: 'JP',
    label: '抓取 · 日语题库（期中/期末卷 + 语法与汉字词汇）',
    minOptions: 4,
    parts: [
      { path: 'data/raw/jp1-mid24/reviewed-questions.json', kind: 'json-mcq' },
      { path: 'data/raw/japanese3/classroom-tests/语法题整理.md', kind: 'md' },
      { path: 'data/raw/日语期末复习题目答案解析_题目选项在上版.md', kind: 'md' },
      { path: 'data/raw/日语汉字单词选择题-第26-28课.md', kind: 'md' },
      { path: 'data/raw/日语汉字单词选择题-第28-31课.md', kind: 'md' },
      { path: 'data/raw/日语汉字单词选择题-第32-36课.md', kind: 'md' },
      { path: 'data/raw/japanese/2024年日语期末试卷_整理版.md', kind: 'md' },
    ],
  },
  computer: {
    course: 'computer-organization',
    prefix: 'CO',
    label: '抓取 · 计算机组成题库',
    parts: [{ path: 'data/raw/computer-organization/computer-midterms.json', kind: 'json-mcq' }],
  },
  calculus: {
    course: 'calculus',
    prefix: 'MA',
    label: '抓取 · 高数期中卷与练习题库',
    parts: [
      { path: 'data/raw/calculus-midterms/reviewed-papers.json', kind: 'json-mcq', flattenPapers: true },
      { path: 'data/raw/math-1/math-1.md', kind: 'md' },
      { path: 'data/raw/math-2/math-2.md', kind: 'md' },
    ],
  },
  military: {
    course: 'military',
    prefix: 'MT',
    label: '抓取 · 军事理论题库（综合单选）',
    parts: [
      { path: 'data/raw/military/new_questions/军理题库_新单选题.md', kind: 'md' },
      { path: 'data/raw/military/军理题库_整理版.md', kind: 'md' },
    ],
  },
  history: {
    course: 'history',
    prefix: 'HS',
    label: '抓取 · 中国近现代史纲要题库（多套合集）',
    parts: [
      { path: 'data/raw/history/1-大工题库（分章节）.md', kind: 'md' },
      { path: 'data/raw/history/2-纲要分章题库.md', kind: 'md' },
      { path: 'data/raw/history/3-四套机考题.md', kind: 'md' },
      { path: 'data/raw/history/4-近代史习题集.md', kind: 'md' },
    ],
  },
};

const sourceName = process.argv[2];
const limitIndex = process.argv.indexOf('--limit');
const limit = limitIndex > -1 ? Number(process.argv[limitIndex + 1]) : 600;

/* ---------------- 408 真题：一个文件四个科目 ---------------- */

const BOOK_MAP = {
  数据结构: { course: 'data-structures', prefix: 'DS' },
  计算机组成原理: { course: 'computer-organization', prefix: 'CO' },
  操作系统: { course: 'operating-systems', prefix: 'OS' },
  计算机网络: { course: 'computer-networks', prefix: 'CN' },
};

async function fetch408() {
  const owner = 'lij768423-svg';
  const repo = '408-quiz';
  const mirrors = [
    `https://raw.githubusercontent.com/${owner}/${repo}/main/data.json`,
    `https://cdn.jsdelivr.net/gh/${owner}/${repo}@main/data.json`,
    `https://cdn.statically.io/gh/${owner}/${repo}/main/data.json`,
  ];
  let lastError = null;
  for (let round = 0; round < 3; round += 1) {
    for (const url of mirrors) {
      try {
        const response = await fetch(url, { headers: { 'user-agent': 'learning-coach-scraper' }, signal: AbortSignal.timeout(120000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return JSON.parse(await response.text());
      } catch (error) {
        lastError = error;
      }
    }
    if (round < 2) await new Promise((r) => setTimeout(r, 2000));
  }
  throw lastError;
}

async function scrape408() {
  console.log('抓取 408 真题库（约 2.9 MB）…');
  const raw = await fetch408();
  console.log(`  total=${raw.total}  stats=${JSON.stringify(raw.stats)}`);

  const groups = new Map();
  for (const q of raw.questions) {
    if (q.type !== 'single_choice') continue;
    const options = Object.entries(q.options || {}).map(([key, text]) => ({ id: key, text: clean(text) }));
    const answer = Array.isArray(q.answer) ? String(q.answer[0]) : String(q.answer || '');
    if (options.length < 2 || !options.some((o) => o.id === answer)) continue;
    const mapped = BOOK_MAP[q.book];
    if (!mapped) continue;
    if (!groups.has(q.book)) groups.set(q.book, []);
    groups.get(q.book).push({ q, options, answer, mapped });
  }

  const outDir = resolve(ROOT, 'data', 'scraped');
  mkdirSync(outDir, { recursive: true });
  const summary = [];

  for (const [book, items] of groups) {
    const { course, prefix } = BOOK_MAP[book];
    const exercises = items.slice(0, limit).map((item, i) => {
      const ex = makeChoice({
        prefix,
        index: i + 1,
        stem: clean(item.q.question),
        options: item.options,
        answer: item.answer,
        explanation: clean(item.q.explanation),
        groupTitle: `${item.q.chapter_title || ''}${item.q.section_title ? ` / ${item.q.section_title}` : ''}`,
        number: item.q.num || i + 1,
      });
      ex.commentary = `${ex.commentary ? `${ex.commentary}\n` : ''}—— 来源：https://github.com/lij768423-svg/408-quiz · ISC 许可；题目为公开统考真题，答案与解析由该仓库整理`;
      return ex;
    });

    // 最后一道作为独立复测
    if (exercises.length > 3) {
      const retest = exercises.splice(exercises.length - 1, 1)[0];
      retest.role = 'retest';
      retest.code = `${prefix}-R01`;
      exercises.push(retest);
    }

    const payload = {
      course,
      label: `抓取 · ${book} 408 真题（草稿）`,
      note: '来源 https://github.com/lij768423-svg/408-quiz · ISC 许可 · 统考真题',
      exercises,
    };
    const slug = { 数据结构: 'ds', 计算机组成原理: 'co', 操作系统: 'os', 计算机网络: 'cn' }[book];
    const file = resolve(outDir, `408-${slug}.json`);
    writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
    summary.push({ book, course, count: exercises.length, file });
  }

  console.log('');
  for (const row of summary) {
    console.log(`  ${String(row.book).padEnd(10)} ${String(row.count).padStart(4)} 题  → ${row.course}`);
  }
  console.log(`合计 ${summary.reduce((a, r) => a + r.count, 0)} 题，输出到 data/scraped/408-*.json`);
}

if (sourceName === '408') {
  await scrape408();
  process.exit(0);
}

if (!sourceName || !SOURCES[sourceName]) {
  console.error('用法：npm run scrape -- <source> [--limit N]');
  console.error(`可用 source：${Object.keys(SOURCES).join('、')}`);
  process.exit(1);
}

const source = SOURCES[sourceName];

function clean(text) {
  return String(text ?? '')
    .replace(/<u>(.*?)<\/u>/g, '【$1】')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\*\*/g, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/* ---------------- JSON 结构化题库 ---------------- */

function fromJsonMcq(raw, index, prefix) {
  const options = Array.isArray(raw.options)
    ? raw.options.map((o) => ({ id: String(o.key), text: clean(o.text) }))
    : [];
  const answer = String(raw.answerKey || '').trim();
  if (options.length >= 2 && options.some((o) => o.id === answer)) {
    return makeChoice({
      prefix,
      index,
      stem: clean(raw.stem),
      options,
      answer,
      explanation: clean(raw.explanation),
      groupTitle: clean(raw.groupTitle || ''),
      number: raw.numberInGroup ?? raw.number ?? index,
      sourcePath: null,
    });
  }
  if (raw.answerText) {
    return makeOpen({
      prefix,
      index,
      stem: clean(raw.stem),
      answerText: clean(raw.answerText),
      explanation: clean(raw.explanation),
      number: raw.number ?? index,
    });
  }
  return null;
}

/* ---------------- Markdown 题库 ---------------- */

const HEADER_PATTERNS = [
  /^###\s*\d+\s*[.、．]/,          // ### 1. xxx
  /^\*\*\d+\s*[.、．]/,            // **1. xxx**
  /^##\s*语法第\s*\d+\s*题/,       // ## 语法第 1 题（…）
  /^##\s*\d+\s*[.、．]/,           // ## 1. xxx
];
const SECTION_PATTERN = /^##\s*[一二三四五六七八九十]+\s*[、.]/;

function looksLikeHeader(line) {
  return HEADER_PATTERNS.some((re) => re.test(line));
}

function splitOptionLines(text) {
  // 一行里塞了 A. …　B. …　C. …　D. … 的情况（全角空格分隔）
  const normalized = String(text).replace(/\*\*/g, '').replace(/^\s*选项\s*[：:]\s*/, '');
  const inline = normalized.split(/[\u3000]+/).filter(Boolean);
  const options = [];
  for (const chunk of inline) {
    const m = /^([A-D])\s*[.、．)）]\s*(.+)$/.exec(chunk.trim());
    if (m) options.push({ id: m[1], text: clean(m[2]) });
  }
  return options;
}

function parseMarkdown(text, prefix) {
  const lines = String(text).split('\n');
  const blocks = [];
  let current = null;
  let section = '';

  for (const line of lines) {
    if (SECTION_PATTERN.test(line)) {
      section = clean(line.replace(/^#+\s*/, ''));
      continue;
    }
    if (looksLikeHeader(line)) {
      if (current) blocks.push(current);
      current = { header: clean(line.replace(/^#+\s*/, '')), lines: [], section };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) blocks.push(current);

  const out = [];
  let index = 0;
  for (const block of blocks) {
    index += 1;
    const body = block.lines.join('\n');
    const answerMatch = /答案\**\s*[：:]\s*\**\s*([A-D])/.exec(body);
    const explainMatch = /解析\**\s*[：:]\s*\**\s*([\s\S]*)$/.exec(body);
    if (!answerMatch) continue;

    // 题干：去掉编号与选项、答案、解析之后的第一段
    let stemPart = block.header.replace(/^\d+\s*[.、．]\s*/, '');
    let stemBody = body;
    const optKeyword = stemBody.search(/\**选项\**\s*[：:]/);
    if (optKeyword >= 0) stemBody = stemBody.slice(0, optKeyword);
    else stemBody = stemBody.split(/\n\s*(?=[A-D]\s*[.、．)）])/)[0];
    const firstChunk = stemBody.split(/答案|解析/)[0];
    stemPart = clean(`${stemPart} ${firstChunk}`)
      .replace(/^语法第\s*\d+\s*题（[^）]*）/, '')
      .replace(/^\s*题干\s*[：:]\s*/, '')
      .trim();
    if (stemPart.length < 4) continue;

    // 选项：优先逐行，其次内联
    let options = [];
    for (const line of body.split('\n')) {
      const m = /^\s*\**\s*([A-D])\s*[.、．)）]\s*(.+)$/.exec(line);
      if (m) options.push({ id: m[1], text: clean(m[2]) });
    }
    if (options.length < 2) {
      const optLine = body.split('\n').find((l) => /^\s*\**选项/.test(l));
      if (optLine) options = splitOptionLines(optLine.replace(/^\s*\**选项\**\s*[：:]\s*/, ''));
      else {
        const anyLine = body.split('\n').find((l) => /^\s*A\s*[.、．]/.test(l));
        if (anyLine) options = splitOptionLines(anyLine);
      }
    }
    // 去重并保持顺序
    const seen = new Set();
    options = options.filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)));

    const answer = answerMatch[1];
    if (options.length < 2 || !options.some((o) => o.id === answer)) continue;

    out.push(makeChoice({
      prefix,
      index: out.length + 1,
      stem: stemPart,
      options,
      answer,
      explanation: explainMatch ? clean(explainMatch[1].split(/\n\s*---/)[0]) : '',
      groupTitle: block.section,
      number: index,
      sourcePath: null,
    }));
  }
  return out;
}

/* ---------------- 统一成练习 ---------------- */

function makeChoice({ prefix, index, stem, options, answer, explanation, groupTitle, number }) {
  return {
    code: `${prefix}-${String(index).padStart(3, '0')}`,
    role: 'training',
    kind: 'choice',
    title: `${(groupTitle || '题库').slice(0, 22)} · 第 ${number} 题`,
    material: stem,
    question: '请选出正确答案。',
    requirement: '先自己判断，再选一项；选错会有追问。',
    rubric: { items: [{ key: 'k', label: '答案正确' }], passAll: true },
    hints: {
      level1: { text: '先把题干里的关键词圈出来，再看四个选项分别差在哪。', question: '四个选项里，哪两个最容易混？它们差在哪个词上？' },
      level2: { text: '排掉明显不成立的，剩下的两个再对着题干逐字核一遍。' },
    },
    insufficient: { ask: '先说说你为什么排除掉另外两个。', summary: '尚未给出排除理由。' },
    commentary: explanation ? `解析：${explanation.slice(0, 600)}` : '',
    checker: { kind: 'choice', options, answer, explain: explanation.slice(0, 300) },
  };
}

function makeOpen({ prefix, index, stem, answerText, explanation, number }) {
  return {
    code: `${prefix}-${String(index).padStart(3, '0')}`,
    role: 'training',
    kind: 'open',
    title: `填空/计算 · 第 ${number} 题`,
    material: stem,
    question: '请写出答案，并给出关键步骤或依据。',
    requirement: '答案和理由都要写；只要依据能对上，措辞不限。',
    rubric: {
      items: [{ key: 'k', label: '答案正确' }, { key: 'l', label: '依据可核对' }],
      passAll: true,
      note: `参考答案：${answerText}${explanation ? `\n解析：${explanation}` : ''}`.slice(0, 800),
    },
    hints: {
      level1: { text: '先把题目里的条件逐条写成句子，再看还差什么。', question: '题目给了几个条件？你用到了几个？' },
      level2: { text: '对照参考答案的形式，检查你漏掉了哪个条件。' },
    },
    insufficient: { ask: '先写下你用到的那几个条件。', summary: '尚未写出条件。' },
    commentary: `参考答案：${answerText}`,
    checker: { kind: 'open', ask: '先写出你的答案和依据。' },
  };
}

/* ---------------- 抓取与转换 ---------------- */

async function fetchText(path, attempts = 3) {
  const owner = 'tianxingleo';
  const repo = 'dlut-nihongo-quiz';
  const encoded = path.split('/').map((s) => encodeURIComponent(s)).join('/');
  const mirrors = [
    `https://raw.githubusercontent.com/${owner}/${repo}/main/${encoded}`,
    `https://cdn.jsdelivr.net/gh/${owner}/${repo}@main/${encoded}`,
    `https://cdn.statically.io/gh/${owner}/${repo}/main/${encoded}`,
    `https://github.com/${owner}/${repo}/raw/main/${encoded}`,
  ];
  let lastError = null;
  for (let round = 0; round < attempts; round += 1) {
    for (const url of mirrors) {
      try {
        const response = await fetch(url, {
          headers: { 'user-agent': 'learning-coach-scraper' },
          signal: AbortSignal.timeout(45000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        if (text.length < 50) throw new Error('响应过短');
        return text;
      } catch (error) {
        lastError = error;
      }
    }
    if (round + 1 < attempts) {
      console.log(`  第 ${round + 1} 轮全部镜像失败，1.5 秒后重试…`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastError;
}

const exercises = [];
const seenStems = new Set();

for (const part of source.parts) {
  console.log(`抓取 ${part.path}`);
  let text;
  try {
    text = await fetchText(part.path);
  } catch (error) {
    console.error(`  下载失败，跳过这个文件：${error.message}`);
    continue;
  }
  let converted = [];
  if (part.kind === 'json-mcq') {
    const raw = JSON.parse(text);
    const items = part.flattenPapers
      ? (Array.isArray(raw) ? raw.flatMap((p) => p.questions || []) : [])
      : (Array.isArray(raw) ? raw : raw.questions || []);
    converted = items.map((item, i) => fromJsonMcq(item, i + 1, source.prefix)).filter(Boolean);
  } else {
    converted = parseMarkdown(text, source.prefix);
  }
  console.log(`  解析出 ${converted.length} 道`);

  for (const ex of converted) {
    if (exercises.length >= limit) break;
    const key = ex.material.replace(/\s+/g, '').slice(0, 80);
    if (!key || seenStems.has(key)) continue;
    // 选项少于预期（例如解析时丢了 A 项）的题直接丢掉，不放进题库
    const need = source.minOptions || 2;
    if (ex.kind === 'choice' && (ex.checker?.options || []).length < need) continue;
    seenStems.add(key);
    exercises.push(ex);
  }
}

// 重新编号，避免多文件合并后 code 冲突
exercises.forEach((ex, i) => { ex.code = `${source.prefix}-${String(i + 1).padStart(3, '0')}`; ex.sortOrder = i + 1; });

// 抽最后一道当独立复测
if (exercises.length > 3) {
  const retest = exercises.splice(exercises.length - 1, 1)[0];
  retest.role = 'retest';
  exercises.push(retest);
}

for (const ex of exercises) {
  ex.commentary = `${ex.commentary ? `${ex.commentary}\n` : ''}—— 来源：${REPO} · ${LICENSE}`;
}

const payload = { course: source.course, label: source.label, note: `抓取自 ${REPO} · ${LICENSE}`, exercises };
const outDir = resolve(ROOT, 'data', 'scraped');
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, `${sourceName}.json`);

if (exercises.length === 0) {
  console.error('没有抓到任何题目，保留上次的结果，不覆盖输出文件。');
  process.exit(1);
}

writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');

const kinds = exercises.reduce((acc, ex) => { acc[ex.kind] = (acc[ex.kind] || 0) + 1; return acc; }, {});
console.log(`合计 ${exercises.length} 道（题型：${Object.entries(kinds).map(([k, v]) => `${k}=${v}`).join(' ')}）`);
console.log(`输出：${outFile}`);
console.log(`下一步：npm run import -- data/scraped/${sourceName}.json`);
