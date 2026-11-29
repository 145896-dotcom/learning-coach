// 生成正版电子版核对清单：npm run ebook-checklist
//
// 高教书苑、科学文库、文泉学堂都要登录/校园网，而且都是前端渲染，
// 没有可自动查询的公开接口——所以这里不做爬取，只生成一张人工核对表：
// 每行一本书，带 ISBN 和三个平台的检索入口，核对完在「电子版」列填 Y/N 再导回。
//
// 导回：npm run ebook-import -- data/ebook-checklist.csv

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase } from '../db.mjs';
import { ROOT } from '../config.mjs';

const db = openDatabase();
const rows = db.prepare(`
  SELECT id, title, authors, edition, publisher, isbn, courses
  FROM books WHERE kind != '开放教材' ORDER BY sort_order, id
`).all();

const PLATFORMS = [
  { key: '国图检索', url: (b) => `http://opac.nlc.cn/F?func=find-b&find_code=WRD&request=${encodeURIComponent(b.isbn || b.title)}` },
  { key: '高教书苑', url: () => 'https://ebook.hep.com.cn/ebooks/index.html#/' },
  { key: '科学文库', url: () => 'https://book.sciencereading.cn/' },
  { key: '文泉学堂', url: () => 'https://www.wqxuetang.com/' },
];

const header = ['书名', '作者', '版次', '出版社', 'ISBN', ...PLATFORMS.map((p) => p.key), '电子版(Y/N/未知)', '备注'];
const escape = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

const lines = [header.map(escape).join(',')];
for (const book of rows) {
  lines.push([
    book.title, book.authors, book.edition, book.publisher, book.isbn,
    ...PLATFORMS.map((p) => p.url(book)),
    '未知',
    '',
  ].map(escape).join(','));
}

const outDir = resolve(ROOT, 'data');
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, 'ebook-checklist.csv');
writeFileSync(outFile, `\ufeff${lines.join('\r\n')}`, 'utf8');

console.log(`已生成 ${rows.length} 本书的核对清单：${outFile}`);
console.log('核对方式：逐行打开「国图检索」确认馆藏，再在高教书苑 / 科学文库 / 文泉学堂搜 ISBN。');
console.log('把「电子版」列改成 Y 或 N（备注写平台名），然后运行：');
console.log('  npm run ebook-import -- data/ebook-checklist.csv');
db.close();
