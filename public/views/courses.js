import { state, PAGE_SIZE, COURSE_CATS, categoryOf, kindLabel, esc, richText, fmtTime, verdictBadge, getDraft } from '../lib/core.js';

export function renderCourseGrid() {
  const kw = state.courseFilter.trim().toLowerCase();
  const visible = state.courses.filter((c) => {
    const cat = categoryOf(c.code);
    if (state.courseCategory !== 'all' && cat.key !== state.courseCategory) return false;
    if (kw && !`${c.name} ${c.summary} ${c.code}`.toLowerCase().includes(kw)) return false;
    return true;
  });

  const catCounts = { all: state.courses.length };
  for (const c of state.courses) {
    const k = categoryOf(c.code).key;
    catCounts[k] = (catCounts[k] || 0) + 1;
  }

  return `
  <div class="page-header">
    <div>
      <h1>探索课程</h1>
      <p>覆盖大一公共基础与 408 专业课 · 共 ${state.courses.length} 门课程，选择一门进入练习。</p>
    </div>
    <div class="search-box">
      <input type="text" id="course-filter" aria-label="搜索课程" placeholder="筛选课程名称或关键词…" value="${esc(state.courseFilter)}">
      <span class="search-kbd">/</span>
    </div>
  </div>

  <div class="cat-pills" role="tablist" aria-label="课程分类">
    ${COURSE_CATS.map((cat) => `
      <button class="cat-pill ${state.courseCategory === cat.key ? 'active' : ''}" data-action="filter-cat" data-cat="${cat.key}">
        ${cat.label}<span class="n">${catCounts[cat.key] || 0}</span>
      </button>`).join('')}
  </div>

  ${visible.length ? `
  <div class="bento-grid">
    ${visible.map((c) => {
      const hasPack = c.pack && c.pack.status === 'published' && c.trainingCount > 0;
      const cat = categoryOf(c.code);
      return `
      <button class="bento-card" data-action="pick-course" data-code="${esc(c.code)}" ${hasPack ? '' : 'disabled'}>
        <div class="bento-top">
          <span class="bento-cat" data-cat="${cat.key}">${cat.label}</span>
          ${c.pack?.requiresSignoff ? '<span class="badge badge-warn">示例</span>' : ''}
        </div>
        <h3>${esc(c.name)}</h3>
        <p>${esc(c.summary)}</p>
        <div class="bento-foot">
          <span class="mono">${hasPack ? `${c.trainingCount} 道题 · v${c.pack.versionNo}` : '暂未开放'}</span>
          <span class="go">${hasPack ? '进入 →' : '敬请期待'}</span>
        </div>
      </button>`;
    }).join('')}
  </div>` : '<div class="empty">没有匹配的课程，试试切换分类或清空搜索词。</div>'}`;
}

export function renderExerciseList(course) {
  return `
  <div class="page-header">
    <div>
      <h1>${esc(course.name)}</h1>
      <p>题包 v${course.pack.versionNo} · 共 ${state.exercises.length} 道训练题${course.pack.requiresSignoff ? ' · 示例题包' : ''}</p>
    </div>
    ${state.exercises.length > PAGE_SIZE ? `
    <div class="search-box">
      <input type="text" id="exercise-filter" aria-label="筛选题目" placeholder="按题号或关键词筛选…" value="${esc(state.exerciseFilter)}">
      <span class="search-kbd">/</span>
    </div>` : ''}
  </div>

  ${Array.isArray(state.books) && state.books.length ? `
  <details class="books-drawer">
    <summary>
      <span>对应教材与参考书 · ${state.books.length} 本（点击直达教材库详情）</span>
      <span class="tiny muted">展开 / 收起</span>
    </summary>
    <div class="books-grid">
      ${state.books.map((b) => `
      <div class="book-tile ${b.id ? 'book-tile-clickable' : ''}" ${b.id ? `data-action="open-book" data-id="${b.id}" role="button" tabindex="0"` : ''}>
        <span class="badge badge-info">${esc(b.tag || '参考书')}</span>
        <strong>${esc(b.title)}</strong>
        <div class="author">${esc(b.author || '')}</div>
        ${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}
        ${b.id ? '<div class="tiny" style="margin-top:6px;color:var(--accent-2)">查看获取途径与笔记 →</div>' : ''}
      </div>`).join('')}
    </div>
  </details>` : ''}

  <div id="exercise-list"><div class="empty">正在加载题目…</div></div>`;
}

export function renderExerciseItems() {
  const box = document.getElementById('exercise-list');
  if (!box) return;
  if (!state.exercises.length) { box.innerHTML = '<div class="empty">暂无可练习的题目</div>'; return; }
  const kw = state.exerciseFilter.trim().toLowerCase();
  const filtered = kw ? state.exercises.filter((ex) => `${ex.code} ${ex.title}`.toLowerCase().includes(kw)) : state.exercises;
  if (!filtered.length) { box.innerHTML = '<div class="empty">没有匹配的题目</div>'; return; }

  const shown = filtered.slice(0, state.exerciseLimit);
  const rest = filtered.length - shown.length;
  box.innerHTML = `
  <div class="issue-list">
    ${shown.map((ex) => `
      <button class="issue-row" data-action="open-exercise" data-id="${ex.id}">
        <span class="issue-code">${esc(ex.code)}</span>
        <span class="issue-title">${esc(ex.title)}</span>
        <span class="badge badge-neutral">${esc(kindLabel(ex.kind))}</span>
        ${ex.attempted ? '<span class="badge badge-ok">已提交</span>' : ''}
      </button>`).join('')}
  </div>
  ${rest > 0 ? `<button class="btn btn-block" style="margin-top:12px" data-action="more-exercises">加载更多（剩余 ${rest} 道）</button>` : ''}`;
}

function renderLinkedBooksBar() {
  const linked = (state.books || []).filter((b) => b.id).slice(0, 2);
  if (!linked.length) return '';
  return `
  <div class="linked-books-bar">
    <span class="tiny muted">对应教材：</span>
    ${linked.map((b) => `<button class="chip chip-btn" data-action="open-book" data-id="${b.id}">《${esc(b.title)}》↗</button>`).join('')}
  </div>`;
}

export function renderExercise() {
  const ex = state.exercise;
  if (!ex) return '<div class="empty">未选中题目</div>';
  const needsConsent = !state.learner.consentShare;
  const isChoice = Array.isArray(ex.options) && ex.options.length > 0;
  const reviewBanner = state.reviewItemId ? `
    <div class="notice notice-info" style="margin-bottom:12px">
      <strong>复习模式</strong>：这道题来自错题本${state.reviewExerciseTitle ? `（知识点：${esc(state.reviewExerciseTitle)}）` : ''}；答完会自动安排下一次复习。作答题仍按首答不可覆盖记录。
    </div>` : '';
  return `
  <div class="panel">
    ${reviewBanner}
    <div class="row" style="justify-content:space-between;margin-bottom:8px">
      <div class="row tight">
        <span class="badge badge-info">${esc(kindLabel(ex.kind))}</span>
        <span class="tiny mono muted">${esc(ex.code)} · v${ex.packVersionNo}</span>
      </div>
      <button class="btn btn-sm btn-ghost" data-action="toggle-focus" title="隐藏侧边栏专注作答">${state.focusMode ? '退出专注' : '专注模式'}</button>
    </div>
    <h1 style="font-size:22px;margin-bottom:12px">${esc(ex.title)}</h1>
    ${renderLinkedBooksBar()}

    <div class="material-box" style="margin-top:12px">${richText(ex.material)}</div>
    <p style="margin-top:16px;font-size:15px;color:var(--ink)">${richText(ex.question)}</p>
    ${ex.requirement ? `<p class="small muted">${richText(ex.requirement)}</p>` : ''}

    <div class="divider"></div>

    ${isChoice ? `
    <div class="field">
      <span>选择你的判断 <span class="hint">按数字键 1–${ex.options.length} 可快选 · Ctrl+Enter 提交</span></span>
      <div class="stack" id="choice-options">
        ${ex.options.map((o) => `
          <label class="choice-row">
            <input type="radio" name="choice" value="${esc(o.id)}">
            <span class="choice-key">${esc(o.id)}</span>
            <span>${richText(o.text)}</span>
          </label>`).join('')}
      </div>
    </div>` : `
    <div class="field">
      <span>写下你的第一次尝试 <span class="hint">Ctrl+Enter 提交 · 本机自动暂存草稿</span></span>
      <textarea id="first-body" aria-label="你的首次作答" class="${ex.kind === 'program' ? 'mono' : ''}" rows="4" placeholder="${ex.kind === 'program' ? 'score >= 60'
        : ex.kind === 'numeric' ? '写出最终数值与单位'
        : ex.kind === 'open' ? '先写结论，再写关键步骤或依据'
        : '写下你自己的句子…'}">${esc(getDraft(`first:${ex.id}`))}</textarea>
    </div>`}

    ${needsConsent ? `
    <div class="notice notice-info" style="margin-bottom:14px">
      <label class="row" style="align-items:flex-start;gap:8px;flex-wrap:nowrap">
        <input type="checkbox" id="consent-share" style="margin-top:4px;flex:none" ${state.consentDraft ? 'checked' : ''}>
        <span>同意将本次匿名作答与订正记入学习记录（不可覆盖）。</span>
      </label>
      <label class="row" style="align-items:flex-start;gap:8px;margin-top:8px;flex-wrap:nowrap">
        <input type="checkbox" id="consent-model" style="margin-top:4px;flex:none" ${state.modelDraft ? 'checked' : ''}>
        <span>可选：开启 AI 模型灵活追问（不勾选则使用教师审核的固定规则）。</span>
      </label>
      <div class="tiny muted" style="margin-top:8px">同意文本版本 ${esc(state.consentTextVersion || '')} · 可在「隐私与同意」页撤回</div>
    </div>` : ''}

    <div class="row" style="justify-content:space-between">
      <span class="tiny muted">首次作答不可覆盖 · 订正后显示参考答案</span>
      <button class="btn btn-primary" data-action="submit-first">提交首次尝试</button>
    </div>
  </div>`;
}

export function renderAttempt() {
  const attempt = state.attempt;
  if (!attempt || !state.exercise) return '<div class="empty">没有作答记录</div>';
  const ex = state.exercise;
  const turns = state.turns || [];
  const latestQuestion = [...turns].reverse().find((t) => t.question)?.question || '';
  const isChoice = Array.isArray(ex.options) && ex.options.length > 0;

  const firstBodyHtml = (() => {
    if (isChoice) {
      const picked = ex.options.find((o) => o.id === attempt.body);
      return picked ? `<div class="material-box"><strong>${esc(picked.id)}.</strong> ${richText(picked.text)}</div>` : `<div class="material-box">${esc(attempt.body)}</div>`;
    }
    return `<div class="material-box mono">${esc(attempt.body)}</div>`;
  })();

  return `
  <div class="panel">
    <div class="panel-head">
      <div>
        <span class="tiny mono muted">${esc(ex.code)} · ${fmtTime(attempt.createdAt)}</span>
        <h1 style="font-size:21px;margin-top:3px">${esc(ex.title)}</h1>
      </div>
      <div class="row tight">
        <button class="btn btn-sm btn-ghost" data-action="toggle-focus">${state.focusMode ? '退出专注' : '专注模式'}</button>
        ${verdictBadge(state.assessment?.verdict, ex.kind)}
      </div>
    </div>
    ${renderLinkedBooksBar()}

    ${ex.material ? `
    <details class="books-drawer" style="margin:12px 0 16px">
      <summary><span>查看原题</span><span class="tiny muted">展开</span></summary>
      <div style="padding:14px 18px;border-top:1px solid var(--border)">
        <div class="material-box">${richText(ex.material)}</div>
        ${ex.question ? `<p class="small" style="margin-top:10px">${richText(ex.question)}</p>` : ''}
      </div>
    </details>` : ''}

    <div class="split">
      <div>
        <div class="tiny muted" style="margin-bottom:6px">首次作答（不可覆盖）</div>
        ${firstBodyHtml}
      </div>
      <div>
        <div class="tiny muted" style="margin-bottom:6px">核对要点</div>
        <div class="material-box" style="border-left-color:var(--border-strong)">
          ${(state.assessment?.findings || []).slice(0, 3).map((f) => `<div>• ${esc(f)}</div>`).join('')
            || (ex.kind === 'open' ? '开放题按评分标准逐条评估。' : '未发现可核对的差异。')}
        </div>
      </div>
    </div>
  </div>

  <div class="panel">
    <div class="panel-head">
      <h3>陪练追问</h3>
      <div class="row tight">
        <button class="btn btn-sm" data-action="hint" data-level="1" title="快捷键 H">一级提示</button>
        <button class="btn btn-sm" data-action="hint" data-level="2">二级提示</button>
        <button class="btn btn-sm btn-ghost" data-action="favorite-question" ${latestQuestion ? '' : 'disabled'}>收藏此问</button>
      </div>
    </div>
    <div class="${turns.length ? 'timeline' : ''}">
      ${turns.map((t) => `
        <div class="turn-card ${t.kind === 'hint' ? 'is-hint' : ''}">
          ${t.observation ? `<div class="small" style="color:var(--ink-2)">${richText(t.observation)}</div>` : ''}
          ${t.question ? `<div class="turn-q">${richText(t.question)}</div>` : ''}
          <div class="tiny muted" style="margin-top:8px">${fmtTime(t.createdAt)} · ${t.source === 'model' ? 'AI 模型' : t.source === 'fallback' ? '规则回退' : '规则引擎'}</div>
        </div>`).join('') || '<div class="empty">还没有追问</div>'}
    </div>
  </div>

  <div class="panel">
    <div class="panel-head">
      <h3>回答追问</h3>
      <span class="tiny muted">只针对最后一个追问 · Ctrl+Enter 提交</span>
    </div>
    ${latestQuestion ? `
    <div class="notice notice-info" style="margin-bottom:12px">正在回答：${richText(latestQuestion)}</div>
    <div class="field">
      <textarea id="reply-text" rows="3" aria-label="回复追问" placeholder="写下你现在的想法或改写后的句子，可以连续往返；订正稿请在下面提交。">${esc(getDraft(`reply:${attempt.id}`))}</textarea>
    </div>
    <div class="row" style="justify-content:flex-end">
      <button class="btn btn-primary" data-action="send-message">提交想法</button>
    </div>` : '<div class="empty">还没有可回答的追问，先提交首次尝试。</div>'}
  </div>

  <div class="panel">
    <div class="panel-head">
      <h3>提交订正</h3>
      <button class="btn btn-sm btn-ghost" data-action="make-summary">生成求助摘要</button>
    </div>
    ${isChoice ? `
    <div class="stack" id="correction-options" style="margin-bottom:14px">
      ${ex.options.map((o) => `
        <label class="choice-row">
          <input type="radio" name="correction-choice" value="${esc(o.id)}">
          <span class="choice-key">${esc(o.id)}</span>
          <span>${richText(o.text)}</span>
        </label>`).join('')}
    </div>` : `
    <div class="field">
      <textarea id="correction-body" aria-label="订正后的内容" rows="3" placeholder="改完后提交，原稿会保留在上方；订正后展示参考答案。">${esc(getDraft(`corr:${attempt.id}`))}</textarea>
    </div>`}
    <div class="row" style="justify-content:flex-end">
      <button class="btn btn-primary" data-action="submit-correction">提交订正</button>
    </div>

    ${(state.corrections || []).length ? `
    <div class="divider"></div>
    <div class="stack">
      ${state.corrections.map((c, i) => {
        const picked = isChoice ? ex.options.find((o) => String(o.id).toUpperCase() === String(c.body || '').trim().toUpperCase()) : null;
        return `
        <div>
          <div class="tiny muted" style="margin-bottom:5px">订正 ${i + 1} · ${fmtTime(c.createdAt)}</div>
          <div class="material-box ${picked ? '' : 'mono'}" style="border-left-color:var(--ok)">${picked ? `<strong>${esc(picked.id)}.</strong> ${richText(picked.text)}` : esc(c.body)}</div>
        </div>`;
      }).join('')}
    </div>` : ''}
  </div>

  ${state.summary ? `
  <div class="panel">
    <div class="panel-head"><h3>求助摘要</h3><button class="btn btn-sm" data-action="copy-summary">复制摘要</button></div>
    <pre class="summary">${esc(state.summary)}</pre>
  </div>` : ''}

  ${state.reference ? (() => {
    const nextEx = (state.exercises || []).find((item) => !item.attempted && item.id !== ex.id) || null;
    return `
  <div class="panel reference-panel">
    <div class="panel-head"><h3>参考答案</h3><span class="badge badge-ok">订正后解锁</span></div>
    ${state.reference.answerText ? `<p style="font-size:15.5px;margin-bottom:12px"><strong>${state.reference.kind === 'choice' && state.reference.answer ? `${esc(state.reference.answer)}. ` : ''}${richText(state.reference.answerText)}</strong></p>` : ''}
    ${state.reference.explain ? `<div class="material-box" style="border-left-color:var(--ok)">${richText(state.reference.explain)}</div>` : ''}
    <div class="row" style="justify-content:flex-end;margin-top:16px">
      <button class="btn btn-sm" data-action="go-nav" data-nav="today">返回今日任务</button>
      ${nextEx ? `<button class="btn btn-sm btn-primary" data-action="open-exercise" data-id="${nextEx.id}">继续下一题（${esc(nextEx.code)}）→</button>` : '<button class="btn btn-sm btn-primary" data-action="back-course">返回题单</button>'}
    </div>
  </div>`;
  })() : ''}`;
}
