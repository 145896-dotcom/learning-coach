// 从备份恢复：先停止服务，再执行 npm run restore -- "data/backups/xxx.db"
import { restoreBackup, listBackups } from '../backup.mjs';
import { config } from '../config.mjs';

const source = process.argv[2];
if (!source) {
  console.error('用法：npm run restore -- "data/backups/learning-coach-....db"');
  console.error('');
  console.error('可用备份：');
  for (const item of listBackups()) console.error(`  ${item.path}`);
  process.exit(1);
}

try {
  const result = restoreBackup(source);
  console.log(`已从备份恢复：${result.restoredFrom}`);
  console.log(`当前数据库：${result.target}`);
  console.log('恢复前的数据库已另存为同目录下的 .before-restore 文件。');
  console.log(`提醒：恢复会覆盖当前数据，重启服务后生效（${config.port}）。`);
} catch (error) {
  console.error(`恢复失败：${error.message}`);
  process.exit(1);
}
