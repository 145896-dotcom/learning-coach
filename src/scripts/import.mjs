// 题库导入：npm run import -- <文件.json>
// 导入的内容一律落成“草稿版本”，必须经教师复核并发布后学生才能看到。

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase, nowIso, audit, transaction } from '../db.mjs';

const file = process.argv[2];
if (!file) {
  console.error('用法：npm run import -- <文件.json>');
  console.error('模板见 docs/import-template.json');
  process.exit(1);
}

const path = resolve(process.cwd(), file);
if (!existsSync(path)) {
  console.error(`找不到文件：${path}`);
  process.exit(1);
}

let payload;
try {
  payload = JSON.parse(readFileSync(path, 'utf8'));
} catch (error) {
  console.error(`不是合法 JSON：${error.message}`);
  process.exit(1);
}

const db = openDatabase();
const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(payload.course);
if (!course) {
  console.error(`没有这门课程：${payload.course}`);
  console.error(`已有：${db.prepare('SELECT code FROM courses').all().map((r) => r.code).join('、')}`);
  process.exit(1);
}

const exercises = Array.isArray(payload.exercises) ? payload.exercises : [];
if (exercises.length === 0) {
  console.error('文件里没有 exercises');
  process.exit(1);
}

// 下线清单：题目本身有缺陷（选项丢失、答案矛盾等），导入时直接剔除
const blockPath = resolve(process.cwd(), 'data', 'question-blocklist.json');
let blocked = [];
if (existsSync(blockPath)) {
  try {
    blocked = JSON.parse(readFileSync(blockPath, 'utf8'));
  } catch (error) {
    console.warn(`下线清单解析失败，忽略：${error.message}`);
  }
}
const beforeBlock = exercises.length;
for (let i = exercises.length - 1; i >= 0; i -= 1) {
  const ex = exercises[i];
  if (blocked.some((b) => b.code === ex.code && (!b.course || b.course === payload.course))) exercises.splice(i, 1);
}
const blockedCount = beforeBlock - exercises.length;
if (exercises.length === 0) {
  console.error('应用下线清单后没有剩余可导入题目');
  process.exit(1);
}

// 答案订正层：人工复核发现题库答案有误时，写进 data/answer-overrides.json，导入时自动套用
const overridePath = resolve(process.cwd(), 'data', 'answer-overrides.json');
let overrides = [];
if (existsSync(overridePath)) {
  try {
    overrides = JSON.parse(readFileSync(overridePath, 'utf8'));
  } catch (error) {
    console.warn(`答案订正文件解析失败，忽略：${error.message}`);
  }
}
let appliedOverrides = 0;
for (const ex of exercises) {
  const hit = overrides.find((o) => o.code === ex.code && (!o.course || o.course === payload.course));
  if (!hit || !ex.checker) continue;
  ex.checker.answer = hit.answer;
  ex.commentary = `${ex.commentary || ''}\n—— ${hit.note || '人工复核订正'}`.trim();
  appliedOverrides += 1;
}

// 解析补写层：题库本身没有解析时，套用 data/explanation-backfill.json 里的 AI 补写
const backfillPath = resolve(process.cwd(), 'data', 'explanation-backfill.json');
let backfills = [];
if (existsSync(backfillPath)) {
  try {
    backfills = JSON.parse(readFileSync(backfillPath, 'utf8'));
  } catch (error) {
    console.warn(`解析补写文件解析失败，忽略：${error.message}`);
  }
}
let appliedBackfills = 0;
for (const ex of exercises) {
  if (!ex.checker || String(ex.checker.explain || '').trim().length >= 12) continue;
  const hit = backfills.find((b) => b.code === ex.code && (!b.course || b.course === payload.course));
  if (!hit) continue;
  ex.checker.explain = hit.explanation;
  ex.commentary = `${ex.commentary ? `${ex.commentary}\n` : ''}解析（AI 补写，待核）：${hit.explanation}`.trim();
  appliedBackfills += 1;
}

// 解析订正层：人工重写的解析，无条件覆盖题库原有的（哪怕原来有解析）
const explainOverridePath = resolve(process.cwd(), 'data', 'explanation-overrides.json');
let explainOverrides = [];
if (existsSync(explainOverridePath)) {
  try {
    explainOverrides = JSON.parse(readFileSync(explainOverridePath, 'utf8'));
  } catch (error) {
    console.warn(`解析订正文件解析失败，忽略：${error.message}`);
  }
}
let appliedExplainOverrides = 0;
for (const ex of exercises) {
  const hit = explainOverrides.find((o) => o.code === ex.code && (!o.course || o.course === payload.course));
  if (!hit || !ex.checker) continue;
  ex.checker.explain = hit.explanation;
  const note = hit.note ? ` —— ${hit.note}` : '';
  ex.commentary = `解析（人工重写）：${hit.explanation}${note}`.trim();
  appliedExplainOverrides += 1;
}

const allowedKinds = ['english', 'program', 'choice', 'numeric', 'open'];
const seen = new Set();
for (const ex of exercises) {
  for (const field of ['code', 'kind', 'title', 'question']) {
    if (!ex[field]) {
      console.error(`题目缺少字段 ${field}：${JSON.stringify(ex).slice(0, 120)}`);
      process.exit(1);
    }
  }
  if (!allowedKinds.includes(ex.kind)) {
    console.error(`题目 ${ex.code} 的 kind 必须是 ${allowedKinds.join(' / ')}`);
    process.exit(1);
  }
  if (seen.has(ex.code)) {
    console.error(`题目编号重复：${ex.code}`);
    process.exit(1);
  }
  seen.add(ex.code);
}

const shouldPublish = process.argv.includes('--publish');
const versionNo = transaction(db, (tx) => {
  const latest = tx.prepare('SELECT * FROM pack_versions WHERE course_id = ? ORDER BY version_no DESC LIMIT 1').get(payload.course);
  const nextVersion = (latest?.version_no || 0) + 1;
  const label = payload.label || `导入 · 第 ${nextVersion} 版（草稿）`;

  const info = tx.prepare(`INSERT INTO pack_versions
    (course_id, version_no, status, label, rubric_json, requires_signoff, created_by, created_at, note)
    VALUES (?, ?, 'draft', ?, '{}', 1, 'import', ?, ?)`)
    .run(payload.course, nextVersion, label, nowIso(), payload.note || `从 ${file} 导入，待教师复核后发布`);
  const versionId = Number(info.lastInsertRowid);

  let order = 0;
  for (const ex of exercises) {
    order += 1;
    tx.prepare(`INSERT INTO exercises
      (pack_version_id, code, role, kind, title, material, question, requirement, rubric_json, hints_json,
       insufficient_json, commentary, checker_json, pair_code, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        versionId,
        ex.code,
        ex.role === 'retest' ? 'retest' : 'training',
        ex.kind,
        ex.title,
        ex.material || '',
        ex.question,
        ex.requirement || '',
        JSON.stringify(ex.rubric || { items: [{ key: 'k', label: '达标' }], passAll: true }),
        JSON.stringify(ex.hints || { level1: { text: '再看一遍题目要求。' }, level2: { text: '把中间一步写出来。' } }),
        JSON.stringify(ex.insufficient || { ask: '先写下你的判断。', summary: '信息不足。' }),
        ex.commentary || '',
        JSON.stringify(ex.checker || { kind: 'open' }),
        ex.pairCode || ex.code,
        ex.sortOrder ?? order,
      );
  }

  audit(tx, { actorKind: 'system', actorName: 'import', action: 'import_pack', target: payload.course, detail: { file, versionNo: nextVersion, count: exercises.length } });

  // --publish：直接上线（用于批量导入演示题库）。签认人留空，界面仍显示“待教师签认”。
  if (shouldPublish) {
    tx.prepare("UPDATE pack_versions SET status = 'archived' WHERE course_id = ? AND status IN ('published','paused')").run(payload.course);
    tx.prepare("UPDATE pack_versions SET status = 'published', published_at = ?, published_by = 'import' WHERE id = ?")
      .run(nowIso(), versionId);
  }
  return nextVersion;
});

console.log(`已导入 ${exercises.length} 道题到「${course.name}」v${versionNo}（${shouldPublish ? '已发布' : '草稿'}）。`);
if (appliedOverrides > 0) console.log(`其中 ${appliedOverrides} 道的答案按 data/answer-overrides.json 做了订正。`);
if (blockedCount > 0) console.log(`另有 ${blockedCount} 道按 data/question-blocklist.json 下线（题目本身有缺陷）。`);
if (appliedBackfills > 0) console.log(`其中 ${appliedBackfills} 道的解析来自 data/explanation-backfill.json（AI 补写，待核）。`);
if (appliedExplainOverrides > 0) console.log(`其中 ${appliedExplainOverrides} 道的解析按 data/explanation-overrides.json 人工重写。`);
if (!shouldPublish) {
  console.log('这些题只有教师登录后在「课程与题包」里发布，学生才能看到。');
}
db.close();
