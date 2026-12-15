import { HttpError, setCookie, clearCookie } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { createAuthSession, destroyAuthSession, purgeExpiredSessions, verifyPassword, requireUser } from '../auth.mjs';

const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function rateLimited(key) {
  const now = Date.now();
  const record = attempts.get(key);
  if (!record || now - record.first > WINDOW_MS) {
    if (attempts.size > 5000) attempts.clear();
    attempts.set(key, { first: now, count: 1 });
    return false;
  }
  record.count += 1;
  return record.count > MAX_ATTEMPTS;
}

export default function register(router) {
  router.post('/api/auth/login', async (ctx) => {
    const { username, password } = ctx.body || {};
    const cleanUser = typeof username === 'string' ? username.trim() : '';
    if (!cleanUser || typeof password !== 'string') {
      throw new HttpError(400, 'invalid_credentials', '请输入账号和口令');
    }
    if (rateLimited(`${ctx.ipHash}:${cleanUser.toLowerCase()}`)) {
      throw new HttpError(429, 'too_many_attempts', '尝试次数过多，请 10 分钟后再试');
    }
    const user = ctx.db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(cleanUser);
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, 'invalid_credentials', '账号或口令不正确');
    }
    purgeExpiredSessions(ctx.db);
    const session = createAuthSession(ctx.db, user.id);
    setCookie(ctx.res, 'lc_session', session.token, {
      maxAge: ctx.config.sessionTtlHours * 3600,
      expires: session.expiresAt,
      secure: Boolean(ctx.isHttps),
    });
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'login', user.username, '{}');
    return {
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        displayName: user.display_name,
        courseCode: user.course_code,
      },
    };
  });

  router.post('/api/auth/logout', async (ctx) => {
    destroyAuthSession(ctx.db, ctx.sessionToken);
    clearCookie(ctx.res, 'lc_session');
    return { ok: true };
  });

  router.get('/api/auth/me', async (ctx) => {
    const user = requireUser(ctx);
    return {
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        displayName: user.displayName,
        courseCode: user.courseCode,
      },
      mode: ctx.config.mode,
    };
  });

  // 登录前就能拿到的公开信息，用来决定要不要显示演示横幅、账号提示
  router.get('/api/public/meta', async (ctx) => ({
    mode: ctx.config.mode,
    demo: ctx.config.mode === 'demo',
    publicDemo: Boolean(ctx.config.publicDemo),
    retestDelayHours: ctx.config.retestDelayHours,
    passGapPoints: ctx.config.passGapPoints,
  }));
}

export function hashSeedReset() {
  attempts.clear();
}
