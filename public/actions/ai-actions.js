// BYOK AI 模型配置与通行码 PIN 保护动作控制器（从 app.js 拆分）
import { state, api, toast } from '../lib/core.js';

export function syncAiDraftFromDom() {
  const saved = state.aiConfigData?.config;
  const prev = state.aiDraft || {
    provider: saved?.provider || 'deepseek',
    protocol: saved?.protocol || 'openai',
    baseUrl: saved?.baseUrl || '',
    model: saved?.model || '',
    apiKey: '',
    enabled: saved ? saved.enabled : true,
  };
  const baseEl = document.getElementById('ai-base-url');
  const modelEl = document.getElementById('ai-model');
  const keyEl = document.getElementById('ai-api-key');
  const enEl = document.getElementById('ai-enabled');
  state.aiDraft = {
    ...prev,
    baseUrl: baseEl ? baseEl.value : prev.baseUrl,
    model: modelEl ? modelEl.value : prev.model,
    apiKey: keyEl ? keyEl.value : (prev.apiKey || ''),
    enabled: enEl ? Boolean(enEl.checked) : prev.enabled,
  };
  return state.aiDraft;
}

export async function handleAiAndPinAction(action, el, { render, withBusy, loadAiConfig }) {
  if (action === 'ai-toggle-key') {
    syncAiDraftFromDom();
    state.aiKeyVisible = !state.aiKeyVisible;
    render();
    return true;
  }
  if (action === 'ai-fetch-models') {
    const draft = syncAiDraftFromDom();
    const payload = {
      provider: draft.provider,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      apiKey: (draft.apiKey || '').trim(),
    };
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config/models', { method: 'POST', body: payload });
      if (res.ok && Array.isArray(res.models)) {
        state.aiFetchedModels = res.models;
        toast(`已拉取 ${res.models.length} 个可用模型`);
      } else {
        toast(res.reason || '拉取模型列表失败', 'error');
      }
      render();
    });
    return true;
  }
  if (action === 'save-pin') {
    const pin = document.getElementById('pin-input')?.value.trim() || '';
    const currentPin = document.getElementById('current-pin-input')?.value.trim() || '';
    if (state.learner?.hasPin && !currentPin) { toast('请先输入当前正在使用的保护口令', 'error'); return true; }
    if (pin.length < 4) { toast('保护口令至少需要 4 位字符', 'error'); return true; }
    await withBusy(el, async () => {
      const res = await api('/api/student/pin', { method: 'POST', body: { pin, currentPin } });
      state.learner = res.learner;
      toast('保护口令已更新');
      render();
    });
    return true;
  }
  if (action === 'clear-pin') {
    const currentPin = document.getElementById('current-pin-input')?.value.trim() || '';
    if (state.learner?.hasPin && !currentPin) { toast('请先输入当前正在使用的保护口令', 'error'); return true; }
    await withBusy(el, async () => {
      const res = await api('/api/student/pin', { method: 'POST', body: { pin: '', currentPin } });
      state.learner = res.learner;
      toast('已关闭保护口令');
      render();
    });
    return true;
  }
  if (action === 'copy-recovery-card') {
    const card = [
      '=== 新生多学科学习陪练 · 通行码恢复卡 ===',
      `匿名学习通行码：${state.learner?.code || ''}`,
      `保护口令状态：${state.learner?.hasPin ? '已开启（请妥善保管你设置的口令）' : '未设置'}`,
      `说明：换设备或清缓存后，打开工作台输入上方通行码即可恢复全部作答、掌握度、笔记与个人 AI 配置。`,
    ].join('\n');
    try { await navigator.clipboard.writeText(card); toast('通行码恢复卡已复制到剪贴板'); }
    catch { toast('复制失败，请手动抄录通行码', 'error'); }
    return true;
  }
  if (action === 'ai-group') {
    syncAiDraftFromDom();
    state.aiProviderGroup = el.dataset.group || 'all';
    render();
    return true;
  }
  if (action === 'ai-pick-provider') {
    const p = (state.aiConfigData?.providers || []).find((item) => item.id === el.dataset.id);
    if (p) {
      const saved = state.aiConfigData?.config;
      const sameAsSaved = saved && saved.provider === p.id;
      state.aiDraft = {
        provider: p.id,
        protocol: p.protocol || 'openai',
        baseUrl: sameAsSaved ? saved.baseUrl : (p.baseUrl || ''),
        model: sameAsSaved ? saved.model : (p.models?.[0] || ''),
        apiKey: '',
        enabled: sameAsSaved ? Boolean(saved.enabled) : true,
      };
      state.aiTestResult = null;
      state.aiFetchedModels = [];
      state.aiModelFilter = '';
      render();
    }
    return true;
  }
  if (action === 'ai-pick-model') {
    const m = el.dataset.model || '';
    const draft = syncAiDraftFromDom();
    draft.model = m;
    render();
    return true;
  }
  if (action === 'ai-test') {
    const draft = syncAiDraftFromDom();
    const payload = {
      provider: draft.provider,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      apiKey: (draft.apiKey || '').trim(),
    };
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config/test', { method: 'POST', body: payload });
      state.aiTestResult = res;
      if (res.config && state.aiConfigData) state.aiConfigData.config = res.config;
      toast(res.ok ? `检验通过（${res.latencyMs} ms）` : (res.message || '配置检验未通过'), res.ok ? '' : 'error');
      render();
    });
    return true;
  }
  if (action === 'ai-save-and-test') {
    const draft = syncAiDraftFromDom();
    const payload = {
      provider: draft.provider,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      apiKey: (draft.apiKey || '').trim(),
      enabled: Boolean(draft.enabled),
    };
    await withBusy(el, async () => {
      const savedRes = await api('/api/student/ai-config', { method: 'PUT', body: payload });
      if (state.learner && savedRes.consentModel !== undefined) state.learner.consentModel = Boolean(savedRes.consentModel);
      if (state.privacy && savedRes.consentModel !== undefined) state.privacy.model = Boolean(savedRes.consentModel);
      const testRes = await api('/api/student/ai-config/test', { method: 'POST', body: payload });
      state.aiTestResult = testRes;
      await loadAiConfig();
      state.aiDraft = null;
      toast(testRes.ok ? `已保存并检验通过（${testRes.latencyMs} ms）` : `已保存，但检验未通过：${testRes.message}`, testRes.ok ? '' : 'error');
      render();
    });
    return true;
  }
  if (action === 'ai-save') {
    const draft = syncAiDraftFromDom();
    const payload = {
      provider: draft.provider,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      apiKey: (draft.apiKey || '').trim(),
      enabled: Boolean(draft.enabled),
    };
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config', { method: 'PUT', body: payload });
      if (state.learner && res.consentModel !== undefined) state.learner.consentModel = Boolean(res.consentModel);
      if (state.privacy && res.consentModel !== undefined) state.privacy.model = Boolean(res.consentModel);
      await loadAiConfig();
      state.aiDraft = null;
      toast(payload.enabled ? 'AI API 配置已加密保存并启用' : 'AI API 配置已加密保存（当前未启用）');
      render();
    });
    return true;
  }
  if (action === 'ai-delete') {
    if (!window.confirm('确认清除已保存的个人 AI API 配置与密钥？')) return true;
    await withBusy(el, async () => {
      const res = await api('/api/student/ai-config', { method: 'DELETE' });
      if (state.learner && res.consentModel !== undefined) state.learner.consentModel = Boolean(res.consentModel);
      if (state.privacy && res.consentModel !== undefined) state.privacy.model = Boolean(res.consentModel);
      await loadAiConfig();
      state.aiDraft = null;
      state.aiTestResult = null;
      toast('已清除个人 AI API 配置（隐私授权可在「隐私与同意」页调整）');
      render();
    });
    return true;
  }
  return false;
}
