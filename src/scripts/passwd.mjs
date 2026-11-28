// 修改某个账号的口令，不重建数据库：npm run passwd -- <账号> [新口令]
import { openDatabase, nowIso } from '../db.mjs';
import { hashPassword, randomPassword } from '../auth.mjs';

const username = process.argv[2];
const wanted = process.argv[3];

if (!username) {
  const db = openDatabase();
  const users = db.prepare('SELECT username, role, display_name FROM users ORDER BY role, username').all();
  console.error('用法：npm run passwd -- <账号> [新口令]');
  console.error('');
  console.error('现有账号：');
  for (const user of users) console.error(`  ${user.role.padEnd(9)} ${user.username.padEnd(22)} ${user.display_name}`);
  db.close();
  process.exit(1);
}

const db = openDatabase();
const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim());
if (!user) {
  console.error(`没有这个账号：${username}`);
  console.error('可用：npm run passwd  （不带参数时会列出全部账号）');
  db.close();
  process.exit(1);
}

const password = wanted || randomPassword();
db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), user.id);
db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
  .run(nowIso(), 'system', 'passwd', 'reset_password', user.username, '{}');

console.log(`已更新口令：${user.username}（${user.display_name}）`);
console.log(`新口令：${password}`);
if (!wanted) console.log('（随机生成。请记下来，或再次执行本命令指定自己的口令）');
db.close();
