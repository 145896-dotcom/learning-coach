import { HttpError, Router, clearCookie, clientIpHash, parseCookies, readJson, resolveStatic, safeParseUrl, sendJson, serveStatic } from './http.mjs';
import { userFromToken } from './auth.mjs';
import { nowIso } from './db.mjs';
import { LEARNER_COOKIE, verifyLearnerCookie } from './domain/learner-session.mjs';
import registerAuth from './routes/auth.mjs';
import registerStudent from './routes/student.mjs';
import registerTeacher from './routes/teacher.mjs';
import registerAssistant from './routes/assistant.mjs';
import registerAdmin from './routes/admin.mjs';
import registerBooks from './routes/books.mjs';
import registerDeploy from './routes/deploy.mjs';
import { enforceSharePasscodeGate, getActiveTunnelHost } from './deploy-service.mjs';
import { config } from './config.mjs';
import { setAiUsageHook } from './ai/client.mjs';
import { recordAiUsage } from './domain/ai-usage.mjs';

const SECURITY_HEADERS = {  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};

export function createRouter() {
  const router = new Router();
  registerAuth(router);
  registerStudent(router);
  registerTeacher(router);
  registerAssistant(router);
  registerAdmin(router);
  registerBooks(router);
  registerDeploy(router);
  // 健康检查：CI 起服务后先探活，再跑冒烟
  router.get('/api/health', async () => ({ ok: true, now: nowIso() }));
  return router;
}

export function createApp({ db, appConfig = config, router = createRouter(), logger = console } = {}) {
  // AI 调用账：每次模型调用后写一行 token/延迟/用途（不含正文）
  setAiUsageHook(({ model, promptTokens, completionTokens, durationMs, context }) => {
    if (!context?.db) return;
    recordAiUsage(context.db, {
      purpose: context.purpose,
      learnerId: context.learnerId ?? null,
      model,
      promptTokens,
      completionTokens,
      latencyMs: durationMs,
    });
  });
  // 公开演示时的简单令牌桶：按 IP 限速，防止被当成免费代理刷
  const buckets = new Map();
  function allowRequest(ip) {
    if (!appConfig.publicDemo) return true;
    const limit = appConfig.requestPerMinute;
    const now = Date.now();
    const bucket = buckets.get(ip);
    if (!bucket || now - bucket.start > 60_000) {
      if (buckets.size > 5000) buckets.clear();
      buckets.set(ip, { start: now, count: 1 });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= limit;
  }
  async function buildContext(req, res, url) {
    const cookies = parseCookies(req);
    const token = cookies.lc_session || null;
    const user = userFromToken(db, token);
    // 学生编号只认服务端签过名的 cookie：请求方自己改编号会验签失败，按“未登录”处理。
    // 验签通过但库里查不到（编号被删）也算失效，避免拿旧 cookie 一直重试。
    const rawLearnerCookie = cookies[LEARNER_COOKIE] || '';
    const learnerCode = rawLearnerCookie ? verifyLearnerCookie(db, rawLearnerCookie) : null;
    const learner = learnerCode
      ? db.prepare('SELECT * FROM learners WHERE anon_code = ?').get(learnerCode) || null
      : null;
    const learnerCookieInvalid = Boolean(rawLearnerCookie) && !learner;
    if (learnerCookieInvalid) clearCookie(res, LEARNER_COOKIE);
    const method = req.method.toUpperCase();
    let body = {};
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      const length = Number(req.headers['content-length'] || 0);
      if (length > 0 || req.headers['transfer-encoding']) {
        body = await readJson(req);
      }
    }
    const ipHash = clientIpHash(req, { trustProxy: Boolean(appConfig.trustProxy) });
    return {
      req,
      res,
      url,
      method,
      pathname: url.pathname,
      query: url.searchParams,
      params: {},
      body,
      db,
      config: appConfig,
      user,
      learner,
      learnerCookieInvalid,
      sessionToken: token,
      ipHash,
      isHttps: Boolean(req.socket && req.socket.encrypted)
        || (Boolean(appConfig.trustProxy) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'),
    };
  }

  return async function handle(req, res) {
    const started = Date.now();
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);
    const method = req.method.toUpperCase();
    const ip = clientIpHash(req, { trustProxy: Boolean(appConfig.trustProxy) });

    try {
      const parsedUrl = safeParseUrl(req.url, req.headers.host);
      const pathname = parsedUrl.pathname;
      const isApi = pathname.startsWith('/api/');

      if (pathname === '/healthz' && (method === 'GET' || method === 'HEAD')) {
        sendJson(res, 200, {
          ok: true,
          mode: appConfig.mode,
          publicDemo: appConfig.publicDemo,
          uptime: Math.round(process.uptime()),
          now: nowIso(),
        }, {}, req);
        return;
      }

      if (isApi && !allowRequest(ip)) {
        sendJson(res, 429, { error: { code: 'rate_limited', message: '请求太频繁，请稍后再试' } }, { 'retry-after': '60' }, req);
        return;
      }

      if (enforceSharePasscodeGate(req, res, pathname, method)) {
        return;
      }

      // 跨源 / 同站点子域 CSRF 防护：拦截浏览器跨站写请求与 Origin 不匹配请求
      if (isApi && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
        if (sfs === 'cross-site') {
          sendJson(res, 403, { error: { code: 'csrf_blocked', message: '拒绝跨站写入请求' } }, {}, req);
          return;
        }
        const origin = String(req.headers.origin || '').trim();
        const host = String(req.headers.host || '').trim().toLowerCase();
        if (origin && host) {
          let originHost = '';
          try { originHost = new URL(origin).host.toLowerCase(); } catch { originHost = ''; }
          const activeTunnelHost = getActiveTunnelHost();
          const originAllowed = Boolean(originHost) && (originHost === host || (activeTunnelHost && originHost === activeTunnelHost));
          if (!originAllowed) {
            sendJson(res, 403, { error: { code: 'csrf_blocked', message: '请求来源与当前站点不匹配' } }, {}, req);
            return;
          }
        }
      }

      if (!isApi && method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      if (!isApi && (method === 'GET' || method === 'HEAD')) {
        const abs = resolveStatic(pathname);
        if (abs && serveStatic(req, res, abs)) return;
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('页面不存在');
        return;
      }

      const ctx = await buildContext(req, res, parsedUrl);
      const matched = router.match(method, ctx.pathname);
      if (!matched) throw new HttpError(404, 'not_found', `没有这个接口：${method} ${ctx.pathname}`);
      if (!matched.route) throw new HttpError(405, 'method_not_allowed', `该地址不支持 ${method}`);
      ctx.params = matched.params;
      const result = await matched.route.handler(ctx);
      if (res.writableEnded || res.headersSent) return;
      sendJson(res, 200, result ?? { ok: true }, {}, req);
    } catch (error) {
      if (res.writableEnded || res.headersSent) return;
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: { code: error.code, message: error.message, details: error.details ?? null } }, {}, req);
        return;
      }
      logger.error(`[${nowIso()}] ${method} ${req.url} ->`, error);
      sendJson(res, 500, { error: { code: 'internal_error', message: '服务器内部错误，请查看控制台日志' } }, {}, req);
    } finally {
      const ms = Date.now() - started;
      if (ms > 1500) logger.warn(`[slow] ${method} ${req.url} ${ms}ms`);
    }
  };
}
