// 学生端匿名编号 cookie 的签名、校验与密钥轮换。
//
// 背景：服务端原先直接按 `lc_learner` cookie 里的编号查学习者。HttpOnly 只挡住前端脚本，
// 挡不住请求方自己改 cookie：只要知道别人的匿名编号，就能读写对方的作答、订正与复测记录。
// 现在 cookie 值是 `${匿名编号}.${HMAC-SHA256(编号)}`，服务端每次请求验签，签名不对就当没登录。
//
// 密钥来源（按优先级）：
//   1. 环境变量 `LEARNER_COOKIE_SECRET`（生产部署建议显式设置，便于多实例共享与外部轮换）；
//   2. 数据库 `meta` 表的 `learner_cookie_secret`（首次启动自动生成，随备份一起走）。
// `npm run rotate-secrets` 会轮换数据库里的密钥；已发出的 cookie 随即全部失效，
// 学生重新输入一次匿名编号即可，服务端会给出明确提示。

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const LEARNER_COOKIE = 'lc_learner';
export const LEARNER_COOKIE_MAX_AGE = 30 * 24 * 3600;
const META_KEY = 'learner_cookie_secret';

function envSecret() {
  return String(process.env.LEARNER_COOKIE_SECRET || '').trim();
}

/** 读取签名密钥；数据库里没有时生成一个（并发安全：ON CONFLICT DO NOTHING 后重读）。 */
export function ensureLearnerCookieSecret(db) {
  const fromEnv = envSecret();
  if (fromEnv) return fromEnv;
  const existing = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_KEY);
  if (existing?.value) return existing.value;
  const generated = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(META_KEY, generated);
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(META_KEY)?.value || generated;
}

function sign(secret, code) {
  return createHmac('sha256', secret).update(code).digest('base64url');
}

/** 生成要写进 cookie 的签名值。 */
export function signLearnerCookie(db, code) {
  const value = String(code || '');
  return `${value}.${sign(ensureLearnerCookieSecret(db), value)}`;
}

/**
 * 校验 cookie 值。
 * @returns {string|null} 签名有效时返回匿名编号；否则返回 null。
 */
export function verifyLearnerCookie(db, raw) {
  const value = String(raw || '');
  const dot = value.lastIndexOf('.');
  if (dot <= 0 || dot === value.length - 1) return null;
  const code = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  const expected = sign(ensureLearnerCookieSecret(db), code);
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(actualBuf, expectedBuf)) return null;
  return code;
}

/** 轮换密钥：所有已发出的学生 cookie 立刻失效。返回是否生效（环境变量优先时无法轮换）。 */
export function rotateLearnerCookieSecret(db) {
  if (envSecret()) {
    return { rotated: false, reason: 'LEARNER_COOKIE_SECRET 由环境变量提供，请在部署环境轮换该变量' };
  }
  const next = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(META_KEY, next);
  return { rotated: true };
}
