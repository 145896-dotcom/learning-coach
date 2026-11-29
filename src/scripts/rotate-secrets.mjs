// 轮换全部后台账号口令：npm run rotate-secrets
// 只改 users 表，不动任何业务数据；新口令写入 data/demo-credentials.txt 并打印一次。

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config.mjs';
import { openDatabase, nowIso } from '../db.mjs';
import { hashPassword, randomPassword } from '../auth.mjs';
import { rotateLearnerCookieSecret } from '../domain/learner-session.mjs';

const db = openDatabase();
const users = db.prepare('SELECT id, username, role, display_name FROM users ORDER BY role, username').all();
if (!users.length) {
  console.error('数据库里没有账号，请先 npm run seed。');
  process.exit(1);
}

const lines = ['# 本次轮换后的账号口令（不要提交到版本库）', ''];
const summary = [];
for (const user of users) {
  const password = randomPassword();
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), user.id);
  lines.push(`${user.display_name}\t${user.username}\t${password}`);
  summary.push({ ...user, password });
}

db.prepare('DELETE FROM auth_sessions').run();
// 学生编号 cookie 的签名密钥一并轮换：已发出的 cookie 全部失效，学生重新输入编号即可
const learnerSecret = rotateLearnerCookieSecret(db);
db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
  .run(nowIso(), 'system', 'rotate', 'rotate_secrets', 'users', JSON.stringify({ count: users.length, learnerCookieSecret: learnerSecret.rotated }));

mkdirSync(dirname(config.credentialsFile), { recursive: true });
writeFileSync(config.credentialsFile, `${lines.join('\n')}\n`, 'utf8');

console.log('已轮换以下账号的口令，并让所有登录会话失效：');
for (const row of summary) console.log(`  ${row.role.padEnd(9)} ${row.username.padEnd(22)} ${row.password}`);
console.log('');
console.log(learnerSecret.rotated
  ? '已同时轮换学生编号 cookie 的签名密钥：所有学生需要重新输入一次匿名编号。'
  : `未轮换学生编号签名密钥：${learnerSecret.reason}。`);
console.log(`新口令已写入：${config.credentialsFile}`);
console.log('提示：如账号口令同时写进了 .env，请一并更新，否则下次 seed 会用 .env 的旧值。');
db.close();
