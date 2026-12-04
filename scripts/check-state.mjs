// 静态检查：学生端所有模块（app.js / lib / actions / views）里引用的 state.xxx
// 都必须先在 public/lib/core.js 的 export const state 里声明初始值。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const coreSource = readFileSync('public/lib/core.js', 'utf8');
const start = coreSource.indexOf('export const state = {');
if (start < 0) throw new Error('在 public/lib/core.js 中找不到 export const state 定义');

let depth = 0;
let end = -1;
for (let i = coreSource.indexOf('{', start); i < coreSource.length; i += 1) {
  if (coreSource[i] === '{') depth += 1;
  else if (coreSource[i] === '}') {
    depth -= 1;
    if (depth === 0) { end = i; break; }
  }
}
const body = coreSource.slice(coreSource.indexOf('{', start) + 1, end);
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

function walkJs(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkJs(full));
    else if (name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = [
  'public/app.js',
  ...walkJs('public/lib'),
  ...walkJs('public/actions'),
  ...walkJs('public/views'),
];

const refs = new Map();
// 只匹配独立的 state.xxx（排除 item.state.xxx 等属性访问）
const re = /(?<![.\w$])state\.([A-Za-z_$][\w$]*)/g;
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  let match;
  while ((match = re.exec(src)) !== null) {
    const name = match[1];
    const line = src.slice(0, match.index).split('\n').length;
    if (!refs.has(name)) refs.set(name, []);
    refs.get(name).push(`${file}:${line}`);
  }
}

const missing = [...refs.keys()].filter((name) => !declared.has(name)).sort();
const unused = [...declared].filter((name) => !refs.has(name)).sort();

console.log(`扫描 ${files.length} 个前端模块：state 声明 ${declared.size} 个，引用 ${refs.size} 个`);
if (missing.length) {
  console.log('未声明就被引用（存在崩溃隐患）：');
  for (const name of missing) console.log(`  state.${name}  -> ${refs.get(name).slice(0, 5).join(', ')}`);
} else {
  console.log('所有 state.xxx 引用均已在 public/lib/core.js 中声明');
}
if (unused.length) console.log(`声明但暂未引用：${unused.join(', ')}`);
process.exit(missing.length ? 1 : 0);
