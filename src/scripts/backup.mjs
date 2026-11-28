// 备份数据库：npm run backup [-- --label 名称]
import { openDatabase } from '../db.mjs';
import { createBackup, listBackups } from '../backup.mjs';

const db = openDatabase();
const labelIndex = process.argv.indexOf('--label');
const label = labelIndex > -1 ? process.argv[labelIndex + 1] || '' : '';
const result = createBackup(db, { label });
if (!result.ok) {
  console.error(`备份失败：${result.reason}`);
  process.exit(1);
}
console.log(`备份完成：${result.name}（${(result.size / 1024).toFixed(1)} KB）`);
console.log('现有备份：');
for (const item of listBackups().slice(0, 5)) {
  console.log(`  ${item.name}  ${new Date(item.modifiedAt).toLocaleString()}`);
}
db.close();
