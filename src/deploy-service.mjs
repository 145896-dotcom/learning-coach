import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.mjs';
import { nowIso, audit } from './db.mjs';
import { seedDatabase, writeCredentialsFile } from './seed/run.mjs';
import { seedKnowledge } from './seed/knowledge-run.mjs';
import { parseCookies, setCookie, sendJson } from './http.mjs';

const execFileAsync = promisify(execFile);

export const SHARE_PASS_COOKIE = 'lc_share_pass';
const PINGGY_FREE_TTL_SEC = 60 * 60; // Pinggy 免费隧道约 60 分钟有效期

const runtime = {
  app: null,
  server: null,
  host: config.host,
  port: config.port,
  lanListeners: new Map(), // ip -> http.Server
  lanErrors: [], // [{ ip, code, message }]
  exitHookBound: false,
};

const tunnelState = {
  status: 'stopped', // stopped | starting | running | error
  publicUrl: '',
  publicHost: '',
  provider: '',
  message: '',
  startedAt: null,
  expiresAt: null,
  passcodeEnabled: true,
  passcode: '',
  cookieToken: '',
  proc: null,
  timer: null,
};

function generatePasscode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function bindExitCleanupOnce() {
  if (runtime.exitHookBound) return;
  runtime.exitHookBound = true;
  process.on('exit', () => {
    if (tunnelState.proc) {
      try { tunnelState.proc.kill(); } catch { /* ignore */ }
      tunnelState.proc = null;
    }
  });
}

export function attachDeployRuntime({ app, server, host = config.host, port = config.port } = {}) {
  runtime.app = app || null;
  runtime.server = server || null;
  runtime.host = host || '127.0.0.1';
  runtime.port = Number(port || config.port || 5178);
  runtime.lanErrors = [];
  bindExitCleanupOnce();
}

export function resetDeployRuntimeForTest() {
  shutdownDeployRuntime();
  runtime.app = null;
  runtime.server = null;
  runtime.host = config.host;
  runtime.port = config.port;
  runtime.lanErrors = [];
}

export function shutdownDeployRuntime() {
  stopPublicTunnel();
  stopExtraLanListeners();
}

export function stopExtraLanListeners() {
  for (const srv of runtime.lanListeners.values()) {
    try { srv.close(); } catch { /* ignore */ }
  }
  runtime.lanListeners.clear();
  runtime.lanErrors = [];
}

export function detectLanIps() {
  const ips = [];
  try {
    const nets = networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      for (const info of ifaces || []) {
        if (info && info.family === 'IPv4' && !info.internal && info.address) {
          ips.push(info.address);
        }
      }
    }
  } catch { /* ignore */ }
  return [...new Set(ips)];
}

export function detectLanUrls(port = runtime.port || config.port || 5178) {
  return detectLanIps().map((ip) => `http://${ip}:${port}`);
}

function isLoopbackAddress(addr = '') {
  const clean = String(addr || '').trim();
  return clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
}

export function isDirectLocalOrAdmin(ctx) {
  if (ctx?.config?.publicDemo) return false;
  if (ctx?.user?.role === 'admin') return true;
  const remoteAddr = ctx?.req?.socket?.remoteAddress || '';
  const hasForwarded = Boolean(ctx?.req?.headers?.['x-forwarded-for']);
  const hostHeader = String(ctx?.req?.headers?.host || '').trim();
  const isLocalHostHeader = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(hostHeader);
  return isLoopbackAddress(remoteAddr) && !hasForwarded && isLocalHostHeader;
}

/** 针对写操作额外强化 CSRF 校验：拦截跨站 Origin、Origin: null、Sec-Fetch-Site 非同源，并强制 JSON Content-Type。 */
export function assertDeployWriteOriginAndJson(ctx) {
  const headers = ctx?.req?.headers || {};
  const sfs = String(headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') {
    return { ok: false, code: 'csrf_blocked', message: '拒绝跨站部署写入请求（Sec-Fetch-Site）' };
  }
  const origin = String(headers.origin || '').trim();
  const host = String(headers.host || '').trim().toLowerCase();
  if (origin) {
    if (origin.toLowerCase() === 'null') {
      return { ok: false, code: 'csrf_blocked', message: '拒绝匿名沙箱来源（Origin: null）的部署请求' };
    }
    let originHost = '';
    try { originHost = new URL(origin).host.toLowerCase(); } catch { originHost = ''; }
    if (!originHost || !host || originHost !== host) {
      return { ok: false, code: 'csrf_blocked', message: '请求来源 Origin 与当前站点不匹配' };
    }
  }
  const ct = String(headers['content-type'] || '').trim().toLowerCase();
  if (!ct.includes('application/json') && !ct.includes('+json')) {
    return { ok: false, code: 'unsupported_media_type', message: '部署写入接口必须使用 application/json 请求头' };
  }
  return { ok: true };
}

function isWildcardHost(host) {
  const h = String(host || '').trim();
  return h === '0.0.0.0' || h === '::' || h === '';
}

function effectivePort(ctx) {
  const addr = runtime.server?.address?.();
  if (addr && typeof addr === 'object' && addr.port) return addr.port;
  const hostHeader = String(ctx?.req?.headers?.host || '');
  const m = /:(\d+)$/.exec(hostHeader);
  if (m) return Number(m[1]);
  return Number(runtime.port || ctx?.config?.port || 5178);
}

function dbCounts(db) {
  const safeCount = (table) => {
    try {
      return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n || 0);
    } catch {
      return 0;
    }
  };
  return {
    courses: safeCount('courses'),
    exercises: safeCount('exercises'),
    knowledgePoints: safeCount('knowledge_points'),
    books: safeCount('books'),
  };
}

function getStartupShortcutPath() {
  if (process.platform !== 'win32') return '';
  const appData = process.env.APPDATA || '';
  if (!appData) return '';
  return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'LearningCoach-Server.lnk');
}

function isAutoStartEnabled() {
  const p = getStartupShortcutPath();
  return Boolean(p && existsSync(p));
}

function publicTunnelSnapshot({ includeSecret = false } = {}) {
  const snap = {
    status: tunnelState.status,
    publicUrl: tunnelState.publicUrl,
    provider: tunnelState.provider,
    message: tunnelState.message,
    startedAt: tunnelState.startedAt,
    expiresAt: tunnelState.expiresAt,
    passcodeEnabled: Boolean(tunnelState.passcodeEnabled),
  };
  if (includeSecret && tunnelState.passcode) {
    snap.passcode = tunnelState.passcode;
  }
  return snap;
}

export function getDeployStatus(db, ctx) {
  const port = effectivePort(ctx);
  const publicDemo = Boolean(ctx?.config?.publicDemo);
  const canControlHost = isDirectLocalOrAdmin(ctx);
  const counts = dbCounts(db);
  const lanIps = publicDemo ? [] : detectLanIps();
  const lanUrls = lanIps.map((ip) => `http://${ip}:${port}`);
  const wildcard = isWildcardHost(runtime.host);
  const boundLanUrls = wildcard
    ? lanUrls
    : [...runtime.lanListeners.keys()].map((ip) => `http://${ip}:${port}`);
  const lanActive = !publicDemo && (wildcard || runtime.lanListeners.size > 0);
  const canToggleLan = canControlHost && !wildcard && Boolean(runtime.app);
  const localUrl = `http://127.0.0.1:${port}`;
  const reqHost = String(ctx?.req?.headers?.host || '').trim();
  const currentOriginUrl = reqHost ? `${ctx?.isHttps ? 'https' : 'http'}://${reqHost}` : localUrl;
  const primaryShareUrl = tunnelState.status === 'running' && tunnelState.publicUrl
    ? tunnelState.publicUrl
    : (boundLanUrls[0] || (lanActive ? lanUrls[0] : '') || currentOriginUrl);

  const lanErrorSummary = runtime.lanErrors.length
    ? runtime.lanErrors.map((e) => `${e.ip}(${e.code})`).join('、')
    : '';

  const checks = [
    {
      key: 'runtime',
      label: `Node ${process.version} 与 SQLite 就绪`,
      ok: true,
    },
    {
      key: 'content',
      label: counts.exercises > 0
        ? `${counts.courses} 门课程 · ${counts.exercises} 道题库就绪`
        : '当前题库为空，请执行 npm run seed -- --force 重建演示题库',
      ok: counts.courses > 0 && counts.exercises > 0,
    },
    {
      key: 'lan',
      label: publicDemo
        ? '公开演示环境（仅提供当前网址访问）'
        : lanActive
          ? `本机与局域网共享已开启（${boundLanUrls.length || lanUrls.length} 个地址）`
          : lanErrorSummary
            ? `局域网绑定失败：${lanErrorSummary}`
            : (lanUrls.length ? '当前仅本机可访问（点下方可开启局域网共享）' : '本机服务已就绪（未检测到局域网 IP）'),
      ok: publicDemo ? true : (lanActive || (!lanUrls.length && !lanErrorSummary)),
    },
  ];

  const firewallCmd = process.platform === 'win32'
    ? `netsh advfirewall firewall add rule name="LearningCoach-${port}" dir=in action=allow protocol=TCP localport=${port} profile=private`
    : '';

  return {
    ok: true,
    mode: ctx?.config?.mode || config.mode,
    publicDemo,
    port,
    host: publicDemo ? '' : runtime.host,
    localUrl: publicDemo ? currentOriginUrl : localUrl,
    currentOriginUrl,
    lanUrls: publicDemo ? [] : (lanActive ? (boundLanUrls.length ? boundLanUrls : lanUrls) : lanUrls),
    boundLanUrls: publicDemo ? [] : boundLanUrls,
    lanErrors: publicDemo ? [] : runtime.lanErrors,
    primaryShareUrl,
    lanActive,
    canToggleLan,
    canControlHost,
    autoStartEnabled: canControlHost ? isAutoStartEnabled() : false,
    platform: process.platform,
    counts,
    checks,
    tunnel: publicTunnelSnapshot({ includeSecret: canControlHost }),
    firewallCmd,
    renderDeployUrl: 'https://render.com/deploy?repo=https://github.com/145896-dotcom/learning-coach',
    dockerCmd: 'docker run -d --name learning-coach -p 5178:5178 -v lc_data:/data --restart unless-stopped learning-coach:latest',
    dockerComposeCmd: 'docker compose -f deploy/docker-compose.yml up -d',
    now: nowIso(),
  };
}

export async function bindExtraLanListeners(port, { ipsOverride = null, appHandler = runtime.app } = {}) {
  runtime.lanErrors = [];
  if (isWildcardHost(runtime.host)) {
    return { bound: detectLanIps(), newlyBound: 0, errors: [], alreadyWildcard: true };
  }
  if (!appHandler) {
    const ips = ipsOverride || detectLanIps();
    if (ips.length) {
      runtime.lanErrors = [{ ip: ips[0], code: 'NO_RUNTIME', message: '当前实例未挂载独立 HTTP 运行时，无法动态监听局域网网卡' }];
    }
    return { bound: [], newlyBound: 0, errors: runtime.lanErrors, alreadyWildcard: false };
  }
  const ips = ipsOverride || detectLanIps();
  const bound = [];
  let newlyBound = 0;
  for (const ip of ips) {
    if (runtime.lanListeners.has(ip)) {
      bound.push(ip);
      continue;
    }
    const extra = createServer(appHandler);
    extra.on('clientError', (_err, socket) => {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    });
    const res = await new Promise((resolve) => {
      const onError = (err) => {
        extra.removeListener('listening', onListening);
        resolve({ ok: false, code: err?.code || 'ERR_LISTEN', message: err?.message || '监听失败' });
      };
      const onListening = () => {
        extra.removeListener('error', onError);
        runtime.lanListeners.set(ip, extra);
        resolve({ ok: true });
      };
      extra.once('error', onError);
      extra.once('listening', onListening);
      try {
        extra.listen(port, ip);
      } catch (err) {
        resolve({ ok: false, code: err?.code || 'ERR_LISTEN', message: err?.message || '监听失败' });
      }
    });
    if (res.ok) {
      bound.push(ip);
      newlyBound += 1;
    } else {
      runtime.lanErrors.push({ ip, code: res.code, message: res.message });
    }
  }
  return { bound, newlyBound, errors: runtime.lanErrors, alreadyWildcard: false };
}

export async function runOneClickDeploy(db, ctx, { enableLan = true } = {}) {
  const countsBefore = dbCounts(db);
  let autoSeeded = false;
  let seedSkippedEmpty = false;
  if (countsBefore.courses === 0 || countsBefore.exercises === 0) {
    const seeded = seedDatabase(db);
    if (!seeded?.skipped) {
      seedKnowledge(db);
      if (Array.isArray(seeded?.credentials) && seeded.credentials.length) {
        writeCredentialsFile(seeded.credentials, ctx?.config?.credentialsFile || config.credentialsFile);
      }
      autoSeeded = true;
    } else {
      seedSkippedEmpty = true;
    }
  }

  const port = effectivePort(ctx);
  let lanResult = { bound: [], newlyBound: 0, errors: [], alreadyWildcard: isWildcardHost(runtime.host) };
  if (enableLan) {
    lanResult = await bindExtraLanListeners(port);
  }

  // 仅在状态实际发生变更时写入审计日志，防止开关弹窗刷屏
  if (autoSeeded || lanResult.newlyBound > 0) {
    const actor = ctx?.user ? { actorKind: ctx.user.role, actorName: ctx.user.username } : { actorKind: 'local', actorName: 'localhost' };
    try {
      audit(db, {
        ...actor,
        action: 'one_click_deploy',
        target: `port:${port}`,
        detail: { autoSeeded, newlyBound: lanResult.newlyBound, errorCount: lanResult.errors.length },
      });
    } catch { /* ignore audit failure on read-only test db */ }
  }

  const status = getDeployStatus(db, ctx);
  return {
    ...status,
    ready: status.checks.every((c) => c.ok),
    autoSeeded,
    seedSkippedEmpty,
  };
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

export function parseTunnelUrl(chunk) {
  const clean = stripAnsi(chunk);
  const cf = clean.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  if (cf) return cf[0];
  const pinggy = clean.match(/https:\/\/[a-z0-9.-]+\.(?:pinggy\.link|a\.free\.pinggy\.link|pinggy\.io|lhr\.life|localhost\.run)/i);
  if (pinggy) return pinggy[0];
  return '';
}

function findLocalCloudflared() {
  const candidates = [
    join(config.root, 'cloudflared.exe'),
    join(config.root, 'cloudflared'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return '';
}

export function stopPublicTunnel() {
  if (tunnelState.timer) {
    clearTimeout(tunnelState.timer);
    tunnelState.timer = null;
  }
  if (tunnelState.proc) {
    try { tunnelState.proc.kill(); } catch { /* ignore */ }
    tunnelState.proc = null;
  }
  tunnelState.status = 'stopped';
  tunnelState.publicUrl = '';
  tunnelState.publicHost = '';
  tunnelState.provider = '';
  tunnelState.message = '';
  tunnelState.startedAt = null;
  tunnelState.expiresAt = null;
  tunnelState.passcode = '';
  tunnelState.cookieToken = '';
  return publicTunnelSnapshot({ includeSecret: true });
}

export function setTunnelPasscodeEnabled(enabled) {
  tunnelState.passcodeEnabled = Boolean(enabled);
  if (tunnelState.passcodeEnabled && (tunnelState.status === 'running' || tunnelState.status === 'starting')) {
    if (!tunnelState.passcode) tunnelState.passcode = generatePasscode();
    if (!tunnelState.cookieToken) tunnelState.cookieToken = randomBytes(24).toString('hex');
  }
  return publicTunnelSnapshot({ includeSecret: true });
}

export function startPublicTunnel({ port = runtime.port || config.port || 5178, passcodeEnabled = true, spawnSpec = null } = {}) {
  if (tunnelState.status === 'running' || tunnelState.status === 'starting') {
    return publicTunnelSnapshot({ includeSecret: true });
  }
  stopPublicTunnel();
  bindExitCleanupOnce();

  let cmd;
  let args;
  let provider;
  let isPinggy = false;

  if (spawnSpec && spawnSpec.cmd) {
    cmd = spawnSpec.cmd;
    args = spawnSpec.args || [];
    provider = spawnSpec.provider || 'Custom Tunnel';
  } else {
    const cfBin = findLocalCloudflared();
    if (cfBin) {
      cmd = cfBin;
      args = ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'];
      provider = 'Cloudflare Quick Tunnel';
    } else {
      isPinggy = true;
      cmd = 'ssh';
      const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null';
      args = [
        '-p', '443',
        '-R', `0:127.0.0.1:${port}`,
        '-t', '-t',
        '-o', 'StrictHostKeyChecking=no',
        '-o', `UserKnownHostsFile=${nullDev}`,
        '-o', 'PreferredAuthentications=none,keyboard-interactive',
        '-o', 'BatchMode=no',
        '-o', 'ServerAliveInterval=20',
        '-o', 'ConnectTimeout=12',
        'a.pinggy.io',
      ];
      provider = 'Pinggy SSH 免费隧道';
    }
  }

  tunnelState.status = 'starting';
  tunnelState.provider = provider;
  tunnelState.message = '正在建立公网 HTTPS 通道，请稍候 3–8 秒…';
  tunnelState.publicUrl = '';
  tunnelState.publicHost = '';
  tunnelState.startedAt = nowIso();
  tunnelState.expiresAt = isPinggy ? new Date(Date.now() + PINGGY_FREE_TTL_SEC * 1000).toISOString() : null;
  tunnelState.passcodeEnabled = Boolean(passcodeEnabled);
  tunnelState.passcode = generatePasscode();
  tunnelState.cookieToken = randomBytes(24).toString('hex');

  let proc;
  try {
    proc = spawn(cmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: false,
    });
  } catch (err) {
    tunnelState.status = 'error';
    tunnelState.message = `无法启动隧道进程：${err.message || '未知错误'}`;
    return publicTunnelSnapshot({ includeSecret: true });
  }

  tunnelState.proc = proc;
  // Pinggy 免费模式如出现空口令/回车提示，自动发送回车避免挂起
  if (isPinggy && proc.stdin?.writable) {
    const kick = setTimeout(() => {
      if (tunnelState.proc === proc && tunnelState.status === 'starting' && proc.stdin?.writable) {
        try { proc.stdin.write('\n'); } catch { /* ignore */ }
      }
    }, 1200);
    kick.unref?.();
  }

  const onData = (buf) => {
    const url = parseTunnelUrl(buf.toString('utf8'));
    if (url && tunnelState.proc === proc) {
      if (tunnelState.timer) { clearTimeout(tunnelState.timer); tunnelState.timer = null; }
      tunnelState.status = 'running';
      tunnelState.publicUrl = url;
      try { tunnelState.publicHost = new URL(url).host.toLowerCase(); } catch { tunnelState.publicHost = ''; }
      tunnelState.message = '公网链接已就绪，外网设备可直接打开或扫码访问';
    }
  };
  proc.stdout?.on('data', onData);
  proc.stderr?.on('data', onData);

  proc.on('error', (err) => {
    if (tunnelState.proc !== proc) return;
    if (tunnelState.timer) { clearTimeout(tunnelState.timer); tunnelState.timer = null; }
    tunnelState.proc = null;
    tunnelState.status = 'error';
    tunnelState.message = `启动 ${cmd} 失败：${err.message || '未找到可执行文件'}`;
  });

  proc.on('exit', (code) => {
    if (tunnelState.proc !== proc) return;
    if (tunnelState.timer) { clearTimeout(tunnelState.timer); tunnelState.timer = null; }
    tunnelState.proc = null;
    if (tunnelState.status === 'starting') {
      tunnelState.status = 'error';
      tunnelState.message = `公网隧道未能连上（退出码 ${code ?? '未知'}），可检查网络或改用局域网扫码 / Render 云部署`;
    } else if (tunnelState.status === 'running') {
      tunnelState.status = 'stopped';
      tunnelState.publicUrl = '';
      tunnelState.publicHost = '';
      tunnelState.message = '公网隧道已断开，可随时重新开启';
    }
  });

  tunnelState.timer = setTimeout(() => {
    if (tunnelState.proc === proc && tunnelState.status === 'starting') {
      try { proc.kill(); } catch { /* ignore */ }
      tunnelState.proc = null;
      tunnelState.status = 'error';
      tunnelState.message = '公网隧道连接超时（25 秒），请检查校园网是否限制外部 SSH/443 端口，或改用局域网扫码 / Render 云端部署';
    }
  }, 25000);
  tunnelState.timer.unref?.();

  return publicTunnelSnapshot({ includeSecret: true });
}

function safeEqualText(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** 校验并签发公网隧道 6 位访问口令 Cookie */
export function verifyAndIssueSharePasscode(res, code, { isHttps = false } = {}) {
  if (tunnelState.status !== 'running' || !tunnelState.passcodeEnabled) {
    return { ok: true, skipped: true };
  }
  const clean = String(code || '').trim().toUpperCase();
  if (!safeEqualText(clean, tunnelState.passcode)) {
    return { ok: false, message: '6 位访问口令不正确，请向分享者核对' };
  }
  setCookie(res, SHARE_PASS_COOKIE, tunnelState.cookieToken, {
    maxAge: 12 * 3600,
    httpOnly: true,
    sameSite: 'Lax',
    secure: Boolean(isHttps),
  });
  return { ok: true };
}

export function getActiveTunnelHost() {
  return tunnelState.status === 'running' ? tunnelState.publicHost : '';
}

function isRequestViaPublicTunnel(req) {
  if (tunnelState.status !== 'running' || !tunnelState.passcodeEnabled) return false;
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  if (tunnelState.publicHost && hostHeader === tunnelState.publicHost) return true;
  // Pinggy / Cloudflare 隧道转发的请求会带转发代理头，即使 Host 被重写为 127.0.0.1 也应拦截
  if (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers['cf-connecting-ip']) {
    return true;
  }
  return false;
}

const SHARE_UNLOCK_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>输入访问口令 · 学习陪练</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f8f9fb;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#111318}
.card{width:min(92vw,380px);background:#fff;border:1px solid rgba(17,19,24,.1);border-radius:16px;padding:28px;box-shadow:0 16px 40px rgba(17,19,24,.08)}
h1{font-size:20px;margin:0 0 8px}p{font-size:13.5px;color:#606776;margin:0 0 18px;line-height:1.6}
input{width:100%;box-sizing:border-box;font-size:20px;letter-spacing:.28em;text-align:center;text-transform:uppercase;padding:12px;border-radius:10px;border:1.5px solid #cbd5e1;outline:none;font-family:ui-monospace,Consolas,monospace}
input:focus{border-color:#0284c7}
button{width:100%;margin-top:14px;padding:11px;border:none;border-radius:999px;background:linear-gradient(135deg,#0d9488,#0284c7,#4f46e5);color:#fff;font-size:15px;font-weight:600;cursor:pointer}
.err{margin-top:10px;font-size:13px;color:#c62a2f;min-height:18px;text-align:center}
</style></head><body>
<div class="card"><h1>🔒 公网分享访问验证</h1>
<p>当前链接已开启 6 位临时访问口令保护，请输入分享者在「一键部署」弹窗中展示的口令。</p>
<form id="f"><input id="c" maxlength="6" autocomplete="off" placeholder="6位口令" required>
<button type="submit">验证并进入学习台</button><div id="e" class="err"></div></form></div>
<script src="/lib/share-unlock.js" defer></script></body></html>`;

/** 返回 true 表示已拦截并写完响应，调用方应直接 return。 */
export function enforceSharePasscodeGate(req, res, pathname, method) {
  if (!isRequestViaPublicTunnel(req)) return false;
  if (pathname === '/healthz' || pathname === '/api/deploy/share-unlock' || pathname === '/lib/share-unlock.js') return false;
  if (/\.(?:css|png|ico|svg|woff2?|webmanifest)$/i.test(pathname)) return false;
  const cookies = parseCookies(req);
  if (safeEqualText(cookies[SHARE_PASS_COOKIE], tunnelState.cookieToken)) return false;
  if (pathname.startsWith('/api/')) {
    sendJson(res, 401, { error: { code: 'share_passcode_required', message: '该公网分享链接需要输入 6 位访问口令' } }, {}, req);
    return true;
  }
  if (method === 'GET' || method === 'HEAD') {
    res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(method === 'HEAD' ? '' : SHARE_UNLOCK_HTML);
    return true;
  }
  sendJson(res, 401, { error: { code: 'share_passcode_required', message: '需要访问口令' } }, {}, req);
  return true;
}

export async function createDesktopShortcut() {
  if (process.platform !== 'win32') {
    return { ok: false, reason: '桌面快捷方式自动创建仅支持 Windows 系统' };
  }
  const launchVbs = join(config.root, 'scripts', 'launch-app.vbs');
  const iconIco = join(config.root, 'public', 'app-icon.ico');
  const psScript = [
    '$Wsh = New-Object -ComObject WScript.Shell;',
    '$Desktop = [Environment]::GetFolderPath("Desktop");',
    '$Lnk = Join-Path $Desktop "学习陪练.lnk";',
    '$Sc = $Wsh.CreateShortcut($Lnk);',
    '$Sc.TargetPath = "wscript.exe";',
    `$Sc.Arguments = '"${launchVbs.replace(/'/g, "''")}"';`,
    `$Sc.WorkingDirectory = '${config.root.replace(/'/g, "''")}';`,
    '$Sc.Description = "学习陪练 · 多学科 AI 导师（一键启动）";',
    existsSync(iconIco)
      ? `$Sc.IconLocation = '${iconIco.replace(/'/g, "''")},0';`
      : '$Sc.IconLocation = "$env:SystemRoot\\System32\\shell32.dll,220";',
    '$Sc.Save();',
    'Write-Output $Lnk;',
  ].join(' ');
  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript,
  ], { windowsHide: true, timeout: 15000 });
  return { ok: true, path: stdout.trim() };
}

export async function setWindowsAutoStart(enabled) {
  if (process.platform !== 'win32') {
    return { ok: false, reason: '开机后台自启开关仅支持 Windows 系统' };
  }
  const lnkPath = getStartupShortcutPath();
  if (!lnkPath) return { ok: false, reason: '未检测到 Windows 启动文件夹路径' };
  if (!enabled) {
    const psRemove = `if (Test-Path '${lnkPath.replace(/'/g, "''")}') { Remove-Item -Path '${lnkPath.replace(/'/g, "''")}' -Force }`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psRemove], { windowsHide: true, timeout: 10000 });
    return { ok: true, enabled: false, path: lnkPath };
  }
  const hiddenVbs = join(config.root, 'scripts', 'start-hidden.vbs');
  const iconIco = join(config.root, 'public', 'app-icon.ico');
  const psAdd = [
    '$Wsh = New-Object -ComObject WScript.Shell;',
    `$Sc = $Wsh.CreateShortcut('${lnkPath.replace(/'/g, "''")}');`,
    '$Sc.TargetPath = "wscript.exe";',
    `$Sc.Arguments = '"${hiddenVbs.replace(/'/g, "''")}"';`,
    `$Sc.WorkingDirectory = '${config.root.replace(/'/g, "''")}';`,
    '$Sc.Description = "学习陪练后台服务开机自启动";',
    existsSync(iconIco)
      ? `$Sc.IconLocation = '${iconIco.replace(/'/g, "''")},0';`
      : '$Sc.IconLocation = "$env:SystemRoot\\System32\\shell32.dll,220";',
    '$Sc.Save();',
  ].join(' ');
  await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psAdd], { windowsHide: true, timeout: 15000 });
  return { ok: true, enabled: true, path: lnkPath };
}
