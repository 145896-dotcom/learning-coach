// 把核对完的清单导回图书库：npm run ebook-import -- data/ebook-checklist.csv
//
// 只读「书名 + 版次」定位书目，更新 ebook_status / ebook_note 两列。
// 电子版列接受 Y / N / 未知（Y 记为 yes，N 记为 no，其他记为 unknown）。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase, nowIso } from '../db.mjs';
import { ROOT } from '../config.mjs';

const file = process.argv[2] || 'data/ebook-checklist.csv';
const abs = resolve(ROOT, file);
let text;
try {
  text = readFileSync(abs, 'utf8');
} catch {
  console.error(`读不到文件：${abs}`);
  process.exit(1);
}

// 去掉 BOM，按行切，做最简 CSV 解析（支持双引号包裹与 "" 转义）
const raw = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
function parseLine(line) {
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(field); field = ''; }
    else field += ch;
  }
  out.push(field);
  return out;
}

const [header, ...rows] = raw.map(parseLine);
const col = (name) => header.findIndex((h) => h.startsWith(name));
const iTitle = col('书名');
const iEdition = col('版次');
const iEbook = col('电子版');
const iNote = col('备注');
if (iTitle < 0 || iEbook < 0) {
  console.error('清单缺少「书名」或「电子版」列。');
  process.exit(1);
}

const db = openDatabase();
const find = db.prepare('SELECT id FROM books WHERE title = ? AND edition = ?');
const update = db.prepare('UPDATE books SET ebook_status = ?, ebook_note = ?, updated_at = ? WHERE id = ?');

const normalize = (value) => {
  const v = String(value || '').trim().toUpperCase();
  if (['Y', 'YES', '有', '是', '1'].includes(v)) return 'yes';
  if (['N', 'NO', '无', '否', '0'].includes(v)) return 'no';
  return 'unknown';
};

let yes = 0; let no = 0; let skipped = 0;
for (const row of rows) {
  const title = row[iTitle];
  const edition = iEdition >= 0 ? row[iEdition] : '';
  const status = normalize(row[iEbook]);
  if (status === 'unknown') { skipped += 1; continue; }
  const target = find.get(title, edition) || find.get(title, '');
  if (!target) {
    console.warn(`  找不到书目：${title}`);
    continue;
  }
  update.run(status, iNote >= 0 ? (row[iNote] || '') : '', nowIso(), target.id);
  if (status === 'yes') yes += 1; else no += 1;
}

console.log(`导入完成：有电子版 ${yes} 本，无电子版 ${no} 本，仍未知 ${skipped} 本。`);
db.close();
