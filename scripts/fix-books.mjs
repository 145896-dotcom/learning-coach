// 一次性修复：把误插进 booksForCourse 的 OER 段落移回 BOOKS 数组
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'D:/工作区4/learning-coach/src/seed/books.mjs';
const text = readFileSync(file, 'utf8');
const lines = text.split('\n');

// BOOKS 数组结束：第 350 行附近的 "  ];"
const booksEnd = lines.findIndex((line, i) => i > 10 && /^\s*\];\s*$/.test(line));
// OER 块开始
const oerStart = lines.findIndex((line) => line.includes('===== 开放获取替代教材'));
// OER 块结束：第一个 "];"
let oerEnd = -1;
for (let i = oerStart; i < lines.length; i += 1) {
  if (/^\s*\];\s*$/.test(lines[i])) { oerEnd = i; break; }
}

console.log('BOOKS 结束行:', booksEnd + 1);
console.log('OER 起止行:', oerStart + 1, '->', oerEnd + 1);

const head = lines.slice(0, booksEnd);                    // 到 BOOKS 的 `];` 之前
const oer = lines.slice(oerStart, oerEnd + 1);            // 含 OER 的 `];`
const tail = lines.slice(oerEnd + 1);                     // 剩余（return BOOKS ...）

// 去掉 OER 段末的 `];`，把首行注释前面的残留去掉
const oerBody = oer.slice(0, -1);
// 修掉第一行里的 "if (!courseCode) return [  // =====" 残留
const firstIdx = oerBody.findIndex((line) => line.includes('===== 开放获取替代教材'));
if (firstIdx > 0) {
  oerBody.splice(0, firstIdx);
}
const cleanOer = oerBody.filter((line) => !line.includes('if (!courseCode) return ['));

const helper = [
  '  /**',
  '   * 取某门课的参考书单，供学生端「参考书单」抽屉使用。',
  '   * 返回字段与 public/app.js 的渲染保持一致：{ tag, title, author, note }。',
  '   */',
  'export function booksForCourse(courseCode) {',
  '  if (!courseCode) return [];',
];

const rebuilt = [
  ...head,
  ...cleanOer,
  '];',
  '',
  ...helper,
  ...tail.filter((line) => !/^\s*if \(!courseCode\)/.test(line) && !/^\s*return \[/.test(line)),
];

writeFileSync(file, rebuilt.join('\n'), 'utf8');
console.log('已重建，行数:', rebuilt.length);
