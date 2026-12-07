import { state, esc, fmtTime } from '../lib/core.js';

export function renderAiConfigView() {
  const data = state.aiConfigData;
  if (!data) {
    return '<div class="page-header"><div><h1>AI 模型与 API 配置</h1><p>正在加载主流 AI 供应商列表…</p></div></div>';
  }
  const providers = data.providers || [];
  const groups = data.groups || [];
  const saved = data.config || null;

  // 当前正在编辑的草稿状态（首次进入默认回显已保存配置，或默认 DeepSeek）
  const draft = state.aiDraft || {
    provider: saved?.provider || 'deepseek',
    baseUrl: saved?.baseUrl || (providers.find((p) => p.id === (saved?.provider || 'deepseek'))?.baseUrl || ''),
    model: saved?.model || (providers.find((p) => p.id === (saved?.provider || 'deepseek'))?.models?.[0] || ''),
    protocol: saved?.protocol || (providers.find((p) => p.id === (saved?.provider || 'deepseek'))?.protocol || 'openai'),
    apiKey: '',
    enabled: saved ? saved.enabled : true,
  };
  const currentProvider = providers.find((p) => p.id === draft.provider) || providers[0] || { id: 'custom', name: '自定义', models: [], protocol: 'openai' };
  const visibleProviders = state.aiProviderGroup === 'all'
    ? providers
    : providers.filter((p) => p.group === state.aiProviderGroup);

  const testRes = state.aiTestResult;
  const statusBadge = (() => {
    if (!saved || !saved.enabled) return '<span class="badge badge-neutral">未配置个人 API · 离线规则兜底</span>';
    if (saved.verifiedAt && saved.lastTestOk) {
      return `<span class="badge badge-ok">已检验通过 · ${esc(saved.providerName)} / ${esc(saved.model)}${saved.lastTestLatencyMs ? ` (${saved.lastTestLatencyMs}ms)` : ''}</span>`;
    }
    if (saved.lastTestOk === false) {
      return `<span class="badge badge-danger">上次检验失败 · ${esc(saved.providerName)} / ${esc(saved.model)}</span>`;
    }
    return `<span class="badge badge-warn">已保存 · 待检验（${esc(saved.providerName)} / ${esc(saved.model)}）</span>`;
  })();

  return `
  <div class="page-header">
    <div>
      <h1>AI 模型与 API 配置</h1>
      <p>自带 API Key（BYOK）：涵盖国产主流、国际主流、聚合平台与本机离线模型，密钥经 AES-256-GCM 加密保存，仅用于你本人的 AI 老师服务。</p>
    </div>
    <div class="row">
      ${statusBadge}
    </div>
  </div>

  ${saved && saved.hasKey && !state.learner?.hasPin ? `
  <div class="notice notice-warn row" style="justify-content:space-between;margin-bottom:16px;align-items:center;gap:12px">
    <span>🔒 <strong>安全提醒</strong>：你已保存个人 AI API Key，但尚未给通行码设置保护口令。建议设置 4–20 位口令，防止他人在公用电脑输入你的通行码盗刷额度。</span>
    <button class="btn btn-sm" data-action="go-nav" data-nav="privacy">去设置保护口令 →</button>
  </div>` : ''}

  <div class="panel" style="margin-bottom:16px">
    <div class="panel-head">
      <h3>1. 选择 AI 供应商（共收录 ${providers.length} 家主流平台）</h3>
      <div class="cat-pills" style="margin:0">
        ${groups.map((g) => `
          <button class="cat-pill ${state.aiProviderGroup === g.key ? 'active' : ''}" data-action="ai-group" data-group="${esc(g.key)}">
            ${esc(g.label)}
          </button>`).join('')}
      </div>
    </div>
    <div class="provider-grid">
      ${visibleProviders.map((p) => `
        <button class="provider-card ${draft.provider === p.id ? 'active' : ''}" data-action="ai-pick-provider" data-id="${esc(p.id)}">
          <div class="row" style="justify-content:space-between;width:100%">
            <strong>${esc(p.name)}</strong>
            ${p.group === 'cn' ? '<span class="badge badge-ok">国内直连</span>' : p.allowLocalhost ? '<span class="badge badge-ok">离线本机</span>' : p.protocol === 'anthropic' ? '<span class="badge badge-info">原生·需中转/代理</span>' : '<span class="badge badge-neutral">海外·可填中转</span>'}
          </div>
          <div class="tiny muted" style="margin-top:4px;line-height:1.45">${esc(p.note || '')}</div>
          ${(p.models || []).length ? `<div class="tiny mono muted" style="margin-top:6px">${esc(p.models[0])}${p.models.length > 1 ? ` 等 ${p.models.length} 个模型` : ''}</div>` : ''}
        </button>`).join('')}
    </div>
  </div>

  <div class="panel">
    <div class="panel-head">
      <div>
        <h3>2. 配置连接参数 · ${esc(currentProvider.name)}</h3>
        <div class="tiny muted">协议：${draft.protocol === 'anthropic' ? 'Anthropic Messages 原生' : 'OpenAI Chat Completions 兼容'}</div>
      </div>
      ${currentProvider.docUrl ? `<a class="btn btn-sm btn-ghost" href="${esc(currentProvider.docUrl)}" target="_blank" rel="noreferrer noopener">获取 API Key ↗</a>` : ''}
    </div>

    <div class="field">
      <span>接口地址（Base URL）<span class="hint">使用中转代理时可直接替换为你的代理地址</span></span>
      <input id="ai-base-url" type="text" class="mono" value="${esc(draft.baseUrl)}" placeholder="https://api.deepseek.com/v1" autocomplete="off">
    </div>

    <div class="field">
      <div class="row" style="justify-content:space-between;margin-bottom:6px">
        <span style="margin:0">模型名称（Model ID）<span class="hint">点下方快选，或从接口实时拉取</span></span>
        <button type="button" class="btn btn-xs" data-action="ai-fetch-models">拉取模型列表</button>
      </div>
      <input id="ai-model" type="text" class="mono" value="${esc(draft.model)}" placeholder="例如 deepseek-chat / gpt-4o-mini / claude-3-5-sonnet-latest" autocomplete="off">
      ${(() => {
        const fetched = state.aiFetchedModels || [];
        const list = fetched.length ? fetched : (currentProvider.models || []);
        if (!list.length) return '';
        const q = (state.aiModelFilter || '').trim().toLowerCase();
        const filtered = q ? list.filter((m) => m.toLowerCase().includes(q)) : list;
        return `
      ${list.length > 12 ? `
      <div class="row tight" style="margin-top:8px;align-items:center">
        <input id="ai-model-filter" type="search" class="mono" value="${esc(state.aiModelFilter || '')}" placeholder="输入关键词过滤模型（如 qwen / deepseek / claude）…" style="max-width:340px;padding:4px 10px;font-size:12px" autocomplete="off">
        <span class="tiny muted">匹配 ${filtered.length} / 共 ${list.length} 个模型</span>
      </div>` : ''}
      <div class="row tight" style="margin-top:8px;flex-wrap:wrap">
        <span class="tiny muted">${fetched.length ? `已从接口拉取 ${fetched.length} 个模型：` : '推荐模型：'}</span>
        ${filtered.slice(0, 24).map((m) => `<button type="button" class="chip chip-btn ${draft.model === m ? 'chip-shelf' : ''}" data-action="ai-pick-model" data-model="${esc(m)}">${esc(m)}</button>`).join('') || '<span class="tiny muted">没有匹配的模型，换个关键词或直接手动输入</span>'}
      </div>`;
      })()}
    </div>

    <div class="field">
      <div class="row" style="justify-content:space-between;margin-bottom:6px">
        <span style="margin:0">API Key <span class="hint">${saved && saved.hasKey && saved.provider === draft.provider ? `已加密保存（${esc(saved.keyHint)}），留空则沿用原密钥` : (currentProvider.keyOptional ? '本机模型无需密钥，可留空' : '仅加密保存在服务端，绝不回传明文')}</span></span>
        <button type="button" class="btn btn-xs btn-ghost" data-action="ai-toggle-key">${state.aiKeyVisible ? '隐藏密钥' : '显示密钥'}</button>
      </div>
      <input id="ai-api-key" type="${state.aiKeyVisible ? 'text' : 'password'}" class="mono" value="${esc(draft.apiKey || '')}" placeholder="${esc(currentProvider.keyPlaceholder || 'sk-...')}" autocomplete="new-password">
    </div>

    <label class="row" style="align-items:center;gap:8px;margin-bottom:16px">
      <input type="checkbox" id="ai-enabled" ${draft.enabled ? 'checked' : ''}>
      <span class="small">保存后立即启用我的专属 AI 老师（将同步开启「允许使用外部 AI 模型」隐私授权，可随时在「隐私与同意」页关闭）</span>
    </label>

    ${testRes ? `
    <div class="notice ${testRes.ok ? 'notice-ok' : 'notice-danger'}" style="margin-bottom:14px">
      <div style="margin-bottom:8px">
        <strong>${testRes.ok ? '✓ 配置检验成功' : '✕ 配置检验未通过'}</strong>
        ${testRes.message ? ` · ${esc(testRes.message)}` : ''}
      </div>
      ${Array.isArray(testRes.steps) && testRes.steps.length ? `
      <div class="verify-steps">
        ${testRes.steps.map((st) => `
          <div class="verify-step ${st.ok ? 'is-ok' : 'is-fail'}">
            <span class="verify-icon">${st.ok ? '✓' : '✕'}</span>
            <div>
              <strong>${esc(st.label)}</strong>
              <div class="tiny muted">${esc(st.detail)}</div>
            </div>
          </div>`).join('')}
      </div>` : ''}
    </div>` : (saved && saved.verifiedAt ? `
    <div class="notice notice-ok" style="margin-bottom:14px">
      <strong>已通过配置检验</strong> · ${fmtTime(saved.verifiedAt)} · ${esc(saved.lastTestMessage || '连接正常')}
    </div>` : (saved && saved.lastTestOk === false ? `
    <div class="notice notice-danger" style="margin-bottom:14px">
      <strong>上次检验未通过</strong> · ${esc(saved.lastTestMessage || '请检查 API Key 或网络后重新检验')}
    </div>` : ''))}

    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:10px">
      <div>
        ${saved ? '<button class="btn btn-sm btn-danger" data-action="ai-delete">清除已保存配置</button>' : ''}
      </div>
      <div class="row tight">
        <button class="btn" data-action="ai-test">检验是否配置成功</button>
        <button class="btn" data-action="ai-save">仅保存</button>
        <button class="btn btn-primary" data-action="ai-save-and-test">保存并检验</button>
      </div>
    </div>
  </div>

  ${data.usage ? `
  <div class="panel" style="margin-top:16px">
    <div class="panel-head"><h3>我的 API 用量小账本</h3><span class="tiny muted">近 ${data.usage.days || 7} 天</span></div>
    <div class="metric-grid">
      <div class="metric-card"><div class="label">调用次数</div><div class="val">${data.usage.calls}</div></div>
      <div class="metric-card"><div class="label">输入 Token</div><div class="val">${data.usage.promptTokens}</div></div>
      <div class="metric-card"><div class="label">输出 Token</div><div class="val">${data.usage.completionTokens}</div></div>
      <div class="metric-card"><div class="label">平均响应</div><div class="val">${data.usage.avgLatencyMs ? `${data.usage.avgLatencyMs}ms` : '—'}</div></div>
    </div>
  </div>` : ''}`;
}
