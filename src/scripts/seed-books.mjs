// 把教材库书目灌进现有数据库：npm run seed-books
// 幂等，按「题名 + 版次」更新或插入，不会动题目和作答数据。

import { openDatabase } from '../db.mjs';
import { seedBooks } from '../seed/books-run.mjs';

const db = openDatabase();
const result = seedBooks(db);
console.log(`教材库：新增 ${result.inserted} 本，更新 ${result.updated} 本`);
const total = db.prepare('SELECT COUNT(*) AS n FROM books').get().n;
console.log(`当前馆藏：${total} 本`);
db.close();
