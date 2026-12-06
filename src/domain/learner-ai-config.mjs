// 学生自配 AI API（BYOK）：AES-256-GCM 静态加密存储、安全脱敏展示、读取与清除。

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { nowIso } from '../db.mjs';
import { ensureLearnerCookieSecret } from './learner-session.mjs';
import { CONSENT_TEXT_VERSION } from './consent.mjs';
import { providerById, validateApiBaseUrl } from '../ai/providers.mjs';
import { requestCompletion, extractJson } from '../ai/client.mjs';

function deriveKey(db) {
  const secret = ensureLearnerCookieSecret(db);
  return createHash('sha256').update(`byok-aes256:${secret}`).digest();
}

export function encryptApiKey(db, plain) {
  const text = String(plain || '').trim();
  if (!text) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(db), iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptApiKey(db, stored) {
  const raw = String(stored || '').trim();
  if (!raw) return '';
  const parts = raw.split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(db), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function maskApiKey(plain) {
  const text = String(plain || '').trim();
  if (!text) return '';
  if (text.length <= 8) return `${text.slice(0, 2)}****`;
  return `${text.slice(0, 4)}****${text.slice(-4)}`;
}

/** 读取学生已保存的脱敏配置（绝不返回明文密钥）。 */
export function getPublicLearnerAiConfig(db, learnerId) {
  if (!learnerId) return null;
  const row = db.prepare('SELECT * FROM learner_ai_configs WHERE learner_id = ?').get(learnerId);
  if (!row) return null;
  const provider = providerById(row.provider);
  return {
    provider: row.provider,
    providerName: provider?.name || row.provider,
    protocol: row.protocol,
    baseUrl: row.base_url,
    model: row.model,
    hasKey: Boolean(row.api_key_enc),
    keyHint: row.key_hint || '',
    enabled: Boolean(row.enabled),
    verifiedAt: row.verified_at || null,
    lastTestOk: row.last_test_ok === null || row.last_test_ok === undefined ? null : Boolean(row.last_test_ok),
    lastTestLatencyMs: row.last_test_latency_ms ?? null,
    lastTestMessage: row.last_test_message || '',
    updatedAt: row.updated_at,
  };
}

/** 内部读取：可按需忽略 enabled 状态，供“保存后检验”和“拉取模型列表”沿用已存密钥。 */
function readStoredLearnerAiConfig(db, learnerId, { requireEnabled = true } = {}) {
  if (!db || !learnerId) return null;
  let row;
  try {
    row = db.prepare(
      requireEnabled
        ? 'SELECT * FROM learner_ai_configs WHERE learner_id = ? AND enabled = 1'
        : 'SELECT * FROM learner_ai_configs WHERE learner_id = ?',
    ).get(learnerId);
  } catch {
    return null;
  }
  if (!row || !row.base_url || !row.model) return null;
  const provider = providerById(row.provider);
  const apiKey = decryptApiKey(db, row.api_key_enc);
  if (!apiKey && !provider?.keyOptional) return null;
  return {
    provider: row.provider,
    protocol: row.protocol || provider?.protocol || 'openai',
    baseUrl: row.base_url,
    model: row.model,
    apiKey: apiKey || 'local-no-key',
    enabled: Boolean(row.enabled),
  };
}

/** 仅供服务端 AI 客户端内部调用：读取解密后的已启用连接参数。 */
export function resolveLearnerAiConfig(db, learnerId) {
  return readStoredLearnerAiConfig(db, learnerId, { requireEnabled: true });
}

/** 保存或更新学生的 AI API 配置。留空 apiKey 时保留已保存的旧密钥。 */
export function saveLearnerAiConfig(db, learnerId, input = {}) {
  const providerId = String(input.provider || 'deepseek').trim();
  const provider = providerById(providerId);
  if (!provider) return { ok: false, reason: `不支持的供应商：${providerId}` };

  const baseUrlInput = String(input.baseUrl ?? provider.baseUrl ?? '').trim();
  const allowLocalhost = Boolean(provider.allowLocalhost);
  const urlCheck = validateApiBaseUrl(baseUrlInput, { allowLocalhost });
  if (!urlCheck.ok) return { ok: false, reason: urlCheck.reason };

  const model = String(input.model || provider.models[0] || '').trim().slice(0, 120);
  if (!model) return { ok: false, reason: '请填写要使用的模型名称' };

  const existing = db.prepare('SELECT * FROM learner_ai_configs WHERE learner_id = ?').get(learnerId);
  const sameProvider = Boolean(existing && existing.provider === provider.id);
  const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  let apiKeyEnc = sameProvider ? (existing.api_key_enc || '') : '';
  let keyHint = sameProvider ? (existing.key_hint || '') : '';
  if (incomingKey) {
    apiKeyEnc = encryptApiKey(db, incomingKey);
    keyHint = maskApiKey(incomingKey);
  }
  if (!apiKeyEnc && !provider.keyOptional) {
    return {
      ok: false,
      reason: existing && !sameProvider
        ? `已切换至 ${provider.name}，请填写该平台的 API Key`
        : `请填写 ${provider.name} 的 API Key`,
    };
  }

  const protocol = input.protocol === 'anthropic' || provider.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const enabled = input.enabled === undefined ? 1 : (input.enabled ? 1 : 0);
  const now = nowIso();

  db.prepare(`
    INSERT INTO learner_ai_configs (learner_id, provider, protocol, base_url, model, api_key_enc, key_hint, enabled, verified_at, last_test_ok, last_test_latency_ms, last_test_message, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '', ?)
    ON CONFLICT(learner_id) DO UPDATE SET
      provider = excluded.provider,
      protocol = excluded.protocol,
      base_url = excluded.base_url,
      model = excluded.model,
      api_key_enc = excluded.api_key_enc,
      key_hint = excluded.key_hint,
      enabled = excluded.enabled,
      verified_at = NULL,
      last_test_ok = NULL,
      last_test_latency_ms = NULL,
      last_test_message = '',
      updated_at = excluded.updated_at
  `).run(learnerId, provider.id, protocol, urlCheck.url, model, apiKeyEnc, keyHint, enabled, now);

  // 配好自己的 API 并启用时，自动开启本学习者的 consent_model，并补记同意变更流水
  if (enabled) {
    const prev = db.prepare('SELECT consent_model FROM learners WHERE id = ?').get(learnerId);
    db.prepare('UPDATE learners SET consent_model = 1, consent_at = COALESCE(consent_at, ?) WHERE id = ?').run(now, learnerId);
    if (prev && !prev.consent_model) {
      db.prepare("INSERT INTO consent_events (learner_id, purpose, granted, text_version, actor, at) VALUES (?, 'model', 1, ?, 'student', ?)")
        .run(learnerId, CONSENT_TEXT_VERSION, now);
    }
  }

  return { ok: true, config: getPublicLearnerAiConfig(db, learnerId) };
}

export function recordLearnerAiTestResult(db, learnerId, { ok, latencyMs = null, message = '' }) {
  const existing = db.prepare('SELECT learner_id FROM learner_ai_configs WHERE learner_id = ?').get(learnerId);
  if (!existing) return null;
  const now = nowIso();
  db.prepare(`
    UPDATE learner_ai_configs
    SET verified_at = ?, last_test_ok = ?, last_test_latency_ms = ?, last_test_message = ?
    WHERE learner_id = ?
  `).run(ok ? now : null, ok ? 1 : 0, latencyMs ?? null, String(message || '').slice(0, 300), learnerId);
  return getPublicLearnerAiConfig(db, learnerId);
}

export function deleteLearnerAiConfig(db, learnerId) {
  db.prepare('DELETE FROM learner_ai_configs WHERE learner_id = ?').run(learnerId);
  return { ok: true };
}

function friendlyAiError(error) {
  const msg = String(error?.message || '连接失败');
  const code = error?.code || '';
  if (code === 'timeout') return '请求超时（超过 15 秒）：请检查网络连通性、代理或 Base URL 是否正确';
  if (/redirect/i.test(msg)) return '接口返回了 HTTP 重定向（已拦截以保障安全），请直接填写最终的 HTTPS 接口地址';
  if (/401|403/.test(msg)) return '鉴权失败（HTTP 401/403）：请检查 API Key 是否正确、已激活或账户有可用余额';
  if (/404/.test(msg)) return '接口或模型不存在（HTTP 404）：请核对 Base URL 路径与模型名称（Model ID）';
  if (/429/.test(msg)) return '触发频率或配额限制（HTTP 429）：请稍后再试或检查供应商账户余额';
  if (code === 'network_error') return `无法连接到接口服务器（${msg}）：若为海外平台请确认网络或改用代理 Base URL`;
  return msg;
}

/**
 * 三步检验学生 AI API 配置是否真正可用：
 * 1. 参数与地址合法性（Base URL / 模型名 / Key）
 * 2. 接口连通与鉴权（真实发起请求）
 * 3. AI 老师 JSON 结构输出能力（确认能按陪练格式返回 JSON）
 */
export async function verifyLearnerAiConfig(db, learnerId, input = {}, { fetchImpl } = {}) {
  const steps = [];
  const saved = readStoredLearnerAiConfig(db, learnerId, { requireEnabled: false });
  const providerId = String(input.provider || saved?.provider || 'deepseek').trim();
  const provider = providerById(providerId);
  if (!provider) {
    steps.push({ key: 'params', label: '参数与接口地址', ok: false, detail: `不支持的供应商：${providerId}` });
    return { ok: false, steps, message: `不支持的供应商：${providerId}` };
  }

  const baseUrlRaw = String(input.baseUrl ?? saved?.baseUrl ?? provider.baseUrl ?? '').trim();
  const urlCheck = validateApiBaseUrl(baseUrlRaw, { allowLocalhost: Boolean(provider.allowLocalhost) });
  if (!urlCheck.ok) {
    steps.push({ key: 'params', label: '参数与接口地址', ok: false, detail: urlCheck.reason });
    return { ok: false, steps, message: urlCheck.reason };
  }

  const model = String(input.model || saved?.model || provider.models[0] || '').trim();
  if (!model) {
    steps.push({ key: 'params', label: '参数与接口地址', ok: false, detail: '未填写模型名称（Model ID）' });
    return { ok: false, steps, message: '请先填写模型名称' };
  }

  const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const sameSavedProvider = Boolean(saved && saved.provider === provider.id);
  const apiKey = incomingKey || (sameSavedProvider ? saved.apiKey : '') || (provider.keyOptional ? 'local-no-key' : '');
  if (!apiKey) {
    steps.push({ key: 'params', label: '参数与接口地址', ok: false, detail: `缺少 ${provider.name} 的 API Key` });
    return { ok: false, steps, message: '请先填写 API Key 再检验' };
  }

  steps.push({ key: 'params', label: '参数与接口地址', ok: true, detail: `${provider.name} · ${model}` });

  const protocol = input.protocol === 'anthropic' || provider.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const override = { provider: provider.id, protocol, baseUrl: urlCheck.url, model, apiKey };
  // 只有测试的确实是已落库的那组配置与密钥本身时，才把验证结果回写到数据库
  const keyMatchesSaved = !incomingKey || (sameSavedProvider && incomingKey === saved.apiKey);
  const matchesSaved = Boolean(saved && saved.provider === provider.id && saved.baseUrl === urlCheck.url && saved.model === model && keyMatchesSaved);

  let res;
  try {
    res = await requestCompletion({
      system: '你是配置检验助手。只输出一个合法 JSON 对象，不要附加任何说明文字：{"status":"ok","greeting":"AI老师已就绪"}',
      user: '请返回检验 JSON',
      maxTokens: 64,
      timeoutMs: 15000,
      override,
      fetchImpl,
    });
  } catch (error) {
    const detail = friendlyAiError(error);
    steps.push({ key: 'connect', label: '接口连通与鉴权', ok: false, detail });
    steps.push({ key: 'json', label: 'AI 老师 JSON 响应', ok: false, detail: '跳过（上一步未通过）' });
    if (matchesSaved) recordLearnerAiTestResult(db, learnerId, { ok: false, message: detail });
    return { ok: false, steps, message: detail, config: getPublicLearnerAiConfig(db, learnerId) };
  }

  steps.push({ key: 'connect', label: '接口连通与鉴权', ok: true, detail: `连接成功，响应耗时 ${res.durationMs} ms` });

  const parsed = extractJson(res.content);
  const jsonOk = Boolean(parsed && typeof parsed === 'object');
  steps.push({
    key: 'json',
    label: 'AI 老师 JSON 响应',
    ok: jsonOk,
    detail: jsonOk ? `JSON 解析通过（${String(parsed.greeting || parsed.status || 'ok').slice(0, 40)}）` : '接口已连通，但未返回标准 JSON（仍可对话，建议换用指令遵循更强的模型）',
  });

  const summaryMsg = jsonOk
    ? `配置检验通过（${res.durationMs} ms）`
    : `接口已连通（${res.durationMs} ms），但 JSON 输出偏弱`;
  const updatedConfig = matchesSaved
    ? recordLearnerAiTestResult(db, learnerId, { ok: true, latencyMs: res.durationMs, message: summaryMsg })
    : getPublicLearnerAiConfig(db, learnerId);

  return {
    ok: true,
    fullyVerified: jsonOk,
    model: res.model,
    latencyMs: res.durationMs,
    reply: res.content.slice(0, 80),
    steps,
    message: summaryMsg,
    config: updatedConfig,
  };
}

/** 从供应商 OpenAI 兼容端点 GET /models 拉取可用模型列表（带 SSRF 防护）。 */
export async function fetchAvailableModels(db, learnerId, input = {}, { fetchImpl = globalThis.fetch } = {}) {
  const saved = readStoredLearnerAiConfig(db, learnerId, { requireEnabled: false });
  const providerId = String(input.provider || saved?.provider || 'deepseek').trim();
  const provider = providerById(providerId);
  if (!provider) return { ok: false, reason: '不支持的供应商' };
  const baseUrlRaw = String(input.baseUrl ?? saved?.baseUrl ?? provider.baseUrl ?? '').trim();
  const urlCheck = validateApiBaseUrl(baseUrlRaw, { allowLocalhost: Boolean(provider.allowLocalhost) });
  if (!urlCheck.ok) return { ok: false, reason: urlCheck.reason };

  const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const sameSavedProvider = Boolean(saved && saved.provider === provider.id);
  const apiKey = incomingKey || (sameSavedProvider ? saved.apiKey : '') || (provider.keyOptional ? 'local-no-key' : '');
  const protocol = input.protocol === 'anthropic' || provider.protocol === 'anthropic' ? 'anthropic' : 'openai';
  if (protocol === 'anthropic') {
    return { ok: true, models: provider.models || [], note: 'Anthropic 官方推荐模型列表' };
  }
  if (!apiKey) return { ok: false, reason: '请先填写 API Key 再拉取模型列表' };
  if (typeof fetchImpl !== 'function') return { ok: false, reason: '当前环境不支持 fetch' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetchImpl(`${urlCheck.url}/models`, {
      method: 'GET',
      redirect: 'error',
      headers: { authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, reason: `拉取模型列表失败（HTTP ${res.status}），部分平台不支持 /models 接口，请直接手动输入模型名` };
    }
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : []);
    const ids = [...new Set(list.map((m) => String(m?.id || m?.name || '').trim()).filter(Boolean))].sort().slice(0, 80);
    if (!ids.length) return { ok: false, reason: '接口返回了空的模型列表，请手动输入模型名' };
    return { ok: true, models: ids };
  } catch (error) {
    return { ok: false, reason: `拉取失败：${error.name === 'AbortError' ? '请求超时' : error.message}` };
  } finally {
    clearTimeout(timer);
  }
}

/** 学生个人的近 N 天 AI Token 用量小账本。 */
export function learnerAiUsageSummary(db, learnerId, { days = 7 } = {}) {
  if (!learnerId) return { days, calls: 0, promptTokens: 0, completionTokens: 0, avgLatencyMs: 0 };
  const since = new Date(Date.now() - Math.max(1, days) * 24 * 3600 * 1000).toISOString();
  try {
    const row = db.prepare(`
      SELECT COUNT(*) AS calls,
             COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
             COALESCE(SUM(completion_tokens), 0) AS completionTokens,
             COALESCE(AVG(latency_ms), 0) AS avgLatencyMs
      FROM ai_usage WHERE learner_id = ? AND at >= ?
    `).get(learnerId, since);
    return {
      days,
      calls: Number(row?.calls) || 0,
      promptTokens: Number(row?.promptTokens) || 0,
      completionTokens: Number(row?.completionTokens) || 0,
      avgLatencyMs: Math.round(Number(row?.avgLatencyMs) || 0),
    };
  } catch {
    return { days, calls: 0, promptTokens: 0, completionTokens: 0, avgLatencyMs: 0 };
  }
}
