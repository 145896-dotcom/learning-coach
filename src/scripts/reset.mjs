// 删除本地数据库（含 WAL），回到未初始化状态：npm run reset
import { existsSync, rmSync } from 'node:fs';
import { config } from '../config.mjs';

let removed = 0;
for (const suffix of ['', '-wal', '-shm']) {
  const file = `${config.dbFile}${suffix}`;
  if (existsSync(file)) {
    rmSync(file);
    removed += 1;
    console.log(`已删除 ${file}`);
  }
}
if (removed === 0) console.log('没有找到数据库文件，已经是干净状态。');
console.log('下一步：npm run seed 重新初始化。');
