// 按大纲/章节生成同类题：npm run generate -- --course calculus --topic "微分中值定理" --count 20
// 生成的内容一律先落成草稿题包，是否上线由人决定。

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase } from '../db.mjs';
import { requestCompletion } from '../ai/client.mjs';
import { ROOT, config } from '../config.mjs';

/* ---------------- 参数 ---------------- */

const argv = process.argv;
const argOf = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const hasFlag = (name) => argv.includes(`--${name}`);

const courseCode = argOf('course', '');
const topic = argOf('topic', '');
const total = Number(argOf('count', 10));
const kind = argOf('kind', 'choice'); // choice | open
const difficulty = argOf('difficulty', '大学期末考试中等难度');
const batchSize = Number(argOf('batch', 5));
const concurrency = Number(argOf('concurrency', 2));
const shouldPublish = hasFlag('publish');
const includeExisting = hasFlag('include-existing');

if (!courseCode || !topic) {
  console.error('用法：npm run generate -- --course <课程代码> --topic "<章节或考点>" [--count 20] [--kind choice|open]');
  console.error('示例：npm run generate -- --course calculus --topic "微分中值定理" --count 20');
  process.exit(1);
}

const db = openDatabase();
const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(courseCode);
if (!course) {
  console.error(`没有这门课程：${courseCode}`);
  console.error(`可用：${db.prepare('SELECT code FROM courses').all().map((r) => r.code).join('、')}`);
  process.exit(1);
}

// 已发布的题目题干，用来避免生成重复题
const existing = db.prepare(`
  SELECT e.material FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
  WHERE p.course_id = ? AND p.status IN ('published','draft')
`).all(courseCode).map((r) => String(r.material).replace(/\s+/g, '').slice(0, 60));
const existingSet = new Set(existing);

/* ---------------- 提示词 ---------------- */

const SYSTEM_CHOICE = `你是大学课程「${course.name}」的命题教师。请按用户给出的章节与考点出单选题。

要求：
1. 题干自足，不依赖图；只有唯一正确答案。
2. 四个选项 A/B/C/D 齐全，干扰项要针对学生常见错误（概念混淆、边界遗漏、符号错误），不要凑数。
3. 每道题给 2-3 句解析：先说明正确项为什么对，再点出最容易被误选的干扰项错在哪。
4. 难度参照大学期末考试，不出偏题怪题，也不出只需背定义就能答的送分题。
5. 数学表达式一律用 LaTeX 包在 $...$ 里，例如 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$。
6. 严格按要求的数量出题，不要多也不要少。

只输出 JSON，不要其他文字：
{"questions":[{"stem":"题干","options":{"A":"...","B":"...","C":"...","D":"..."},"answer":"B","explanation":"解析"}]}`;

const SYSTEM_OPEN = `你是大学课程「${course.name}」的命题教师。请按用户给出的章节与考点出计算题/简答题。

要求：
1. 题干自足，只有一个明确的参考答案。
2. 提供参考答案（可以是表达式、数值或要点），并给 2-3 句解析说明关键步骤。
3. 难度参照大学期末考试。
4. 数学表达式一律用 LaTeX 包在 $...$ 里。
5. 严格按要求的数量出题。

只输出 JSON：
{"questions":[{"stem":"题干","reference_answer":"参考答案","explanation":"关键步骤与理由"}]}`;

/* ---------------- 校验 ---------------- */

function normalize(text) {
  return String(text || '').replace(/\s+/g, '').slice(0, 60);
}

function validateChoice(q) {
  if (!q || typeof q !== 'object') return '不是对象';
  const stem = String(q.stem || '').trim();
  if (stem.length < 8) return '题干过短';
  const options = q.options || {};
  const keys = ['A', 'B', 'C', 'D'];
  if (keys.some((k) => !String(options[k] || '').trim())) return '选项不全';
  const texts = keys.map((k) => String(options[k]).trim());
  if (new Set(texts).size !== texts.length) return '选项重复';
  const answer = String(q.answer || '').trim().toUpperCase().slice(0, 1);
  if (!keys.includes(answer)) return '答案不在 A-D';
  const explanation = String(q.explanation || '').trim();
  if (explanation.length < 20) return '解析过短';
  if (existingSet.has(normalize(stem))) return '与已有题重复';
  return null;
}

function validateOpen(q) {
  if (!q || typeof q !== 'object') return '不是对象';
  const stem = String(q.stem || '').trim();
  if (stem.length < 8) return '题干过短';
  const ref = String(q.reference_answer || '').trim();
  if (ref.length < 1) return '缺参考答案';
  const explanation = String(q.explanation || '').trim();
  if (explanation.length < 15) return '解析过短';
  if (existingSet.has(normalize(stem))) return '与已有题重复';
  return null;
}

/* ---------------- 生成 ---------------- */

const SYSTEM = kind === 'open' ? SYSTEM_OPEN : SYSTEM_CHOICE;
const validator = kind === 'open' ? validateOpen : validateChoice;

const batches = [];
let left = total;
while (left > 0) {
  const size = Math.min(batchSize, left);
  batches.push({ index: batches.length + 1, size });
  left -= size;
}

console.log(`课程：${course.name}（${courseCode}）`);
console.log(`章节：${topic}`);
console.log(`题型：${kind === 'open' ? '计算/简答' : '单选'}　数量：${total}　分 ${batches.length} 批，并发 ${concurrency}`);
console.log('');

const accepted = [];
const rejected = [];
const seen = new Set();

async function runBatch(batch) {
  const recent = accepted.slice(-12).map((q) => `- ${q.stem.slice(0, 60)}`).join('\n');
  const user = [
    `课程：${course.name}`,
    `章节／考点：${topic}`,
    `难度：${difficulty}`,
    `数量：${batch.size} 道`,
    recent ? `\n请不要与下面这些已生成的题目重复：\n${recent}` : '',
    '',
    '请按 JSON 输出。',
  ].join('\n');

  try {
    const res = await requestCompletion({ system: SYSTEM, user, maxTokens: 2600, timeoutMs: 120000 });
    const text = res.content;
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0) throw new Error('返回里没有 JSON');
    const parsed = JSON.parse(text.slice(start, end + 1));
    const list = Array.isArray(parsed.questions) ? parsed.questions : [];
    if (!list.length) throw new Error('questions 为空');

    for (const q of list) {
      const problem = validator(q);
      const key = normalize(q.stem);
      if (problem) { rejected.push({ stem: String(q.stem || '').slice(0, 40), problem }); continue; }
      if (seen.has(key)) { rejected.push({ stem: String(q.stem).slice(0, 40), problem: '本批内重复' }); continue; }
      seen.add(key);
      accepted.push(q);
    }
    process.stdout.write(`第 ${batch.index} 批：收到 ${list.length} 道，累计通过 ${accepted.length}\n`);
  } catch (error) {
    process.stdout.write(`第 ${batch.index} 批失败：${error.message.slice(0, 60)}\n`);
  }
}

let cursor = 0;
async function worker() {
  while (cursor < batches.length) {
    const batch = batches[cursor];
    cursor += 1;
    await runBatch(batch);
  }
}
await Promise.all(Array.from({ length: concurrency }, () => worker()));

// 模型偶尔会少给几道（重复或被校验拦下），这里串行补足
let topUp = 0;
while (accepted.length < total && topUp < 6) {
  topUp += 1;
  const need = Math.min(batchSize, total - accepted.length);
  await runBatch({ index: batches.length + topUp, size: need });
}
if (topUp > 0) console.log(`补生成 ${topUp} 轮，最终 ${accepted.length} 道`);

/* ---------------- 落盘 ---------------- */

const slugHex = Buffer.from(topic).toString('hex').slice(0, 6).toUpperCase();
const exercises = accepted.slice(0, total).map((q, i) => {
  const stem = String(q.stem).trim();
  const code = `GEN-${slugHex}-${String(i + 1).padStart(2, '0')}`;
  if (kind === 'open') {
    return {
      code,
      role: 'training',
      kind: 'open',
      title: `${topic.slice(0, 18)} · AI 生成第 ${i + 1} 题`,
      material: stem,
      question: '请写出答案，并给出关键步骤。',
      requirement: '答案和依据都要写；表述不限。',
      rubric: {
        items: [{ key: 'k', label: '答案正确' }, { key: 'l', label: '关键步骤可核对' }],
        passAll: true,
        note: `参考答案：${String(q.reference_answer).trim()}\n解析：${String(q.explanation).trim()}`,
      },
      hints: {
        level1: { text: '先把题目条件逐条写成式子。', question: '题目给了几个条件？你用到几个？' },
        level2: { text: '对照参考答案的形式，检查漏掉了哪一步。' },
      },
      insufficient: { ask: '先写下你用到的那几个条件。', summary: '尚未写出条件。' },
      commentary: `参考答案：${String(q.reference_answer).trim()}\n解析：${String(q.explanation).trim()}\n—— AI 按大纲生成，未经教师审核`,
      checker: { kind: 'open', ask: '先写出你的答案和关键步骤。' },
      sortOrder: i + 1,
    };
  }
  const options = ['A', 'B', 'C', 'D'].map((k) => ({ id: k, text: String(q.options[k]).trim() }));
  return {
    code,
    role: 'training',
    kind: 'choice',
    title: `${topic.slice(0, 18)} · AI 生成第 ${i + 1} 题`,
    material: stem,
    question: '请选出正确答案。',
    requirement: '先自己判断，再选一项；选错会有追问。',
    rubric: { items: [{ key: 'k', label: '答案正确' }], passAll: true },
    hints: {
      level1: { text: '把题干里的关键词圈出来，再看四个选项分别差在哪。', question: '四个选项里哪两个最容易混？它们差在哪个概念上？' },
      level2: { text: '排掉明显不成立的，剩下的两个再对着题干逐字核一遍。' },
    },
    insufficient: { ask: '先说说你为什么排除掉另外两个。', summary: '尚未给出排除理由。' },
    commentary: `解析：${String(q.explanation).trim()}\n—— AI 按大纲生成，未经教师审核`,
    checker: {
      kind: 'choice',
      options,
      answer: String(q.answer).trim().toUpperCase().slice(0, 1),
      explain: String(q.explanation).trim(),
    },
    sortOrder: i + 1,
  };
});

if (!exercises.length) {
  console.error('');
  console.error('没有生成出可用的题目。');
  if (rejected.length) {
    console.error('被拒原因：');
    for (const r of rejected.slice(0, 8)) console.error(`  ${r.problem}：${r.stem}`);
  }
  process.exit(1);
}

const slug = `${courseCode}-${Buffer.from(topic).toString('hex').slice(0, 8)}`;
const outDir = resolve(ROOT, 'data', 'generated');
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, `${slug}.json`);

// --include-existing：把当前已发布题包里的训练题与复测题一并带进新版本，
// 避免手写示范题或独立复测题被新生成的题挤掉。
function rowToExercise(row) {
  const parse = (text) => { try { return JSON.parse(text || '{}'); } catch { return {}; } };
  return {
    code: row.code,
    role: row.role === 'retest' ? 'retest' : 'training',
    kind: row.kind,
    title: row.title,
    material: row.material,
    question: row.question,
    requirement: row.requirement,
    rubric: parse(row.rubric_json),
    hints: parse(row.hints_json),
    insufficient: parse(row.insufficient_json),
    commentary: row.commentary,
    checker: parse(row.checker_json),
    sortOrder: row.sort_order,
  };
}

let carried = [];
let carriedRetest = [];
if (includeExisting) {
  const current = db.prepare("SELECT * FROM pack_versions WHERE course_id = ? AND status = 'published' ORDER BY version_no DESC LIMIT 1").get(courseCode);
  if (current) {
    carried = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'training' ORDER BY sort_order")
      .all(current.id)
      .map(rowToExercise);
    carriedRetest = db.prepare("SELECT * FROM exercises WHERE pack_version_id = ? AND role = 'retest' ORDER BY sort_order")
      .all(current.id)
      .map(rowToExercise);
    if (!carriedRetest.length) {
      // 若当前发布版曾丢失复测题，则从该课最近带复测题的历史版本找回
      const fallbackRetest = db.prepare(`
        SELECT e.* FROM exercises e JOIN pack_versions p ON p.id = e.pack_version_id
        WHERE p.course_id = ? AND e.role = 'retest'
        ORDER BY p.version_no DESC, e.sort_order LIMIT 1
      `).get(courseCode);
      if (fallbackRetest) carriedRetest = [rowToExercise(fallbackRetest)];
    }
    console.log(`保留原题包中的 ${carried.length} 道训练题 + ${carriedRetest.length} 道复测题（v${current.version_no}）`);
  }
}

const usedCodes = new Set([...carried, ...carriedRetest].map((e) => e.code));
for (const ex of exercises) {
  while (usedCodes.has(ex.code)) ex.code = `${ex.code}B`;
  usedCodes.add(ex.code);
}
const merged = [...carried, ...exercises, ...carriedRetest];
merged.forEach((ex, i) => { ex.sortOrder = i + 1; });

const payload = {
  course: courseCode,
  label: includeExisting && carried.length
    ? `AI 生成 + 原题 · ${topic}`
    : `AI 生成 · ${topic}（草稿）`,
  note: `按「${topic}」生成，模型 ${config.ai.model || 'unknown'}，未经教师审核`,
  exercises: merged,
};
writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');

console.log('');
console.log(`通过 ${accepted.length} 道，写入 ${merged.length} 道到 ${outFile}`);
if (rejected.length) {
  const reasons = rejected.reduce((acc, r) => { acc[r.problem] = (acc[r.problem] || 0) + 1; return acc; }, {});
  console.log(`被拒 ${rejected.length} 道：${Object.entries(reasons).map(([k, v]) => `${k}×${v}`).join('，')}`);
}
console.log('');
console.log(`下一步：npm run import -- data/generated/${slug}.json${shouldPublish ? ' --publish' : ''}`);

if (shouldPublish) {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, ['src/scripts/import.mjs', `data/generated/${slug}.json`, '--publish'], {
    stdio: 'inherit',
    cwd: ROOT,
  });
  if (result.status !== 0) console.error('导入失败');
}
db.close();
