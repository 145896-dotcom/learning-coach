import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';
import { openDatabase } from './db.mjs';
import { createApp } from './app.mjs';
import { COURSES } from './seed/content.mjs';
import { seedDatabase, writeCredentialsFile } from './seed/run.mjs';
import { seedKnowledge } from './seed/knowledge-run.mjs';
import { notificationCycle } from './domain/notifications.mjs';
import { runAutoBackup, ensureRecentAutoBackup } from './backup.mjs';
import { attachDeployRuntime, shutdownDeployRuntime } from './deploy-service.mjs';

// 首次冷启动：若本地数据库尚不存在且打包目录内置纯净满题库母版，优先 0 秒装载完整 17 门课题库
const prebuiltBankPath = join(config.root, 'data', 'prebuilt-full-bank.db');
if (config.dbFile !== ':memory:' && !existsSync(config.dbFile) && existsSync(prebuiltBankPath)) {
  mkdirSync(config.dataDir, { recursive: true });
  copyFileSync(prebuiltBankPath, config.dbFile);
  if (!existsSync(config.credentialsFile)) {
    try {
      writeFileSync(
        config.credentialsFile,
        [
          '# 学习陪练 · 演示后台账号口令（纯净满题库版，不含个人记录）',
          'admin                 Admin@2026',
          'teacher.english       Teacher@2026',
          'teacher.programming   Teacher@2026',
          'assistant             Assistant@2026',
          '',
        ].join('\n'),
        'utf8',
      );
    } catch { /* ignore */ }
  }
  console.log('[boot] 已从内置纯净满题库母版初始化本地数据库（17 门课完整题库，零个人记录）。');
}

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
const runtimePortFile = join(config.dataDir, 'runtime-port.txt');
let boundPort = config.port;

function writeRuntimePort(p) {
  try {
    mkdirSync(config.dataDir, { recursive: true });
    writeFileSync(runtimePortFile, String(p), 'utf8');
  } catch { /* ignore */ }
}

function clearRuntimePort() {
  try { unlinkSync(runtimePortFile); } catch { /* ignore */ }
}

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

const MAX_PORT_RETRIES = 20;
let attemptPort = config.port;
let retries = 0;

server.on('error', (err) => {
  if ((err?.code === 'EADDRINUSE' || err?.code === 'EACCES') && retries < MAX_PORT_RETRIES) {
    const prev = attemptPort;
    retries += 1;
    attemptPort = config.port + retries;
    console.warn(`[boot] 端口 ${prev} 不可用（${err.code}），自动切换到端口 ${attemptPort}…`);
    server.listen(attemptPort, config.host);
    return;
  }
  console.error(`[boot] 无法启动服务（${config.host}:${attemptPort}）：${err?.message || err}`);
  clearRuntimePort();
  process.exit(1);
});

server.on('listening', () => {
  const addr = server.address();
  boundPort = (addr && typeof addr === 'object' && addr.port) ? addr.port : attemptPort;
  attachDeployRuntime({ app, server, host: config.host, port: boundPort });
  writeRuntimePort(boundPort);
  const displayHost = (config.host === '0.0.0.0' || config.host === '::') ? '127.0.0.1' : config.host;
  const base = `http://${displayHost}:${boundPort}`;
  console.log('');
  console.log('  新生多学科学习陪练 · 本地服务已启动');
  console.log(`  学生端    ${base}/`);
  console.log(`  教师端    ${base}/staff.html`);
  console.log(`  运维台    ${base}/ops.html`);
  console.log(`  运行模式  ${config.mode === 'demo' ? '演示（含演示数据，界面有横幅提示）' : '试点'}`);
  console.log(`  数据库    ${config.dbFile}`);
  console.log(`  复测门槛  ${config.retestDelayHours} 小时 · 扩样参考线 ${config.passGapPoints} 个百分点`);
  console.log('');
});

server.listen(attemptPort, config.host);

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
  shutdownDeployRuntime();
  clearRuntimePort();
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
