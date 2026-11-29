// 旧数据 late 回填 CLI：npm run backfill-late [--dry-run]

import { openDatabase } from '../db.mjs';
import { backfillLate } from '../domain/late-backfill.mjs';

const dryRun = process.argv.includes('--dry-run');
const db = openDatabase();
const stats = backfillLate(db, { dryRun });
console.log(`${dryRun ? '[dry-run] ' : ''}复测迟到回填：共 ${stats.total} 条`);
console.log(`按时 ${stats.onTime} · 迟测 ${stats.late} · 提前 ${stats.early} · 超窗 ${stats.expired} · 缺时间 ${stats.unknown}`);
console.log(`需要更新 ${stats.updated} 条，已正确 ${stats.already} 条`);
console.log(`口径：应测后 ${stats.config.onTimeGraceHours}h 内按时，之后至 ${stats.config.lateHours}h 为迟测（门槛 ${stats.config.delayHours}h）`);
db.close();
