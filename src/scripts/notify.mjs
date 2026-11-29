// 提醒周期 CLI：npm run notify [--dry-run]
// 生成复测到期/迟测/缺测站内提醒；配置了企微 webhook 或 SMTP 时一并外发。

import { openDatabase } from '../db.mjs';
import { generateNotifications, dispatchNotifications, notificationChannels } from '../domain/notifications.mjs';

const dryRun = process.argv.includes('--dry-run');
const db = openDatabase();
const channels = notificationChannels();
const generated = generateNotifications(db);
console.log(`扫描完成：${generated.scanned} 名受试者；新增站内提醒 ${generated.created} 条（关闭提醒 ${generated.skippedOptOut} 人）`);
console.log(`通道：站内=可用，企微=${channels.wecom ? '已配置' : '未配置'}，SMTP=${channels.smtp ? '已配置' : '未配置'}`);
if (!dryRun && (channels.wecom || channels.smtp)) {
  const dispatched = await dispatchNotifications(db);
  console.log(`外发：成功 ${dispatched.sent} 条，失败 ${dispatched.failed} 条`);
}
db.close();
