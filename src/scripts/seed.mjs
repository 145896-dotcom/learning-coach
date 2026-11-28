// 初始化数据库与演示数据：npm run seed [-- --force]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config.mjs';
import { openDatabase } from '../db.mjs';
import { seedDatabase } from '../seed/run.mjs';

const db = openDatabase();
const force = process.argv.includes('--force');
const result = seedDatabase(db, { force });

if (result.skipped) {
  console.log(`数据库已初始化于 ${result.seededAt}。如需重建，请运行：npm run seed -- --force`);
  process.exit(0);
}

// 把生成或沿用的口令写进本地文件；来自 .env 的口令不落盘
const writable = result.credentials.filter((cred) => cred.origin === 'generated' || cred.origin === 'file');
if (writable.length > 0) {
  mkdirSync(dirname(config.credentialsFile), { recursive: true });
  const lines = ['# 本次初始化生成的账号（请立即修改口令，并把本文件排除在版本库外）', ''];
  for (const cred of result.credentials) {
    lines.push(`${cred.displayName}\t${cred.username}\t${cred.origin === 'env' || cred.origin === 'override' ? '' : cred.password}`);
  }
  writeFileSync(config.credentialsFile, `${lines.join('\n')}\n`, 'utf8');
}

console.log('');
console.log('初始化完成。');
console.log(`数据库：${config.dbFile}`);
for (const cred of result.credentials) {
  const shown = cred.origin === 'env' || cred.origin === 'override' ? '（.env 中的口令）' : cred.password;
  console.log(`  ${cred.role.padEnd(9)} ${cred.username.padEnd(22)} ${shown}`);
}
if (writable.length > 0) console.log(`口令已写入：${config.credentialsFile}`);
console.log('');
console.log('质量样例自动检查结果（开发验证用，非真实试点）：');
for (const [course, stats] of Object.entries(result.sampleStats)) {
  console.log(`  ${course}: ${stats.total} 份，一致 ${stats.consistent}，错误接受 ${stats.wrongAccept}，错误否定 ${stats.wrongDeny}，追问不符 ${stats.askMismatch}`);
}
db.close();
