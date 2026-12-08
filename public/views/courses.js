import { state, PAGE_SIZE, COURSE_CATS, categoryOf, kindLabel, esc, richText, fmtTime, verdictBadge, getDraft } from '../lib/core.js';
import { renderLabLauncherBtn, renderInlineLabDrawer } from '../lib/interactive-lab.js';

export function renderCourseCards() {
  const kw = state.courseFilter.trim().toLowerCase();
  const visible = state.courses.filter((c) => {
    const cat = categoryOf(c.code);
    if (state.courseCategory !== 'all' && cat.key !== state.courseCategory) return false;
    if (kw && !`${c.name} ${c.summary} ${c.code}`.toLowerCase().includes(kw)) return false;
    return true;
  });
  if (!visible.length) return '<div class="empty">没有匹配的课程，试试切换分类或清空搜索词。</div>';
  return `
  <div class="bento-grid">
    ${visible.map((c) => {
      const hasPack = c.pack && c.pack.status === 'published' && c.trainingCount > 0;
      const cat = categoryOf(c.code);
      const done = c.attemptedCount || 0;
      const pct = hasPack ? Math.min(100, Math.round((done / c.trainingCount) * 100)) : 0;
      return `
      <button class="bento-card" data-action="pick-course" data-code="${esc(c.code)}" ${hasPack ? '' : 'disabled'}>
        <div class="bento-top">
          <span class="bento-cat" data-cat="${cat.key}">${cat.label}</span>
          ${done > 0 ? `<span class="badge badge-ok">已练 ${done}</span>` : ''}
        </div>
        <h3>${esc(c.name)}</h3>
        <p>${esc(c.summary)}</p>
        ${hasPack ? `<div class="course-progress-bar"><i style="width:${pct}%"></i></div>` : ''}
        <div class="bento-foot">
          <span class="mono">${hasPack ? `${c.trainingCount} 道题` : '暂未开放'}</span>
          <span class="go">${hasPack ? '进入 →' : '敬请期待'}</span>
        </div>
      </button>`;
    }).join('')}
  </div>`;
}

export function renderCourseGrid() {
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

  <div id="course-grid-cards">${renderCourseCards()}</div>`;
}

export function renderExerciseList(course) {
  const diag = state.courseDiagnostic;
  const kps = diag?.courseCode === course.code ? (diag.kps || []) : [];
  const ms = diag?.courseCode === course.code ? diag.milestone : null;
  return `
  <div class="page-header">
    <div>
      <h1>${esc(course.name)}</h1>
      <p>共 ${state.exercises.length} 道训练题${ms ? ` · 48h 留存测验进度 ${Math.min(ms.completedCount, ms.threshold)}/${ms.threshold}${ms.completedAt ? '（已自动排期）' : ''}` : ''}</p>
    </div>
    <div class="row tight">
      <button class="btn btn-sm" data-action="start-exam" data-course="${esc(course.code)}">⏱️ 10 题限时自测</button>
      <button class="btn btn-sm btn-primary" data-action="random-exercise">🎲 随机抽一题</button>
      ${state.exercises.length > PAGE_SIZE ? `
      <div class="search-box">
        <input type="text" id="exercise-filter" aria-label="筛选题目" placeholder="按题号或关键词筛选…" value="${esc(state.exerciseFilter)}">
        <span class="search-kbd">/</span>
      </div>` : ''}
    </div>
  </div>

  ${kps.length ? `
  <div class="panel" style="margin-bottom:14px;padding:14px 16px">
    <div class="row" style="justify-content:space-between;margin-bottom:8px;flex-wrap:wrap;gap:8px">
      <div>
        <strong class="small">AI 老师 3 分钟考点微讲义 & 按考点筛选</strong>
        <span class="tiny muted" style="margin-left:8px">点击考点名按章节筛题，点 📖 看微讲义</span>
      </div>
      <button class="btn btn-xs btn-primary" data-action="course-gen-variant" data-course="${esc(course.code)}" data-kp="${state.exerciseKpFilter || kps[0].id}">✨ 让 AI 老师现出 1 道新题</button>
    </div>
    <div class="guide-chips">
      <button class="chip chip-btn ${!state.exerciseKpFilter ? 'chip-shelf' : ''}" data-action="filter-ex-kp" data-kp="0">全部考点</button>
      ${kps.slice(0, 12).map((kp) => `
        <span class="kp-chip-pair">
          <button class="chip chip-btn ${state.exerciseKpFilter === kp.id ? 'chip-shelf' : ''}" data-action="filter-ex-kp" data-kp="${kp.id}">${esc(kp.name)}</button>
          <button class="chip chip-btn" data-action="open-guide" data-kp="${kp.id}" title="查看「${esc(kp.name)}」3 分钟微讲义">📖</button>
        </span>`).join('')}
    </div>
  </div>` : ''}

  <div class="cat-pills" style="margin-bottom:12px">
    <button class="cat-pill ${state.exerciseStatusFilter === 'all' ? 'active' : ''}" data-action="filter-ex-status" data-status="all">全部<span class="n">${state.exercises.length}</span></button>
    <button class="cat-pill ${state.exerciseStatusFilter === 'todo' ? 'active' : ''}" data-action="filter-ex-status" data-status="todo">未做<span class="n">${state.exercises.filter((e) => !e.attempted).length}</span></button>
    <button class="cat-pill ${state.exerciseStatusFilter === 'done' ? 'active' : ''}" data-action="filter-ex-status" data-status="done">已做<span class="n">${state.exercises.filter((e) => e.attempted).length}</span></button>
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

export function filteredExercises() {
  const kw = state.exerciseFilter.trim().toLowerCase();
  const kpId = Number(state.exerciseKpFilter) || 0;
  const st = state.exerciseStatusFilter || 'all';
  return (state.exercises || []).filter((ex) => {
    if (st === 'todo' && ex.attempted) return false;
    if (st === 'done' && !ex.attempted) return false;
    if (kpId && !(ex.kpIds || []).includes(kpId)) return false;
    if (kw && !`${ex.code} ${ex.title}`.toLowerCase().includes(kw)) return false;
    return true;
  });
}

export function renderExerciseItems() {
  const box = document.getElementById('exercise-list');
  if (!box) return;
  if (!state.exercises.length) { box.innerHTML = '<div class="empty">暂无可练习的题目</div>'; return; }
  const filtered = filteredExercises();
  if (!filtered.length) { box.innerHTML = '<div class="empty">当前筛选条件下没有匹配的题目</div>'; return; }

  const shown = filtered.slice(0, state.exerciseLimit);
  const rest = filtered.length - shown.length;
  box.innerHTML = `
  <div class="issue-list">
    ${shown.map((ex) => `
      <button class="issue-row" data-action="open-exercise" data-id="${ex.id}">
        <span class="issue-code">${esc(ex.code)}</span>
        <span class="issue-title">${esc(ex.title)}</span>
        <span class="badge badge-neutral">${esc(kindLabel(ex.kind))}</span>
        ${ex.attempted ? '<span class="badge badge-ok">已提交</span>' : ex.priorAttempted ? '<span class="badge badge-neutral" title="你在上一版题包中已练过此题号，可在新版重练巩固">旧版已练</span>' : ''}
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

function renderScratchpad(exerciseId) {
  const saved = getDraft(`scratch:${exerciseId}`);
  return `
  <details class="books-drawer scratchpad-drawer" style="margin:14px 0 0" ${saved ? 'open' : ''}>
    <summary><span>演算草稿纸 · LaTeX 实时预览</span><span class="tiny muted">仅本机暂存，不提交判分</span></summary>
    <div class="scratchpad-body">
      <textarea id="scratchpad-body" data-ex-id="${exerciseId}" rows="3" placeholder="在这里列式、画边界条件或试写公式，例如：$\\int_0^1 x^2\\,dx = \\frac{1}{3}$ …">${esc(saved)}</textarea>
      <div class="scratchpad-preview" id="scratchpad-preview">${saved ? richText(saved) : '<span class="tiny muted">输入文字或 $LaTeX$ 公式后，此处实时渲染预览；点击带虚线的公式可直接展开动态演示…</span>'}</div>
    </div>
  </details>`;
}

function renderDailyMixBar() {
  const mix = state.dailyMix;
  if (!mix || !Array.isArray(mix.items) || !mix.items.length) return '';
  const cur = mix.items[mix.index] || mix.items[0];
  const hasNext = mix.index + 1 < mix.items.length;
  return `
    <div class="notice notice-info row" style="justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <div class="row tight">
        <span class="badge badge-info">🚀 智能连练 ${mix.index + 1} / ${mix.items.length}</span>
        <span class="small">${esc(cur?.tag || '精选练习')}</span>
      </div>
      <div class="row tight">
        ${hasNext ? `<button type="button" class="btn btn-xs btn-primary" data-action="next-daily-mix">下一题 (${mix.index + 2}/${mix.items.length}) →</button>` : '<span class="badge badge-ok">最后一题</span>'}
        <button type="button" class="btn btn-xs btn-ghost" data-action="exit-daily-mix">退出连练</button>
      </div>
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
    ${renderDailyMixBar()}
    ${reviewBanner}
    <div class="row" style="justify-content:space-between;margin-bottom:8px">
      <div class="row tight">
        <span class="badge badge-info">${esc(kindLabel(ex.kind))}</span>
        <span class="tiny mono muted">${esc(ex.code)} · v${ex.packVersionNo}</span>
      </div>
      <div class="row tight">
        ${renderLabLauncherBtn(state.course || ex.courseId)}
        <button class="btn btn-sm btn-ghost" data-action="toggle-focus" title="隐藏侧边栏专注作答">${state.focusMode ? '退出专注' : '专注模式'}</button>
      </div>
    </div>
    <h1 style="font-size:22px;margin-bottom:12px">${esc(ex.title)}</h1>
    ${renderLinkedBooksBar()}

    <div class="material-box" style="margin-top:12px">${richText(ex.material)}</div>
    <p style="margin-top:16px;font-size:15px;color:var(--ink)">${richText(ex.question)}</p>
    ${ex.requirement ? `<p class="small muted">${richText(ex.requirement)}</p>` : ''}
    ${renderInlineLabDrawer(state.course || ex.courseId)}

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

    <div class="field" style="margin-bottom:12px">
      <div class="confidence-bar" role="group" aria-label="作答信心校准（可选）">
        <span class="tiny muted">信心自评（可选）：</span>
        ${[
          ['sure', '笃定'],
          ['unsure', '半信半疑'],
          ['guess', '纯蒙'],
        ].map(([val, label]) => `
          <button type="button" class="conf-pill ${state.selectedConfidence === val ? 'active' : ''}" data-action="pick-confidence" data-confidence="${val}">${label}</button>`).join('')}
        <span class="tiny muted" style="margin-left:auto">笃定却答错会优先进入今日复习</span>
      </div>
    </div>

    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div class="row tight">
        <button type="button" class="btn btn-sm btn-ghost" data-action="step-check" title="不透露答案，只核对你的第一步列式、量纲或变量名是否走偏">🧭 核对第一步列式/量纲</button>
        ${needsConsent ? '<button type="button" class="btn btn-sm" data-action="preview-first" title="仅在本次请求中用规则引擎试算核对，不在服务器保存任何记录">本机试做（不留存）</button>' : ''}
        <span class="tiny muted">首次作答不可覆盖 · 订正后显示参考答案</span>
      </div>
      <button class="btn btn-primary" data-action="submit-first">提交首次尝试</button>
    </div>
    ${state.previewResult && state.previewResult.exerciseId === ex.id ? `
    <div class="notice notice-info" style="margin-top:12px">
      <div class="row" style="justify-content:space-between;margin-bottom:6px">
        <strong>本机试算预览（未落库）</strong>
        ${verdictBadge(state.previewResult.assessment?.verdict, ex.kind)}
      </div>
      ${state.previewResult.turn?.observation ? `<div class="small" style="margin-bottom:4px">${richText(state.previewResult.turn.observation)}</div>` : ''}
      ${state.previewResult.turn?.question ? `<div class="small" style="font-weight:600">${richText(state.previewResult.turn.question)}</div>` : ''}
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap">
        <span class="tiny muted">满意试算体验？可一键授权并正式入库进入多轮 AI 陪练。</span>
        <button type="button" class="btn btn-xs btn-primary" data-action="consent-and-submit-first">✓ 同意记录并保存本次作答</button>
      </div>
    </div>` : ''}
    ${state.stepCheckResult && state.stepCheckResult.exerciseId === ex.id ? `
    <div class="step-check-box ${state.stepCheckResult.status === 'aligned' ? 'is-aligned' : 'is-warn'}">
      <strong>${state.stepCheckResult.status === 'aligned' ? '✓ 方向与结构已核对' : '🧭 第一步核对提醒'}</strong>
      <div class="small" style="margin-top:4px">${richText(state.stepCheckResult.feedback)}</div>
    </div>` : ''}
    ${renderScratchpad(ex.id)}
    <div class="row" style="gap:8px;margin-top:12px">
      <input type="text" id="ex-personal-note" class="grow" maxlength="500" value="${esc(state.personalNote || '')}" placeholder="📌 随题考前备忘贴（可选）：看题时先记下易错点或公式提醒…">
      <button type="button" class="btn btn-sm" data-action="save-ex-note" data-id="${ex.id}">保存备忘</button>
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
  ${renderDailyMixBar()}
  <div class="attempt-studio">
    <div class="attempt-col-left">
      <div class="panel">
        <div class="panel-head">
          <div>
            <span class="tiny mono muted">${esc(ex.code)} · ${fmtTime(attempt.createdAt)}</span>
            <h1 style="font-size:21px;margin-top:3px">${esc(ex.title)}</h1>
          </div>
          <div class="row tight">
            ${renderLabLauncherBtn(state.course || ex.courseId)}
            <button type="button" class="btn btn-sm btn-ghost" data-action="copy-attempt-md" title="将本题题面、首答、AI 追问与订正一键复制为 Markdown 笔记">📋 复制本题笔记</button>
            <button class="btn btn-sm btn-ghost" data-action="toggle-focus">${state.focusMode ? '退出专注' : '专注模式'}</button>
            ${attempt.confidence === 'sure' && state.assessment?.verdict === 'deny' ? '<span class="badge badge-danger" title="你提交前标记为笃定，但首答未通过，已优先排入今日复习">高自信盲区</span>' : ''}
            ${verdictBadge(state.assessment?.verdict, ex.kind)}
          </div>
        </div>
        ${renderLinkedBooksBar()}

        ${ex.material ? `
        <details class="books-drawer" style="margin:12px 0 16px" open>
          <summary><span>原题材料与问题</span><span class="tiny muted">收起 / 展开</span></summary>
          <div style="padding:14px 18px;border-top:1px solid var(--border)">
            <div class="material-box">${richText(ex.material)}</div>
            ${ex.question ? `<p class="small" style="margin-top:10px">${richText(ex.question)}</p>` : ''}
          </div>
        </details>` : ''}
        ${renderInlineLabDrawer(state.course || ex.courseId)}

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
        ${renderScratchpad(ex.id)}
      </div>

      <div class="panel">
        ${(() => {
          const passedFirst = state.assessment?.verdict === 'accept';
          return `
        <div class="panel-head">
          <h3>${passedFirst ? '写一句解题小结' : '提交订正'}</h3>
          <div class="row tight">
            ${!isChoice && attempt.body ? '<button type="button" class="btn btn-xs btn-ghost" data-action="fill-first-to-corr" title="将首次作答原文填入下方订正框直接微调">↙ 带入首答原文微调</button>' : ''}
            <span class="tiny muted">${passedFirst ? '提交小结后解锁完整参考解析' : '订正后解锁参考答案'}</span>
          </div>
        </div>
        ${isChoice && state.assessment?.verdict === 'deny' && !(state.corrections || []).length && turns.length <= 1 ? `
        <div class="notice notice-info" style="margin-bottom:12px">
          <strong>建议先复盘再改选</strong>：在右侧「回复 AI 老师」写一句你当时选错的理由，AI 老师会帮你定位题干里的关键转折词，再改选项记忆更牢。
        </div>` : ''}
        ${isChoice ? `
        <div class="stack" id="correction-options" style="margin-bottom:14px">
          ${ex.options.map((o) => `
            <label class="choice-row">
              <input type="radio" name="correction-choice" value="${esc(o.id)}" ${passedFirst && o.id === attempt.body ? 'checked' : ''}>
              <span class="choice-key">${esc(o.id)}</span>
              <span>${richText(o.text)}</span>
            </label>`).join('')}
        </div>` : `
        <div class="field">
          <textarea id="correction-body" aria-label="${passedFirst ? '解题小结或补充写法' : '订正后的内容'}" rows="3" placeholder="${passedFirst ? '你已首答通过！写一句解题关键点或另一种解法，即可解锁完整解析。' : '改完后提交，原稿会保留在上方；订正后展示参考答案。'}">${esc(getDraft(`corr:${attempt.id}`))}</textarea>
        </div>`}
        ${passedFirst ? '' : `
        <div class="row tight" style="margin:10px 0 12px;flex-wrap:wrap">
          <span class="tiny muted">错因归因（可选）：</span>
          ${[
            ['scope_missed', '审题漏限定词'],
            ['concept_confused', '概念公式记混'],
            ['boundary_missed', '临界值漏检'],
            ['calc_typo', '计算或拼写笔误'],
          ].map(([key, label]) => `
            <button type="button" class="chip chip-btn ${state.selectedErrorTag === key ? 'chip-shelf' : ''}" data-action="pick-error-tag" data-tag="${key}">${label}</button>`).join('')}
        </div>`}
        <div class="row" style="justify-content:flex-end">
          <button class="btn btn-primary" data-action="submit-correction">${passedFirst ? '确认并解锁解析' : '提交订正'}</button>
        </div>`;
        })()}

        ${(state.corrections || []).length ? `
        <div class="divider"></div>
        <div class="stack">
          ${state.corrections.map((c, i) => {
            const picked = isChoice ? ex.options.find((o) => String(o.id).toUpperCase() === String(c.body || '').trim().toUpperCase()) : null;
            const tagMap = { scope_missed: '审题漏限定词', concept_confused: '概念公式记混', boundary_missed: '临界值漏检', calc_typo: '计算或拼写笔误' };
            return `
            <div>
              <div class="tiny muted" style="margin-bottom:5px">订正 ${i + 1} · ${fmtTime(c.createdAt)}${c.errorTag && tagMap[c.errorTag] ? ` · <span class="badge badge-neutral">${tagMap[c.errorTag]}</span>` : ''}</div>
              <div class="material-box ${picked ? '' : 'mono'}" style="border-left-color:var(--ok)">${picked ? `<strong>${esc(picked.id)}.</strong> ${richText(picked.text)}` : esc(c.body)}</div>
            </div>`;
          }).join('')}
        </div>` : ''}
      </div>

      ${state.reference ? (() => {
        const nextEx = (state.exercises || []).find((item) => !item.attempted && item.id !== ex.id) || null;
        const mix = state.dailyMix;
        const inMix = Boolean(mix && Array.isArray(mix.items) && mix.items.length);
        const mixHasNext = inMix && mix.index + 1 < mix.items.length;
        const primaryNextBtn = inMix
          ? `<button class="btn btn-sm btn-primary" data-action="next-daily-mix">${mixHasNext ? `继续连练下一题 (${mix.index + 2}/${mix.items.length}) →` : '完成本轮智能连练 🎉'}</button>`
          : (nextEx ? `<button class="btn btn-sm btn-primary" data-action="open-exercise" data-id="${nextEx.id}">继续下一题（${esc(nextEx.code)}）→</button>` : '<button class="btn btn-sm btn-primary" data-action="back-course">返回题单</button>');
        return `
      <div class="panel reference-panel">
        <div class="panel-head"><h3>参考答案</h3><span class="badge badge-ok">订正后解锁</span></div>
        ${state.reference.answerText ? `<p style="font-size:15.5px;margin-bottom:12px"><strong>${state.reference.kind === 'choice' && state.reference.answer ? `${esc(state.reference.answer)}. ` : ''}${richText(state.reference.answerText)}</strong></p>` : ''}
        ${state.reference.explain ? `<div class="material-box" style="border-left-color:var(--ok)">${richText(state.reference.explain)}</div>` : ''}
        <div class="row" style="justify-content:flex-end;margin-top:16px">
          <button class="btn btn-sm" data-action="go-nav" data-nav="today">返回学习台</button>
          ${primaryNextBtn}
        </div>
      </div>`;
      })() : ''}
    </div>

    <div class="attempt-col-right">
      <div class="panel">
        <div class="panel-head">
          <h3>AI 老师陪练</h3>
          <div class="row tight">
            <button class="btn btn-sm" data-action="hint" data-level="1" title="快捷键 H">一级提示</button>
            <button class="btn btn-sm" data-action="hint" data-level="2">二级提示</button>
            <button class="btn btn-sm btn-ghost" data-action="worked-example" title="不泄原题答案，看一道简化同构例题拆解">看同构例题</button>
            <button class="btn btn-sm btn-ghost" data-action="feynman-challenge" title="扮演小老师指出典型误区，检验是否真正学透">🎓 费曼反讲</button>
            <button class="btn btn-sm btn-ghost" data-action="favorite-question" ${latestQuestion ? '' : 'disabled'}>收藏此问</button>
          </div>
        </div>
        <div class="${turns.length ? 'timeline' : ''}">
          ${turns.map((t) => `
            <div class="turn-card ${t.kind === 'hint' ? 'is-hint' : ''}">
              ${t.reasoning ? `<details class="reasoning-box"><summary>💭 查看 AI 老师的推导思考过程</summary><div class="tiny muted" style="margin-top:6px;white-space:pre-wrap">${richText(t.reasoning)}</div></details>` : ''}
              ${t.observation ? `<div class="small" style="color:var(--ink-2);white-space:pre-line">${richText(t.observation)}</div>` : ''}
              ${t.question ? `<div class="turn-q">${richText(t.question)}</div>` : ''}
              <div class="tiny muted" style="margin-top:8px">${fmtTime(t.createdAt)} · ${t.source === 'model' ? 'AI 老师' : t.source === 'fallback' ? '规则兜底' : '规则引擎'}</div>
            </div>`).join('') || '<div class="empty">还没有追问</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>回复 AI 老师</h3>
          <span class="tiny muted">一次只答一个问题 · Ctrl+Enter 发送</span>
        </div>
        ${latestQuestion ? `
        <div class="notice notice-info" style="margin-bottom:12px">正在回答：${richText(latestQuestion)}</div>
        <div class="field">
          <textarea id="reply-text" rows="3" aria-label="回复追问" placeholder="写下你现在的想法或改写思路，可以连续对话；卡住时可点上方「看同构例题」。">${esc(getDraft(`reply:${attempt.id}`))}</textarea>
        </div>
        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
          <button type="button" class="btn btn-sm btn-ghost" data-action="attach-scratchpad" title="将左侧演算草稿附入回复框，请 AI 老师逐行找错">📎 带上演算草稿</button>
          <button class="btn btn-primary" data-action="send-message">发送想法</button>
        </div>` : '<div class="empty">还没有可回答的追问，先提交首次尝试。</div>'}
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>📌 随题考前备忘贴</h3>
          <span class="tiny muted">永久绑定此题 · 随避坑单导出</span>
        </div>
        <div class="row" style="gap:8px">
          <input type="text" id="ex-personal-note" class="grow" maxlength="500" value="${esc(state.personalNote || '')}" placeholder="给考前的自己留一句话，例如：注意单位换算 / 别漏等于号…">
          <button type="button" class="btn btn-sm" data-action="save-ex-note" data-id="${ex.id}">保存备忘</button>
        </div>
      </div>
    </div>
  </div>`;
}

export function renderGuideModal() {
  const g = state.conceptGuide;
  if (!g && !state.conceptGuideLoading) return '';
  if (state.conceptGuideLoading) {
    return '<div class="modal-backdrop" data-action="close-guide"><div class="modal book-modal"><div class="empty">AI 老师正在整理 3 分钟微讲义…</div></div></div>';
  }
  const ex = g.workedExample || {};
  return `
  <div class="modal-backdrop" data-action="close-guide">
    <div class="modal book-modal" role="dialog" aria-modal="true" aria-label="微讲义：${esc(g.title)}">
      <div class="modal-head">
        <div>
          <span class="badge badge-info">AI 老师 3 分钟微讲义 · ${g.source === 'ai' ? 'AI 生成' : '结构化精讲'}</span>
          <h2 class="book-modal-title" style="margin-top:6px">${esc(g.title)}</h2>
          <div class="tiny muted">${esc(g.courseName || '')}</div>
        </div>
        <button class="btn btn-sm btn-ghost" data-action="close-guide" aria-label="关闭">✕</button>
      </div>

      <div class="book-modal-section">
        <div class="section-label">核心概念</div>
        <p class="small">${richText(g.summary)}</p>
        ${renderInlineLabDrawer(g.courseId || '')}
      </div>

      ${(g.keyPoints || []).length ? `
      <div class="book-modal-section">
        <div class="section-label">解题抓手</div>
        <ul class="guide-list">${g.keyPoints.map((p) => `<li class="small">${richText(p)}</li>`).join('')}</ul>
      </div>` : ''}

      ${(g.commonPitfalls || []).length ? `
      <div class="book-modal-section">
        <div class="section-label">常见易错坑点</div>
        <ul class="guide-list">${g.commonPitfalls.map((p) => `<li class="small muted">${richText(p)}</li>`).join('')}</ul>
      </div>` : ''}

      ${ex.prompt ? `
      <div class="book-modal-section">
        <div class="section-label">示范例题拆解</div>
        <div class="material-box">${richText(ex.prompt)}</div>
        ${(ex.steps || []).length ? `<ol class="guide-list" style="margin-top:10px">${ex.steps.map((s) => `<li class="small">${richText(s)}</li>`).join('')}</ol>` : ''}
        ${ex.conclusion ? `<div class="notice notice-ok" style="margin-top:10px">${richText(ex.conclusion)}</div>` : ''}
      </div>` : ''}

      ${(g.books || []).length ? `
      <div class="book-modal-section">
        <div class="section-label">对应教材章节</div>
        <div class="row tight" style="flex-wrap:wrap">
          ${g.books.map((b) => `<button class="chip chip-btn" data-action="open-book" data-id="${b.id}">《${esc(b.title)}》↗</button>`).join('')}
        </div>
      </div>` : ''}

      <div class="book-modal-section" style="display:flex;justify-content:flex-end;gap:8px">
        <button class="btn btn-sm btn-primary" data-action="course-gen-variant" data-course="${esc(g.courseId)}" data-kp="${g.kpId}">✨ 就这个考点让 AI 老师现出 1 道新题</button>
      </div>
    </div>
  </div>`;
}

export function renderExamView() {
  const exam = state.examSession;
  if (!exam) return '<div class="empty">还没有开启限时自测</div>';
  const course = state.courses.find((c) => c.code === exam.course);
  const mins = String(Math.floor((exam.timerLeftSec || 0) / 60)).padStart(2, '0');
  const secs = String((exam.timerLeftSec || 0) % 60).padStart(2, '0');

  if (exam.result) {
    const r = exam.result;
    const mistakeCount = (r.results || []).filter((it) => it.verdict !== 'accept').length;
    return `
    <div class="page-header">
      <div>
        <h1>限时自测成绩单 · ${esc(course?.name || exam.course)}</h1>
        <p>整卷 ${r.total} 题，答对 ${r.correct} 题，答错 ${r.answered - r.correct} 题，未答 ${r.unanswered} 题。整卷得分率 ${r.accuracyPct}%，用时 ${Math.floor(r.elapsedSec / 60)} 分 ${r.elapsedSec % 60} 秒。${r.timedOut ? '已按截止前保存的答案判分。' : ''}</p>
        ${r.reviewQueued ? `<p>已为你新增排入 ${r.reviewQueued} 个知识点复习项。</p>` : ''}
      </div>
      <div class="row tight" style="flex-wrap:wrap">
        ${mistakeCount > 0 ? `<button class="btn btn-sm btn-primary" data-action="practice-exam-mistakes">🎯 一键连练订正错题 (${mistakeCount})</button>` : ''}
        <button class="btn btn-sm" data-action="back-course">返回题单</button>
        <button class="btn btn-sm" data-action="start-exam" data-course="${esc(exam.course)}" data-restart="1">再测一轮</button>
      </div>
    </div>
    <div class="panel">
      <div class="issue-list">
        ${(r.results || []).map((item, idx) => `
          <div class="issue-row" style="cursor:default;align-items:center">
            <span class="issue-code">${idx + 1}. ${esc(item.code)}</span>
            <span class="issue-title">${esc(item.title)}</span>
            ${item.verdict === 'accept'
              ? '<span class="badge badge-ok">答对</span>'
              : item.verdict === 'unanswered' ? '<span class="badge badge-neutral">未答</span>' : '<span class="badge badge-danger">答错</span>'}
            ${item.attemptId && item.firstAttemptThisRound && item.verdict !== 'accept'
              ? `<button class="btn btn-xs btn-primary" data-action="resume-attempt" data-id="${item.attemptId}">去订正解锁解析 →</button>`
              : ''}
          </div>`).join('')}
      </div>
    </div>`;
  }

  const answeredCount = Object.values(exam.drafts || {}).filter((v) => String(v || '').trim()).length;
  const flagged = exam.flagged || {};
  return `
  <div class="exam-sticky-bar">
    <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      <div>
        <strong style="font-size:15.5px;color:var(--ink)">限时摸底自测 · ${esc(course?.name || exam.course)}</strong>
        <div class="tiny muted mono">已答 <span id="exam-answered-count">${answeredCount}</span> / ${exam.items.length} 题 · 作答自动保存</div>
      </div>
      <div class="row tight">
        <button type="button" class="btn btn-xs" data-action="exam-next-pending" title="快速定位下一道未作答或已标记回看的题目（Alt+←/→ 可切题）">跳至未答/标记题 ↓</button>
        <span class="badge badge-warn mono" id="exam-timer" style="font-size:14px;padding:5px 14px">${mins}:${secs}</span>
        <button class="btn btn-sm btn-ghost" data-action="back-course">返回题单</button>
      </div>
    </div>
    <div class="exam-nav" aria-label="题号导航">
      ${exam.items.map((item, idx) => {
        const isAns = Boolean(String(exam.drafts?.[item.id] || '').trim());
        const isFlag = Boolean(flagged[item.id]);
        const cls = isFlag ? 'is-flagged' : (isAns ? 'is-answered' : '');
        return `<button type="button" class="exam-dot ${cls}" data-action="exam-jump" data-idx="${idx}" title="跳至第 ${idx + 1} 题">${idx + 1}</button>`;
      }).join('')}
    </div>
  </div>
  <div class="stack">
    ${exam.items.map((item, idx) => {
      const isChoice = Array.isArray(item.options) && item.options.length > 0;
      const draft = exam.drafts[item.id] || '';
      const disabled = exam.timerLeftSec === 0 ? 'disabled' : '';
      const isFlag = Boolean(flagged[item.id]);
      return `
      <div class="panel exam-q-card" id="exam-q-${idx}" data-exam-ex-id="${item.id}" data-exam-choice="${isChoice ? '1' : '0'}">
        <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
          <div class="tiny mono muted">第 ${idx + 1} / ${exam.items.length} 题 · ${esc(item.code)} · ${esc(kindLabel(item.kind))}</div>
          <button type="button" class="btn btn-xs ${isFlag ? 'btn-primary' : 'btn-ghost'}" data-action="exam-flag" data-id="${item.id}">${isFlag ? '已标记回看' : '标记回看'}</button>
        </div>
        <h3 style="margin:0 0 10px">${esc(item.title)}</h3>
        ${item.material ? `<div class="material-box" style="margin-bottom:10px">${richText(item.material)}</div>` : ''}
        ${item.question ? `<p class="small" style="margin-bottom:12px">${richText(item.question)}</p>` : ''}
        ${isChoice ? `
        <div class="stack">
          ${item.options.map((o) => `
            <label class="choice-row">
              <input type="radio" name="exam-choice-${item.id}" value="${esc(o.id)}" ${draft === o.id ? 'checked' : ''} ${disabled}>
              <span class="choice-key">${esc(o.id)}</span>
              <span>${richText(o.text)}</span>
            </label>`).join('')}
        </div>` : `
        <div class="field" style="margin-bottom:0">
          <input type="text" id="exam-input-${item.id}" class="mono" placeholder="${item.kind === 'numeric' ? '输入最终数值与单位…' : '输入比较条件表达式…'}" aria-label="第 ${idx + 1} 题作答" value="${esc(draft)}" maxlength="4000" autocomplete="off" ${disabled}>
        </div>`}
      </div>`;
    }).join('')}
  </div>
  <div class="row" style="justify-content:flex-end;margin-top:16px">
    <button class="btn btn-primary" data-action="submit-exam">交卷并查看成绩单</button>
  </div>`;
}
