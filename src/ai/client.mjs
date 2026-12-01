// 可替换的模型接口。密钥只从服务端环境变量读取，绝不进入响应或日志。

import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.mjs';
import { resolveLearnerAiConfig } from '../domain/learner-ai-config.mjs';

const aiContext = new AsyncLocalStorage();
let usageHook = null;

/** 记录一次调用后回调的全局钩子（由 app 启动时注入写 ai_usage 的实现）。 */
export function setAiUsageHook(hook) {
  usageHook = typeof hook === 'function' ? hook : null;
}

/** 在某个用途/学习者上下文中调用模型，usage 钩子能拿到 purpose 与 learnerId。 */
export function withAiContext(context, fn) {
  return aiContext.run(context || {}, fn);
}

function emitUsage({ model, usage, durationMs }) {
  if (!usageHook) return;
  try {
    usageHook({
      model,
      durationMs,
      promptTokens: Number(usage?.prompt_tokens ?? usage?.input_tokens ?? 0) || 0,
      completionTokens: Number(usage?.completion_tokens ?? usage?.output_tokens ?? 0) || 0,
      context: aiContext.getStore() || {},
    });
  } catch { /* 用量记账失败不影响主流程 */ }
}

export class ModelUnavailable extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'ModelUnavailable';
    this.code = code;
    this.detail = detail;
  }
}

function resolveActiveAi(override = null) {
  if (override && override.baseUrl && override.model) {
    return {
      protocol: override.protocol || 'openai',
      baseUrl: override.baseUrl,
      apiKey: override.apiKey || '',
      model: override.model,
      byok: true,
    };
  }
  const store = aiContext.getStore();
  if (store?.db && store?.learnerId) {
    const learnerCfg = resolveLearnerAiConfig(store.db, store.learnerId);
    if (learnerCfg) return { ...learnerCfg, byok: true };
  }
  const { baseUrl, apiKey, model } = config.ai;
  return { protocol: 'openai', baseUrl, apiKey, model, byok: false };
}

export function modelStatus() {
  const active = resolveActiveAi();
  const configured = Boolean(active.baseUrl && active.apiKey && active.model);
  return {
    configured,
    byok: active.byok,
    model: active.model || null,
    timeoutMs: config.ai.timeoutMs,
    baseUrlHost: active.baseUrl ? safeHost(active.baseUrl) : null,
  };
}

function safeHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid';
  }
}

export function extractJson(text) {
  const trimmed = String(text || '').trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try { return JSON.parse(trimmed); } catch { /* fall through */ }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { /* fall through */ }
  }
  return null;
}

export function isReasoningModel(model) {
  return /(reasoner|\br1\b|qwq|^o1\b|^o3\b|o1-|o3-)/i.test(String(model || ''));
}

/**
 * 调用 OpenAI 兼容或 Anthropic 原生接口，返回原始文本。
 * 优先级：显式 override > 当前学生的自配 BYOK > 服务端环境变量。
 * @returns {Promise<{content:string, model:string, durationMs:number}>}
 */
export async function requestCompletion({ system, user, timeoutMs, fetchImpl = globalThis.fetch, maxTokens = 700, override = null }) {
  const active = resolveActiveAi(override);
  const { baseUrl, apiKey, model, protocol } = active;
  if (!baseUrl || !apiKey || !model) {
    throw new ModelUnavailable('not_configured', '未配置模型接口，请在「AI 模型配置」中填写你的 API Key');
  }
  if (typeof fetchImpl !== 'function') {
    throw new ModelUnavailable('no_fetch', '当前运行环境不支持 fetch');
  }

  const reasoningMode = isReasoningModel(model);
  const effectiveMaxTokens = reasoningMode ? Math.max(maxTokens, 2048) : maxTokens;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || (reasoningMode ? Math.max(config.ai.timeoutMs, 45000) : config.ai.timeoutMs));
  const started = Date.now();
  try {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    let response;
    if (protocol === 'anthropic') {
      const payload = {
        model,
        max_tokens: effectiveMaxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      };
      if (!reasoningMode) payload.temperature = 0.2;
      response = await fetchImpl(`${cleanBase}/messages`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } else {
      const payload = {
        model,
        max_tokens: effectiveMaxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      };
      if (!reasoningMode) payload.temperature = 0.2;
      response = await fetchImpl(`${cleanBase}/chat/completions`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new ModelUnavailable('http_error', `模型接口返回 ${response.status}`, { body: String(detail).slice(0, 300) });
    }
    const data = await response.json();
    const msg = data?.choices?.[0]?.message;
    const content = protocol === 'anthropic'
      ? (Array.isArray(data?.content) ? data.content.map((b) => b?.text || '').join('') : '')
      : msg?.content;
    const reasoning = protocol === 'anthropic' ? null : (typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : null);
    if (typeof content !== 'string' || !content.trim()) {
      throw new ModelUnavailable('empty_response', '模型没有返回内容');
    }
    emitUsage({ model, usage: data?.usage, durationMs: Date.now() - started });
    return { content, reasoning, model, durationMs: Date.now() - started, usage: data?.usage || null };
  } catch (error) {
    if (error instanceof ModelUnavailable) throw error;
    if (error && error.name === 'AbortError') {
      throw new ModelUnavailable('timeout', '模型请求超时');
    }
    throw new ModelUnavailable('network_error', error && error.message ? error.message : '模型请求失败');
  } finally {
    clearTimeout(timer);
  }
}

/** 要求模型返回 JSON 对象。 */
export async function requestJson(options) {
  const result = await requestCompletion(options);
  const parsed = extractJson(result.content);
  if (!parsed) {
    throw new ModelUnavailable('bad_structure', '模型返回的不是 JSON', { content: result.content.slice(0, 400) });
  }
  return parsed;
}

function validateStructure(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new ModelUnavailable('bad_structure', '模型返回的不是 JSON 对象');
  }
  const observation = typeof payload.observation === 'string' ? payload.observation.trim() : '';
  const question = typeof payload.question === 'string' ? payload.question.trim() : '';
  if (!observation || !question) {
    throw new ModelUnavailable('bad_structure', '模型返回缺少 observation 或 question 字段');
  }
  return {
    observation: observation.slice(0, 1200),
    question: question.slice(0, 600),
    needsHuman: Boolean(payload.needsHuman),
  };
}

/** 陪练对话专用：要求 observation / question 结构。 */
export async function requestCoach({ system, user, timeoutMs, fetchImpl }) {
  const result = await requestCompletion({ system, user, timeoutMs, fetchImpl, maxTokens: 600 });
  const parsed = extractJson(result.content);
  const structure = validateStructure(parsed);
  return { ...structure, reasoning: result.reasoning || null, model: result.model, durationMs: result.durationMs };
}
