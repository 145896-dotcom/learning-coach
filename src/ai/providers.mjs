// 市面主流 AI API 供应商目录（国产 / 国际 / 聚合网关 / 本地部署与自定义）。
// 全部兼容 OpenAI chat/completions 协议，Anthropic 支持原生 /v1/messages 协议。

export const PROVIDER_GROUPS = [
  { key: 'all', label: '全部' },
  { key: 'cn', label: '国产主流' },
  { key: 'global', label: '国际主流' },
  { key: 'gateway', label: '聚合平台' },
  { key: 'local', label: '本地与自定义' },
];

export const AI_PROVIDERS = [
  // ---- 国产主流 ----
  {
    id: 'deepseek',
    name: 'DeepSeek（深度求索）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
    docUrl: 'https://platform.deepseek.com/api_keys',
    note: '性价比高，国内直连，理科推理与中文追问表现优秀。',
  },
  {
    id: 'qwen',
    name: '通义千问（阿里云百炼）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwq-plus'],
    keyPlaceholder: 'sk-...',
    docUrl: 'https://bailian.console.aliyun.com/',
    note: '阿里云百炼 OpenAI 兼容接口，新用户通常有免费额度。',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM（BigModel）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
    keyPlaceholder: 'id.secret',
    docUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    note: 'glm-4-flash 提供免费调用额度，适合学生日常刷题。',
  },
  {
    id: 'moonshot',
    name: 'Kimi（月之暗面）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    keyPlaceholder: 'sk-...',
    docUrl: 'https://platform.moonshot.cn/console/api-keys',
    note: '长文本阅读与英文写作指导体验顺畅。',
  },
  {
    id: 'doubao',
    name: '豆包（火山方舟 Ark）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-1-5-pro-32k-250115', 'doubao-1-5-lite-32k-250115'],
    keyPlaceholder: 'ARK API Key',
    docUrl: 'https://console.volcengine.com/ark',
    note: '模型名可直接填官方模型 ID 或你在方舟创建的推理接入点 ep-xxxx。',
  },
  {
    id: 'siliconflow',
    name: '硅基流动（SiliconFlow）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-72B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'],
    keyPlaceholder: 'sk-...',
    docUrl: 'https://cloud.siliconflow.cn/account/ak',
    note: '聚合多款开源大模型，部分 7B/9B 模型长期免费。',
  },
  {
    id: 'minimax',
    name: 'MiniMax（海螺）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.minimax.chat/v1',
    models: ['MiniMax-Text-01', 'abab6.5s-chat'],
    keyPlaceholder: 'eyJ...',
    docUrl: 'https://platform.minimaxi.com/',
    note: '支持超长上下文，中文对话自然。',
  },
  {
    id: 'hunyuan',
    name: '腾讯混元',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: ['hunyuan-turbo', 'hunyuan-standard', 'hunyuan-lite'],
    keyPlaceholder: 'sk-...',
    docUrl: 'https://console.cloud.tencent.com/hunyuan',
    note: 'hunyuan-lite 提供免费调用。',
  },
  {
    id: 'spark',
    name: '讯飞星火',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://spark-api-open.xf-yun.com/v1',
    models: ['generalv3.5', '4.0Ultra', 'lite'],
    keyPlaceholder: 'APIPassword',
    docUrl: 'https://console.xfyun.cn/',
    note: '使用讯飞开放平台 HTTP 接口的 APIPassword。',
  },
  {
    id: 'yi',
    name: '零一万物（Yi）',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.lingyiwanwu.com/v1',
    models: ['yi-lightning', 'yi-large'],
    keyPlaceholder: 'API Key',
    docUrl: 'https://platform.lingyiwanwu.com/apikeys',
    note: '响应速度快，支持 OpenAI 兼容格式。',
  },
  {
    id: 'baichuan',
    name: '百川智能',
    group: 'cn',
    protocol: 'openai',
    baseUrl: 'https://api.baichuan-ai.com/v1',
    models: ['Baichuan4-Air', 'Baichuan4'],
    keyPlaceholder: 'sk-...',
    docUrl: 'https://platform.baichuan-ai.com/console/apikey',
    note: '国内直连，支持通用学科问答。',
  },

  // ---- 国际主流 ----
  {
    id: 'openai',
    name: 'OpenAI（ChatGPT）',
    group: 'global',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
    keyPlaceholder: 'sk-proj-...',
    docUrl: 'https://platform.openai.com/api-keys',
    note: '行业基准接口；如使用中转代理，可直接修改下方 Base URL。',
  },
  {
    id: 'anthropic',
    name: 'Anthropic（Claude）',
    group: 'global',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    keyPlaceholder: 'sk-ant-...',
    docUrl: 'https://console.anthropic.com/settings/keys',
    note: '原生支持 Anthropic Messages 协议，写作与逻辑拆解能力强。',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    group: 'global',
    protocol: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro'],
    keyPlaceholder: 'AIza...',
    docUrl: 'https://aistudio.google.com/apikey',
    note: 'Google AI Studio 提供免费开发额度，通过官方 OpenAI 兼容端点接入。',
  },
  {
    id: 'xai',
    name: 'xAI（Grok）',
    group: 'global',
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    models: ['grok-2-latest', 'grok-beta'],
    keyPlaceholder: 'xai-...',
    docUrl: 'https://console.x.ai/',
    note: 'xAI 官方 OpenAI 兼容接口。',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    group: 'global',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    models: ['mistral-large-latest', 'mistral-small-latest'],
    keyPlaceholder: 'API Key',
    docUrl: 'https://console.mistral.ai/api-keys/',
    note: '欧洲主流开源/商用模型平台。',
  },

  // ---- 聚合平台 ----
  {
    id: 'openrouter',
    name: 'OpenRouter',
    group: 'gateway',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-3.5-sonnet', 'openai/gpt-4o-mini', 'google/gemini-2.0-flash-001', 'deepseek/deepseek-chat'],
    keyPlaceholder: 'sk-or-v1-...',
    docUrl: 'https://openrouter.ai/keys',
    note: '一个 Key 聚合调用全球上百款模型，部分模型带 :free 免费后缀。',
  },
  {
    id: 'groq',
    name: 'Groq（极速推理）',
    group: 'gateway',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b', 'llama-3.1-8b-instant'],
    keyPlaceholder: 'gsk_...',
    docUrl: 'https://console.groq.com/keys',
    note: '推理速度极快，提供免费开发者限额。',
  },
  {
    id: 'together',
    name: 'Together AI',
    group: 'gateway',
    protocol: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'deepseek-ai/DeepSeek-V3'],
    keyPlaceholder: 'API Key',
    docUrl: 'https://api.together.xyz/settings/api-keys',
    note: '主流开源大模型托管推理平台。',
  },

  // ---- 本地与自定义 ----
  {
    id: 'ollama',
    name: 'Ollama（本机免费离线）',
    group: 'local',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: ['qwen2.5:7b', 'deepseek-r1:8b', 'llama3.1:8b'],
    keyPlaceholder: '本机无需填写（可留空）',
    keyOptional: true,
    allowLocalhost: true,
    docUrl: 'https://ollama.com/',
    note: '在自己电脑本地跑开源模型，完全免费且零外传。',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio（本机图形端）',
    group: 'local',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    models: ['local-model'],
    keyPlaceholder: '本机无需填写（可留空）',
    keyOptional: true,
    allowLocalhost: true,
    docUrl: 'https://lmstudio.ai/',
    note: '开启 LM Studio 的 Local Server 后即可直连。',
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    group: 'local',
    protocol: 'openai',
    baseUrl: '',
    models: [],
    keyPlaceholder: 'sk-...',
    docUrl: '',
    note: '适用于校园网代理、OneAPI / NewAPI 中转站或其他 OpenAI 兼容服务。',
  },
];

export function providerById(id) {
  return AI_PROVIDERS.find((p) => p.id === id) || null;
}

const PRIVATE_IPV4_RE = /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)/;

function isPrivateOrReservedHost(bareHost) {
  if (!bareHost) return true;
  if (bareHost === 'localhost' || bareHost.endsWith('.localhost')) return true;
  if (bareHost === 'metadata.google.internal') return true;
  if (PRIVATE_IPV4_RE.test(bareHost)) return true;
  // IPv6 回环、未指定、唯一本地 (fc00::/7)、链路本地 (fe80::/10) 与 IPv4 映射地址 (::ffff:*)
  if (bareHost === '::' || bareHost === '::1') return true;
  if (/^::ffff:/i.test(bareHost)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(bareHost)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(bareHost)) return true;
  return false;
}

/** 校验用户填写的 Base URL：防 javascript:/file: 与云元数据/内网（含 IPv6 映射）SSRF。 */
export function validateApiBaseUrl(rawUrl, { allowLocalhost = false } = {}) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return { ok: false, reason: '请填写接口地址（Base URL）' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: '接口地址格式不正确，应以 https:// 开头' };
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (bareHost === '169.254.169.254' || bareHost === 'metadata.google.internal') {
    return { ok: false, reason: '不允许访问云元数据地址' };
  }
  const isLocal = bareHost === '127.0.0.1' || bareHost === 'localhost' || bareHost === '::1';
  if (parsed.protocol === 'http:') {
    if (!(allowLocalhost && isLocal)) {
      return { ok: false, reason: '远程接口必须使用 https://（仅本机 Ollama / LM Studio 允许 http://127.0.0.1）' };
    }
  } else if (parsed.protocol !== 'https:') {
    return { ok: false, reason: '只支持 https://（或本机 http://127.0.0.1）' };
  }
  if (isPrivateOrReservedHost(bareHost) && !(allowLocalhost && isLocal)) {
    return { ok: false, reason: '远程供应商不允许指向内网或本机地址；如需连本机模型请选择 Ollama 或 LM Studio' };
  }
  return { ok: true, url: trimmed };
}
