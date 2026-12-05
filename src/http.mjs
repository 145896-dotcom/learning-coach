import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createGzip, gzipSync } from 'node:zlib';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { config, ROOT } from './config.mjs';

export const PUBLIC_DIR = resolve(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function fail(status, code, message, details) {
  throw new HttpError(status, code, message, details);
}

export function safeParseUrl(rawUrl, hostHeader = '127.0.0.1') {
  const raw = String(rawUrl || '/');
  // 拒绝协议相对路径（如 //evil.com 或 //%00）被 WHATWG URL 误判为主机名或抛出未捕获 TypeError
  if (/^\/\//.test(raw) || /[\u0000-\u001f\u007f]/.test(raw)) {
    throw new HttpError(400, 'invalid_uri', '请求路径格式无效');
  }
  const safeHost = /^[A-Za-z0-9._:\-[\]]+$/.test(String(hostHeader || '')) ? String(hostHeader) : '127.0.0.1';
  try {
    return new URL(raw, `http://${safeHost}`);
  } catch {
    throw new HttpError(400, 'invalid_uri', '请求路径格式无效');
  }
}

export function sendJson(res, status, payload, extraHeaders = {}, req = null) {
  const body = JSON.stringify(payload ?? null);
  const isHead = req && String(req.method || '').toUpperCase() === 'HEAD';
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  };
  const acceptsGzip = !isHead && req && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (acceptsGzip && body.length > 1024) {
    const compressed = gzipSync(Buffer.from(body, 'utf8'));
    headers['content-encoding'] = 'gzip';
    headers.vary = 'Accept-Encoding';
    headers['content-length'] = compressed.length;
    res.writeHead(status, headers);
    res.end(compressed);
    return;
  }
  headers['content-length'] = Buffer.byteLength(body);
  res.writeHead(status, headers);
  res.end(isHead ? undefined : body);
}

export function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' });
  res.end(text);
}

export function readBody(req, limit = config.maxBodyBytes) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'payload_too_large', '提交内容过长'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolvePromise(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req) {
  const ct = String(req.headers['content-type'] || '').trim().toLowerCase();
  if (ct && !ct.includes('application/json') && !ct.includes('+json')) {
    throw new HttpError(415, 'unsupported_media_type', '请求体必须使用 application/json 格式');
  }
  const raw = await readBody(req);
  if (raw.length === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体不是合法 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'invalid_json', '请求体必须是 JSON 对象');
  }
  return parsed;
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      // 畸形百分号编码（如 %ZZ）不该把请求打成 500，直接忽略这个 cookie
      out[key] = '';
    }
  }
  return out;
}

export function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path || '/'}`, 'HttpOnly', 'SameSite=Lax'];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.expires) parts.push(`Expires=${new Date(options.expires).toUTCString()}`);
  if (options.secure) parts.push('Secure');
  const existing = res.getHeader('set-cookie');
  const list = existing ? (Array.isArray(existing) ? existing : [existing]) : [];
  list.push(parts.join('; '));
  res.setHeader('set-cookie', list);
}

export function clearCookie(res, name) {
  setCookie(res, name, '', { maxAge: 0 });
}

export function clientIp(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

export function clientIpHash(req, options = {}) {
  const ip = clientIp(req, options);
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

const PARAM = /:([A-Za-z_][A-Za-z0-9_]*)/g;

export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const names = [];
    const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regexSource = source.replace(PARAM, (_, name) => {
      names.push(name);
      return '([^/]+)';
    });
    this.routes.push({ method, pattern, regex: new RegExp(`^${regexSource}$`), names, handler });
    return this;
  }

  get(pattern, handler) { return this.add('GET', pattern, handler); }
  post(pattern, handler) { return this.add('POST', pattern, handler); }
  patch(pattern, handler) { return this.add('PATCH', pattern, handler); }
  put(pattern, handler) { return this.add('PUT', pattern, handler); }
  delete(pattern, handler) { return this.add('DELETE', pattern, handler); }

  match(method, pathname) {
    let pathMatched = false;
    for (const route of this.routes) {
      const m = route.regex.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params = {};
      try {
        route.names.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
      } catch {
        throw new HttpError(400, 'invalid_uri', '请求路径编码无效');
      }
      return { route, params };
    }
    return pathMatched ? { route: null, params: {} } : null;
  }
}

export function resolveStatic(pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    // 畸形百分号编码（如 /%ZZ）按不存在处理，不要抛 500
    return null;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const normalized = normalize(rel).replace(/^([/\\])+/, '');
  if (normalized.includes('..')) return null;
  const abs = join(PUBLIC_DIR, normalized);
  if (!abs.startsWith(PUBLIC_DIR + sep) && abs !== PUBLIC_DIR) return null;
  return abs;
}

export function serveStatic(req, res, absPath) {
  let stat;
  try {
    stat = statSync(absPath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  const type = MIME[extname(absPath).toLowerCase()] || 'application/octet-stream';
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const isHtml = absPath.endsWith('.html');
  const cacheControl = isHtml ? 'no-cache' : 'public, max-age=0, must-revalidate';

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, 'cache-control': cacheControl });
    res.end();
    return true;
  }

  const isText = /^(text\/|application\/(json|javascript))/.test(type);
  const useGzip = isText && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && stat.size > 1024;

  const headers = {
    'content-type': type,
    etag,
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    vary: 'Accept-Encoding',
  };
  if (useGzip) headers['content-encoding'] = 'gzip';
  else headers['content-length'] = stat.size;

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  const stream = createReadStream(absPath);
  if (useGzip) stream.pipe(createGzip()).pipe(res);
  else stream.pipe(res);
  return true;
}