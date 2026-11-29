// 保留期清理 CLI：npm run purge-data [--apply] [--days=90]
// 默认 dry-run，只列出候选；--apply 才真正删除（连同级联数据），并写审计。

import { openDatabase } from '../db.mjs';
import { purgeExpiredLearners } from '../domain/privacy.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const daysArg = args.find((arg) => arg.startsWith('--days='))?.split('=')[1];
const days = daysArg ? Number(daysArg) : undefined;

const db = openDatabase();
const result = purgeExpiredLearners(db, { days, apply });
console.log(`${apply ? '' : '[dry-run] '}保留期 ${result.days} 天，截止 ${result.cutoff}：候选 ${result.candidates.length} 个学习者`);
for (const row of result.candidates.slice(0, 30)) console.log(`  ${row.last_seen_at}  ${row.anon_code}`);
if (result.candidates.length > 30) console.log(`  … 其余 ${result.candidates.length - 30} 个`);
if (apply) console.log(`已删除 ${result.deleted} 个学习者的个人数据（保留最小审计）。`);
else console.log('未写入任何数据；确认后加 --apply 执行。');
db.close();
