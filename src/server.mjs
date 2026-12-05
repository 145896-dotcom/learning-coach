import { createServer } from 'node:http';
import { config } from './config.mjs';
import { openDatabase } from './db.mjs';
import { createApp } from './app.mjs';
import { COURSES } from './seed/content.mjs';
import { seedDatabase, writeCredentialsFile } from './seed/run.mjs';
import { seedKnowledge } from './seed/knowledge-run.mjs';
import { notificationCycle } from './domain/notifications.mjs';
import { runAutoBackup, ensureRecentAutoBackup } from './backup.mjs';

const db = openDatabase();

// 冷启动自举：演示模式下若全新空库直接 npm start，自动初始化题库、知识点并落盘后台演示口令
if (config.mode === 'demo') {
  const userCnt = db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n || 0;
  const exCnt = db.prepare('SELECT COUNT(*) AS n FROM exercises').get()?.n || 0;
  if (userCnt === 0 && exCnt === 0) {
    console.log('[boot] 检测到全新空库，正在自动初始化演示题库与知识点…');
    const seeded = seedDatabase(db);
    seedKnowledge(db);
    const credRes = writeCredentialsFile(seeded.credentials, config.credentialsFile);
    if (credRes.written) {
      console.log(`[boot] 后台演示账号口令已写入：${credRes.file}`);
    }
  }
}

// 课程目录跟随源码：改标题/摘要或新增课程不用重建数据库
const syncCourse = db.prepare(`
  INSERT INTO courses (code, name, status, summary, owner_role, sort_order)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(code) DO UPDATE SET
    name = excluded.name,
    summary = excluded.summary,
    status = excluded.status,
    owner_role = excluded.owner_role,
    sort_order = excluded.sort_order
`);
for (const course of COURSES) {
  syncCourse.run(course.code, course.name, course.status, course.summary, course.ownerRole, course.sortOrder);
}

const app = createApp({ db });
const server = createServer(app);

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.listen(config.port, config.host, () => {
  const base = `http://${config.host}:${config.port}`;
  console.log('');
  console.log('  新生多学科学习陪练 · 本地服务已启动');
  console.log(`  学生端    ${base}/`);
  console.log(`  教师端    ${base}/staff.html`);
  console.log(`  运行模式  ${config.mode === 'demo' ? '演示（含演示数据，界面有横幅提示）' : '试点'}`);
  console.log(`  数据库    ${config.dbFile}`);
  console.log(`  复测门槛  ${config.retestDelayHours} 小时 · 扩样参考线 ${config.passGapPoints} 个百分点`);
  console.log('');
});

// F12：每 10 分钟生成一次复测到期/迟测/缺测提醒（站内必写；企微/SMTP 通道配置后才外发）
function runNotificationCycle() {
  notificationCycle(db).then((result) => {
    if (result.created) console.log(`[notify] 新增站内提醒 ${result.created} 条`);
  }).catch((error) => console.error('[notify] 提醒周期失败：', error.message));
}
runNotificationCycle();
const notifyTimer = setInterval(runNotificationCycle, 10 * 60 * 1000);
notifyTimer.unref();

// 每日自动备份数据库（默认保留最近 7 份 -auto.db，不动手动备份）
const backupKeep = Math.max(1, Number(process.env.AUTO_BACKUP_KEEP || 7));
// 启动延迟 3 秒检查：若超过 24 小时无自动备份则立即补跑一次，适配本地桌面启停场景
const startupBackupTimer = setTimeout(() => {
  try {
    const res = ensureRecentAutoBackup(db, { keep: backupKeep });
    if (res.ok && !res.skipped) {
      console.log(`[backup] 启动补跑自动备份完成：${res.name}（清理旧备份 ${res.pruned?.removed || 0} 份）`);
    }
  } catch (error) {
    console.error('[backup] 启动自动备份失败：', error.message);
  }
}, 3000);
startupBackupTimer.unref();

const backupTimer = setInterval(() => {
  try {
    const res = runAutoBackup(db, { keep: backupKeep });
    if (res.ok) console.log(`[backup] 每日自动备份完成：${res.name}（清理旧备份 ${res.pruned?.removed || 0} 份）`);
  } catch (error) {
    console.error('[backup] 自动备份失败：', error.message);
  }
}, 24 * 60 * 60 * 1000);
backupTimer.unref();

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在关闭…`);
  clearTimeout(startupBackupTimer);
  clearInterval(notifyTimer);
  clearInterval(backupTimer);
  server.close(() => {
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
