// 动态沙盒、草稿附入、费曼反讲与全局快捷键弹窗控制器（从 app.js 拆分）
import { state, api, toast, getDraft, setDraft } from '../lib/core.js';
import { openLabFromTrigger, stopLabCanvas } from '../lib/interactive-lab.js';

export function renderShortcutsModal() {
  if (!state.shortcutsOpen) return '';
  const rows = [
    ['Ctrl / ⌘ + K', '打开全局命令面板（搜课程 / 题号 / 教材）'],
    ['/', '聚焦当前页面搜索筛选框'],
    ['Alt + T', '一键切换浅色纸张 / 深色石墨主题'],
    ['?', '打开 / 关闭本快捷键速查表'],
    ['1 – 4', '单选题快速勾选对应选项'],
    ['Ctrl / ⌘ + Enter', '提交首答、发送追问或提交订正'],
    ['L', '做题 / 复盘页一键开关动态原理沙盒'],
    ['H', '双栏陪练台快速请求一级提示'],
    ['N', '解锁参考解析后一键跳至下一道未做题'],
    ['Esc', '关闭弹窗、动态沙盒或退出专注模式'],
  ];
  return `
  <div class="modal-backdrop" data-action="close-shortcuts">
    <div class="modal shortcuts-modal" role="dialog" aria-modal="true" aria-label="键盘快捷键速查">
      <div class="modal-head">
        <div>
          <span class="badge badge-info">Keyboard Workflow</span>
          <h2 class="book-modal-title" style="margin-top:6px">键盘快捷键速查</h2>
        </div>
        <button type="button" class="btn btn-sm btn-ghost" data-action="close-shortcuts" aria-label="关闭">✕</button>
      </div>
      <div class="shortcuts-grid">
        ${rows.map(([k, desc]) => `
          <div class="kbd-row">
            <span class="small">${desc}</span>
            <kbd class="cmdk-kbd">${k}</kbd>
          </div>`).join('')}
      </div>
    </div>
  </div>`;
}

export async function handleLabAndStudyAction(action, el, event, { render, withBusy }) {
  if (action === 'open-shortcuts') {
    state.shortcutsOpen = true;
    render();
    return true;
  }
  if (action === 'close-shortcuts') {
    if (event.target === el || el.tagName === 'BUTTON') {
      state.shortcutsOpen = false;
      render();
    }
    return true;
  }
  if (action === 'open-lab') {
    event.preventDefault();
    event.stopPropagation();
    const courseCode = el.dataset.course || state.course || state.exercise?.courseId || '';
    if (openLabFromTrigger({ kind: el.dataset.labKind || '', raw: el.dataset.labRaw || '', courseCode })) {
      render();
      document.getElementById('interactive-lab-drawer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return true;
  }
  if (action === 'toggle-lab') {
    if (state.lab?.open) {
      state.lab.open = false;
      stopLabCanvas();
      render();
    } else if (openLabFromTrigger({ kind: 'course', raw: '', courseCode: el.dataset.course || state.course || state.exercise?.courseId || '' })) {
      render();
      document.getElementById('interactive-lab-drawer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return true;
  }
  if (action === 'close-lab') {
    state.lab.open = false;
    stopLabCanvas();
    render();
    return true;
  }
  if (action === 'lab-mode') {
    state.lab.engine = el.dataset.engine || state.lab.engine;
    state.lab.mode = el.dataset.mode || state.lab.mode;
    state.lab.step = 0;
    state.lab.p1 = 50;
    state.lab.p2 = 50;
    render();
    return true;
  }
  if (action === 'lab-play') {
    state.lab.playing = !state.lab.playing;
    render();
    return true;
  }
  if (action === 'lab-step') {
    state.lab.playing = false;
    state.lab.step = (state.lab.step || 0) + 1;
    render();
    return true;
  }
  if (action === 'lab-reset') {
    state.lab.p1 = 50;
    state.lab.p2 = 50;
    state.lab.step = 0;
    state.lab.playing = true;
    render();
    return true;
  }
  if (action === 'lab-copy-tex') {
    const rawTex = state.lab?.raw || '';
    const box = document.getElementById('scratchpad-body');
    const drawer = box?.closest('.scratchpad-drawer');
    if (drawer) drawer.open = true;
    if (box && rawTex) {
      const wrapped = rawTex.includes('$') ? rawTex : `$${rawTex}$`;
      box.value = box.value.trim() ? `${box.value}\n${wrapped}` : wrapped;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      toast('已填入演算草稿纸');
    }
    return true;
  }
  if (action === 'attach-scratchpad') {
    const exId = state.exercise?.id;
    const padEl = document.getElementById('scratchpad-body');
    const draft = (padEl ? padEl.value : (exId ? getDraft(`scratch:${exId}`) : '')).trim();
    if (!draft) {
      const drawer = padEl?.closest('.scratchpad-drawer');
      if (drawer) drawer.open = true;
      padEl?.focus();
      toast('演算草稿纸还是空的，先在左侧写下你的推导步骤再附入');
      return true;
    }
    const replyEl = document.getElementById('reply-text');
    if (replyEl) {
      const block = `【我的演算草稿，请帮我看看哪一步出现偏差】\n${draft}`;
      replyEl.value = replyEl.value.trim() ? `${replyEl.value.trim()}\n\n${block}` : block;
      if (state.attempt?.id) setDraft(`reply:${state.attempt.id}`, replyEl.value);
      replyEl.focus();
      toast('已将演算草稿附入回复框，可直接点「发送想法」');
    }
    return true;
  }
  if (action === 'pick-confidence') {
    const val = el.dataset.confidence || '';
    state.selectedConfidence = state.selectedConfidence === val ? '' : val;
    render();
    return true;
  }
  if (action === 'step-check') {
    const ex = state.exercise;
    if (!ex) return true;
    const padEl = document.getElementById('scratchpad-body');
    const firstEl = document.getElementById('first-body');
    const stepText = (padEl?.value || firstEl?.value || '').trim();
    if (!stepText) {
      const drawer = padEl?.closest('.scratchpad-drawer');
      if (drawer) drawer.open = true;
      (firstEl || padEl)?.focus();
      toast('请先在作答框或下方演算草稿纸里写下第一步列式/思路，再点击核对', 'error');
      return true;
    }
    await withBusy(el, async () => {
      const res = await api(`/api/student/exercise/${ex.id}/step-check`, { method: 'POST', body: { stepText } });
      state.stepCheckResult = { exerciseId: ex.id, ...res };
      render();
    });
    return true;
  }
  if (action === 'feynman-challenge') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/feynman`, { method: 'POST', body: {} });
      if (data.turn) state.turns = [...state.turns, data.turn];
      toast('费曼反讲已出题：试着当小老师指出同桌的误区');
      render();
    });
    return true;
  }
  return false;
}
