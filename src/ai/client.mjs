// 可替换的模型接口。密钥只从服务端环境变量读取，绝不进入响应或日志。

import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.mjs';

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

export function modelStatus() {
  const { baseUrl, apiKey, model } = config.ai;
  const configured = Boolean(baseUrl && apiKey && model);
  return {
    configured,
    model: model || null,
    timeoutMs: config.ai.timeoutMs,
    baseUrlHost: baseUrl ? safeHost(baseUrl) : null,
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

/**
 * 调用 OpenAI 兼容的 chat/completions 接口，返回原始文本。
 * @returns {Promise<{content:string, model:string, durationMs:number}>}
 */
export async function requestCompletion({ system, user, timeoutMs, fetchImpl = globalThis.fetch, maxTokens = 700 }) {
  const { baseUrl, apiKey, model } = config.ai;
  if (!baseUrl || !apiKey || !model) {
    throw new ModelUnavailable('not_configured', '未配置模型接口');
  }
  if (typeof fetchImpl !== 'function') {
    throw new ModelUnavailable('no_fetch', '当前运行环境不支持 fetch');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || config.ai.timeoutMs);
  const started = Date.now();
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new ModelUnavailable('http_error', `模型接口返回 ${response.status}`, { body: String(detail).slice(0, 300) });
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new ModelUnavailable('empty_response', '模型没有返回内容');
    }
    emitUsage({ model, usage: data?.usage, durationMs: Date.now() - started });
    return { content, model, durationMs: Date.now() - started, usage: data?.usage || null };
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
  return { ...structure, model: result.model, durationMs: result.durationMs };
}
