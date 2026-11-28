import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HttpError } from './http.mjs';
import { config } from './config.mjs';
import { nowIso } from './db.mjs';

const SCRYPT = { N: 16384, r: 8, p: 1, keyLen: 64 };

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, SCRYPT.keyLen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('hex'), hash.toString('hex')].join(':');
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltHex, hashHex] = parts;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  let actual;
  try {
    actual = scryptSync(String(password), salt, expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  } catch {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function randomPassword(bytes = 9) {
  return randomBytes(bytes).toString('base64url');
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function createAuthSession(db, userId) {
  const token = randomToken();
  const created = new Date();
  const expires = new Date(created.getTime() + config.sessionTtlHours * 3600 * 1000);
  db.prepare('INSERT INTO auth_sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, userId, created.toISOString(), expires.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

export function destroyAuthSession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(token);
}

export function purgeExpiredSessions(db) {
  db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(nowIso());
}

export function userFromToken(db, token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.username, u.role, u.display_name, u.course_code, u.is_demo, s.expires_at
    FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND u.active = 1
  `).get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    destroyAuthSession(db, token);
    return null;
  }
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    courseCode: row.course_code,
    isDemo: Boolean(row.is_demo),
  };
}

export function requireUser(ctx, roles) {
  const user = ctx.user;
  if (!user) throw new HttpError(401, 'unauthenticated', '请先登录');
  if (roles && roles.length > 0 && !roles.includes(user.role)) {
    throw new HttpError(403, 'forbidden', '当前账号没有该操作权限');
  }
  return user;
}

export function anonymousLearnerCode(prefix = 'S') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return `${prefix}-${out}`;
}

/** 受试者激活码：助教分配给学生的短码，缺它不能认领 participant 编号 */
export function claimCode(length = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function blindCode(seed) {
  const digest = createHash('sha256').update(String(seed)).digest('hex');
  return `B-${digest.slice(0, 10).toUpperCase()}`;
}