// 动态沙盒、草稿附入、费曼反讲与全局快捷键弹窗控制器（从 app.js 拆分）
import { state, api, toast, getDraft, setDraft, ensureShareConsent } from '../lib/core.js';
import { openLabFromTrigger, stopLabCanvas, LAB_ENGINES } from '../lib/interactive-lab.js';

let pomoTimer = null;
function stopPomoTimer() {
  if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
}
function fmtPomo(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function startPomoTimer(render) {
  stopPomoTimer();
  pomoTimer = setInterval(() => {
    if (!state.pomodoro?.running) { stopPomoTimer(); return; }
    state.pomodoro.leftSec = Math.max(0, (state.pomodoro.leftSec || 0) - 1);
    const el = document.getElementById('pomo-time');
    if (el) el.textContent = fmtPomo(state.pomodoro.leftSec);
    if (state.pomodoro.leftSec === 0) {
      state.pomodoro.running = false;
      stopPomoTimer();
      toast('已完成一轮 25 分钟专注陪练！建议回顾刚刚答错或标记的知识点。');
      render();
    }
  }, 1000);
}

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
    ['Alt + ← / →', '限时自测页快速切换上一题 / 下一题'],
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
  if (action === 'lab-note-to-scratch') {
    const eng = LAB_ENGINES[state.lab?.engine] || null;
    const mode = eng?.modes?.find((m) => m.id === state.lab?.mode) || eng?.modes?.[0];
    const box = document.getElementById('scratchpad-body');
    const drawer = box?.closest('.scratchpad-drawer');
    if (drawer) drawer.open = true;
    if (box) {
      const note = `【动态沙盒观察 · ${mode?.label || eng?.title || '原理演示'}】参数 (${state.lab?.p1 ?? 50}, ${state.lab?.p2 ?? 50})：`;
      box.value = box.value.trim() ? `${box.value}\n${note}` : note;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.focus();
      toast('已将实验观察模板记入草稿纸');
    }
    return true;
  }
  if (action === 'toggle-pomodoro') {
    state.pomodoro = state.pomodoro || { running: false, leftSec: 1500, totalSec: 1500 };
    if (state.pomodoro.leftSec <= 0) state.pomodoro.leftSec = state.pomodoro.totalSec || 1500;
    state.pomodoro.running = !state.pomodoro.running;
    if (state.pomodoro.running) {
      startPomoTimer(render);
      toast('25 分钟心流番茄钟已开启');
    } else {
      stopPomoTimer();
      toast('番茄钟已暂停');
    }
    render();
    return true;
  }
  if (action === 'reset-pomodoro') {
    stopPomoTimer();
    state.pomodoro = { running: false, leftSec: 1500, totalSec: 1500 };
    toast('番茄钟已重置为 25:00');
    render();
    return true;
  }
  if (action === 'fill-first-to-corr') {
    const body = state.attempt?.body || '';
    const box = document.getElementById('correction-body');
    if (!box || !body) { toast('当前没有可带入的首次作答文本', 'error'); return true; }
    box.value = body;
    if (state.attempt?.id) setDraft(`corr:${state.attempt.id}`, body);
    box.focus();
    try { box.setSelectionRange(body.length, body.length); } catch { /* ignore */ }
    toast('已带入首次作答原文，可直接在此基础上微调');
    return true;
  }
  if (action === 'copy-weekly-md') {
    const r = state.weeklyReport;
    if (!r) { toast('暂无可复制的周报数据', 'error'); return true; }
    const lines = [
      `# 学习陪练 · AI 导师每周学情诊断书（${state.learner?.code || ''}）`,
      '',
      `> 生成时间：${new Date().toLocaleString()} · 统计周期：近 ${r.periodDays || 7} 天`,
      '',
      '## 核心进度',
      `- 首答练习：${r.stats?.firstAttempts || 0} 题`,
      `- 自主订正：${r.stats?.corrections || 0} 次`,
      `- 独立复测：${r.stats?.retests || 0} 题`,
      `- 独立掌握考点：${r.stats?.totalMastered || 0} 项`,
      '',
      '## 导师建议',
      r.advice || '',
      '',
    ];
    if ((r.overconfidentMistakes || []).length) {
      lines.push('## 高自信盲区（笃定却答错）');
      for (const m of r.overconfidentMistakes) lines.push(`- **${m.code}** ${m.title}（${m.courseName}）`);
      lines.push('');
    }
    if ((r.illusionWarnings || []).length) {
      lines.push('## 假性掌握预警');
      for (const w of r.illusionWarnings) lines.push(`- **${w.kpName}**（${w.courseName}）：${w.reason}`);
      lines.push('');
    }
    if ((r.errorBreakdown || []).length) {
      lines.push('## 近 30 天高频错因');
      for (const e of r.errorBreakdown) lines.push(`- ${e.label}：${e.count} 次`);
      lines.push('');
    }
    const md = lines.join('\n');
    try {
      await navigator.clipboard.writeText(md);
      toast('AI 学情周报 Markdown 已复制到剪贴板');
    } catch {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `learning-coach-weekly-${state.learner?.code || 'report'}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      toast('已导出 AI 学情周报 Markdown');
    }
    return true;
  }
  if (action === 'export-progress-md') {
    const tagFilter = state.progressTagFilter || 'all';
    const tagLabels = {
      scope_missed: '审题漏限定词',
      concept_confused: '概念公式记混',
      boundary_missed: '临界值漏检',
      calc_typo: '计算或拼写笔误',
    };
    const courses = (state.progress || []).map((c) => ({
      ...c,
      items: (c.items || []).filter((item) => {
        if (tagFilter === 'all') return true;
        if (tagFilter === 'mistakes') return Boolean(item.errorTag) || item.first?.verdict === 'deny' || item.corrections > 0;
        if (tagFilter === 'overconfident') return item.first?.confidence === 'sure' && item.first?.verdict === 'deny';
        return item.errorTag === tagFilter;
      }),
    })).filter((c) => c.items.length > 0);
    const lines = [
      `# 学习陪练 · 考前复盘避坑单（${state.learner?.code || ''}）`,
      '',
      `> 导出时间：${new Date().toLocaleString()} · 筛选视图：${tagFilter}`,
      '',
    ];
    for (const c of courses) {
      lines.push(`## ${c.name}（${c.items.length} 题）`, '');
      for (const it of c.items) {
        const flags = [];
        if (it.first?.confidence === 'sure' && it.first?.verdict === 'deny') flags.push('笃定却答错');
        if (it.errorTag && tagLabels[it.errorTag]) flags.push(tagLabels[it.errorTag]);
        if (it.corrections > 0) flags.push(`已订正 ${it.corrections} 次`);
        lines.push(`- **${it.code}** ${it.title}${flags.length ? `（${flags.join(' / ')}）` : ''}`);
        if (it.personalNote) lines.push(`  - 考前备忘：${it.personalNote}`);
        if (it.lastCorrection) lines.push(`  - 订正小结：${it.lastCorrection}`);
      }
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `learning-coach-review-${state.learner?.code || 'notes'}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('已导出 Markdown 考前复盘讲义');
    return true;
  }
  if (action === 'export-notes-md') {
    const notes = state.allBookNotes || [];
    if (!notes.length) { toast('当前没有可导出的读书笔记', 'error'); return true; }
    const byBook = new Map();
    for (const n of notes) {
      const k = n.bookTitle || `书目 #${n.bookId}`;
      if (!byBook.has(k)) byBook.set(k, []);
      byBook.get(k).push(n);
    }
    const lines = [
      `# 电子图书馆 · 个人读书笔记集（${state.learner?.code || ''}）`,
      '',
      `> 导出时间：${new Date().toLocaleString()} · 共 ${notes.length} 条笔记`,
      '',
    ];
    for (const [title, list] of byBook.entries()) {
      lines.push(`## 《${title}》`, '');
      for (const n of list) {
        lines.push(`- ${n.chapter ? `**[${n.chapter}]** ` : ''}${n.body}`);
      }
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `learning-coach-book-notes-${state.learner?.code || 'notes'}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('已导出 Markdown 读书笔记集');
    return true;
  }
  if (action === 'save-ex-note') {
    const exId = Number(el.dataset.id || state.exercise?.id);
    if (!exId) return true;
    const note = document.getElementById('ex-personal-note')?.value.trim() || '';
    await withBusy(el, async () => {
      if (!(await ensureShareConsent('保存随题考前备忘贴'))) return;
      const res = await api(`/api/student/exercise/${exId}/note`, { method: 'PUT', body: { note } });
      state.personalNote = res.note || '';
      for (const c of (state.progress || [])) {
        for (const it of (c.items || [])) {
          if (Number(it.exerciseId) === exId) it.personalNote = state.personalNote;
        }
      }
      toast(state.personalNote ? '随题备忘贴已保存' : '随题备忘贴已清空');
      render();
    });
    return true;
  }
  if (action === 'preview-first') {
    const ex = state.exercise;
    if (!ex) return true;
    const isChoice = Array.isArray(ex.options) && ex.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="choice"]:checked')?.value || '')
      : (document.getElementById('first-body')?.value || '');
    if (!body.trim()) { toast(isChoice ? '请先选一项再试做' : '请先写下你的尝试再试做', 'error'); return true; }
    await withBusy(el, async () => {
      const res = await api('/api/student/preview', { method: 'POST', body: { exerciseId: ex.id, body } });
      state.previewResult = { exerciseId: ex.id, ...res };
      toast('已完成本机规则试算（未保存至服务器）');
      render();
    });
    return true;
  }
  if (action === 'consent-and-submit-first') {
    state.consentDraft = true;
    const shareBox = document.getElementById('consent-share');
    if (shareBox) shareBox.checked = true;
    const submitBtn = document.querySelector('[data-action="submit-first"]');
    if (submitBtn) submitBtn.click();
    return true;
  }
  if (action === 'copy-attempt-md') {
    const ex = state.exercise;
    const attempt = state.attempt;
    if (!ex || !attempt) return true;
    const lines = [
      `# ${ex.code} ${ex.title}`,
      '',
      ...(ex.material ? ['## 题面材料', ex.material, ''] : []),
      ...(ex.question ? ['## 问题', ex.question, ''] : []),
      '## 首次作答',
      attempt.body || '（空）',
      '',
    ];
    if ((state.turns || []).length) {
      lines.push('## AI 老师陪练对话');
      for (const t of state.turns) {
        if (t.observation) lines.push(`- 观察：${t.observation}`);
        if (t.question) lines.push(`- 追问：${t.question}`);
      }
      lines.push('');
    }
    if ((state.corrections || []).length) {
      lines.push('## 订正与小结');
      state.corrections.forEach((c, idx) => lines.push(`${idx + 1}. ${c.body}`));
      lines.push('');
    }
    if (state.reference) {
      lines.push('## 参考解析');
      if (state.reference.answerText) lines.push(`**答案**：${state.reference.answerText}`);
      if (state.reference.explain) lines.push(state.reference.explain);
      lines.push('');
    }
    if (state.personalNote) {
      lines.push('## 考前备忘贴', state.personalNote, '');
    }
    const md = lines.join('\n').trim();
    try {
      await navigator.clipboard.writeText(md);
      toast('已复制本题 Markdown 推导笔记（可直接粘贴至 Obsidian / Notion）');
    } catch {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${ex.code || 'exercise'}-note.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      toast('剪贴板不可用，已改为下载 Markdown 笔记');
    }
    return true;
  }
  if (action === 'set-weekly-goal') {
    const goal = Number(el.dataset.goal);
    if ([5, 10, 20].includes(goal)) {
      state.weeklyGoal = goal;
      try { localStorage.setItem('lc_weekly_goal', String(goal)); } catch { /* ignore */ }
      toast(`每周练习目标已设为 ${goal} 题`);
      render();
    }
    return true;
  }
  if (action === 'start-flashcards') {
    const tagFilter = state.progressTagFilter || 'all';
    const tagLabels = {
      scope_missed: '审题漏限定词',
      concept_confused: '概念公式记混',
      boundary_missed: '临界值漏检',
      calc_typo: '计算或拼写笔误',
    };
    const queue = [];
    const courseFilter = state.progressCourseFilter || 'all';
    for (const c of (state.progress || [])) {
      if (courseFilter !== 'all' && c.code !== courseFilter) continue;
      for (const it of (c.items || [])) {
        const hit = tagFilter === 'all'
          ? (Boolean(it.personalNote) || Boolean(it.errorTag) || it.first?.verdict === 'deny' || it.corrections > 0)
          : tagFilter === 'mistakes'
            ? (Boolean(it.errorTag) || it.first?.verdict === 'deny' || it.corrections > 0)
            : tagFilter === 'overconfident'
              ? (it.first?.confidence === 'sure' && it.first?.verdict === 'deny')
              : (it.errorTag === tagFilter);
        if (!hit) continue;
        queue.push({
          exerciseId: it.exerciseId,
          attemptId: it.first?.id || null,
          courseName: c.name,
          code: it.code,
          title: it.title,
          question: it.question || '',
          material: it.material || '',
          errorLabel: it.errorTag ? (tagLabels[it.errorTag] || '') : '',
          overconfident: Boolean(it.first?.confidence === 'sure' && it.first?.verdict === 'deny'),
          personalNote: it.personalNote || '',
          lastCorrection: it.lastCorrection || '',
        });
      }
    }
    if (!queue.length) {
      toast('当前筛选下暂无错题或备忘贴可生成闪卡，试着先做几道题或切换筛选', 'error');
      return true;
    }
    state.flashcards = { queue, flipped: false, passed: 0, total: queue.length };
    render();
    return true;
  }
  if (action === 'flashcard-flip') {
    if (state.flashcards) { state.flashcards.flipped = !state.flashcards.flipped; render(); }
    return true;
  }
  if (action === 'flashcard-pass') {
    const fc = state.flashcards;
    if (fc && fc.queue.length) {
      fc.queue.shift();
      fc.passed = (fc.passed || 0) + 1;
      fc.flipped = false;
      if (!fc.queue.length) {
        state.flashcards = null;
        toast('太棒了！本轮考前翻转闪卡已全部过关！');
      }
      render();
    }
    return true;
  }
  if (action === 'flashcard-again') {
    const fc = state.flashcards;
    if (fc && fc.queue.length) {
      const cur = fc.queue.shift();
      fc.queue.push(cur);
      fc.flipped = false;
      render();
    }
    return true;
  }
  if (action === 'close-flashcards') {
    state.flashcards = null;
    render();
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
