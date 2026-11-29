import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const file = resolve(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length > 1 && ((value[0] === '"' && value.at(-1) === '"') || (value[0] === "'" && value.at(-1) === "'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadDotEnv();

const toInt = (value, fallback) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
};

const dataDir = resolve(ROOT, process.env.DATA_DIR || 'data');

// 只填 AI_API_KEY 也能用：默认走 DeepSeek 的 OpenAI 兼容接口
const aiKey = (process.env.AI_API_KEY || '').trim();
const aiBaseUrl = (process.env.AI_BASE_URL || '').trim() || (aiKey ? 'https://api.deepseek.com' : '');
const aiModel = (process.env.AI_MODEL || '').trim() || (aiKey ? 'deepseek-chat' : '');

export const config = {
  mode: (process.env.APP_MODE || 'demo').toLowerCase() === 'pilot' ? 'pilot' : 'demo',
  // 公开演示：开启后全站限流、模型调用有日额度，界面上也会明说“随时清空”
  publicDemo: /^(1|true|yes|on)$/i.test(process.env.PUBLIC_DEMO || ''),
  // 仅当显式部署在可信反向代理（如 Caddy/Nginx）后时开启，才信任 X-Forwarded-For / X-Forwarded-Proto
  trustProxy: /^(1|true|yes|on)$/i.test(process.env.TRUST_PROXY || ''),
  requestPerMinute: toInt(process.env.REQUEST_PER_MINUTE, 180),
  aiDailyCalls: toInt(process.env.AI_DAILY_CALLS, 600),
  aiPerIpCalls: toInt(process.env.AI_PER_IP_HOURLY, 40),
  host: process.env.HOST || '127.0.0.1',
  port: toInt(process.env.PORT, 5178),
  root: ROOT,
  dataDir,
  dbFile: resolve(dataDir, 'learning-coach.db'),
  backupDir: resolve(dataDir, 'backups'),
  credentialsFile: resolve(dataDir, 'demo-credentials.txt'),
  retestDelayHours: toInt(process.env.RETEST_DELAY_HOURS, 48),
  // 应测时刻之后的“按时”宽限：在 dueAt + 这个小时数内提交仍算按时。
  retestOnTimeGraceHours: Math.max(0, toInt(process.env.RETEST_ON_TIME_GRACE_HOURS, 24)),
  // 迟测窗口：超过按时宽限、但还没超过 dueAt + 这个小时数，仍可提交，只标记迟到（不改判）。
  // 设 0 等价于严格 48 小时门槛（迟测窗口关闭）。
  retestLateHours: Math.max(0, toInt(process.env.RETEST_LATE_HOURS, 72)),
  passGapPoints: Number.parseFloat(process.env.PASS_GAP_POINTS || '15'),
  spotCheckPercent: toInt(process.env.SPOT_CHECK_PERCENT, 10),
  // 个人数据保留期（天）：超过这个时间未活跃的学习者可由 npm run purge-data 清理
  dataRetentionDays: Math.max(1, toInt(process.env.DATA_RETENTION_DAYS, 90)),
  // 提醒通道（可选，默认关闭；站内提醒始终写库）
  notify: {
    wecomWebhook: (process.env.NOTIFY_WECOM_WEBHOOK || '').trim(),
    smtp: {
      host: (process.env.NOTIFY_SMTP_HOST || '').trim(),
      port: toInt(process.env.NOTIFY_SMTP_PORT, 465),
      user: (process.env.NOTIFY_SMTP_USER || '').trim(),
      pass: process.env.NOTIFY_SMTP_PASS || '',
      to: (process.env.NOTIFY_SMTP_TO || '').trim(),
    },
  },
  sessionTtlHours: 12,
  maxBodyBytes: 256 * 1024,
  ai: {
    baseUrl: aiBaseUrl,
    apiKey: aiKey,
    model: aiModel,
    timeoutMs: toInt(process.env.AI_TIMEOUT_MS, 20000),
    // 成本估算单价（元 / 百万 token）；默认 0 表示只记 token 不估钱
    priceInPerM: Number(process.env.AI_PRICE_IN_PER_M || 0),
    priceOutPerM: Number(process.env.AI_PRICE_OUT_PER_M || 0),
  },
  bootstrapAccounts: {
    admin: { username: process.env.ADMIN_USERNAME || 'admin', password: process.env.ADMIN_PASSWORD || '', role: 'admin', displayName: '系统管理员' },
    teacherEnglish: { username: process.env.TEACHER_ENGLISH_USERNAME || 'teacher.english', password: process.env.TEACHER_ENGLISH_PASSWORD || '', role: 'teacher', displayName: '大学英语任课教师', course: 'english' },
    teacherProgramming: { username: process.env.TEACHER_PROGRAMMING_USERNAME || 'teacher.programming', password: process.env.TEACHER_PROGRAMMING_PASSWORD || '', role: 'teacher', displayName: '程序设计任课教师', course: 'programming' },
    assistant: { username: process.env.ASSISTANT_USERNAME || 'assistant', password: process.env.ASSISTANT_PASSWORD || '', role: 'assistant', displayName: '试点助教' },
  },
};