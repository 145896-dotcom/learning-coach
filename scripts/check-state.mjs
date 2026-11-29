// 静态检查：app.js 里所有 state.xxx 引用都必须先在 const state 里定义。
// 这个 bug（state.library 未定义导致 .length 崩溃）就是这类问题，写个检查防止再犯。
import { readFileSync } from 'node:fs';

const source = readFileSync('public/app.js', 'utf8');

// 取出 state 对象字面量的顶层键
const start = source.indexOf('const state = {');
if (start < 0) throw new Error('找不到 state 定义');
let depth = 0;
let end = -1;
for (let i = source.indexOf('{', start); i < source.length; i += 1) {
  if (source[i] === '{') depth += 1;
  else if (source[i] === '}') {
    depth -= 1;
    if (depth === 0) { end = i; break; }
  }
}
const body = source.slice(source.indexOf('{', start) + 1, end);
const declared = new Set();
let level = 0;
for (const line of body.split('\n')) {
  const trimmed = line.trim();
  if (level === 0) {
    const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(trimmed);
    if (m) declared.add(m[1]);
  }
  level += (line.match(/[{[(\[]/g) || []).length;
  level -= (line.match(/[}\])]/g) || []).length;
}

// 收集引用
const refs = new Map();
const re = /state\.([A-Za-z_$][\w$]*)/g;
let match;
while ((match = re.exec(source)) !== null) {
  const name = match[1];
  const line = source.slice(0, match.index).split('\n').length;
  if (!refs.has(name)) refs.set(name, []);
  refs.get(name).push(line);
}

const missing = [...refs.keys()].filter((name) => !declared.has(name)).sort();
const unused = [...declared].filter((name) => !refs.has(name)).sort();

console.log(`state 字段 ${declared.size} 个，引用 ${refs.size} 个`);
if (missing.length) {
  console.log('未定义就被引用（会崩）：');
  for (const name of missing) console.log(`  state.${name}  行 ${refs.get(name).slice(0, 5).join(', ')}`);
} else {
  console.log('所有 state.xxx 引用都有定义');
}
if (unused.length) console.log(`定义但未使用：${unused.join(', ')}`);
process.exit(missing.length ? 1 : 0);
