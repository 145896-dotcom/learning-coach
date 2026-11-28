const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const codeEl = document.getElementById('student-code');
const bannerEl = document.getElementById('banner');

const state = {
  learner: null,
  courses: [],
  demo: false,
  course: null,
  exercises: [],
  view: 'home',
  exercise: null,
  attempt: null,
  turns: [],
  assessment: null,
  corrections: [],
  reference: null,
  favorites: [],
  progress: [],
  retest: null,
  summary: null,
  pending: false,
  consentDraft: false,
  modelDraft: false,
  entryError: '',
  entryCode: '',
  exerciseLimit: 20,
  exerciseFilter: '',
  claimNeeded: false,
  progressAll: false,
  claimValue: '',
  courseFilter: '',
};

const PAGE_SIZE = 20;

class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    throw new ApiError(data?.error?.message || `请求失败（${res.status}）`, data?.error?.code, res.status);
  }
  return data;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 题库里的数学题是 LaTeX 源码（$...$ / $$...$$），这里渲染成公式；
// 没有 KaTeX 时退回成等宽文本，至少不会把反斜杠当成乱码。
function renderTex(tex, displayMode) {
  if (window.katex && typeof window.katex.renderToString === 'function') {
    try {
      return window.katex.renderToString(tex, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
        output: 'html',
      });
    } catch {
      /* 落到下面的兜底 */
    }
  }
  return `<code class="tex-fallback">${esc(tex)}</code>`;
}

/**
 * 把一段文本渲染成 HTML：普通文字转义，$...$ / $$...$$ 交给 KaTeX。
 */
function richText(value) {
  const raw = String(value ?? '');
  if (!raw.includes('$')) return esc(raw);
  const parts = raw.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, index) => {
    if (index % 2 === 0) return esc(part);
    const display = part.startsWith('$$');
    const tex = display ? part.slice(2, -2) : part.slice(1, -1);
    return renderTex(tex, display);
  }).join('');
}

let toastTimer = null;
function toast(message, kind = '') {  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 3200);
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function verdictBadge(verdict, kind) {
  if (kind === 'open') return '<span class="badge badge-info">开放题 · 按标准评</span>';
  if (verdict === 'accept') return '<span class="badge badge-ok">可核对项已满足</span>';
  if (verdict === 'deny') return '<span class="badge badge-danger">与材料不一致</span>';
  return '<span class="badge badge-warn">还需要补充</span>';
}

const VERDICT_TEXT = { accept: '接受', deny: '否定', ask: '追问' };

async function boot() {
  try {
    const data = await api('/api/student/bootstrap');
    state.learner = data.learner;
    state.courses = data.courses;
    state.demo = data.demo;
    state.publicDemo = Boolean(data.publicDemo);
    if (state.learner) {
      codeEl.hidden = false;
      codeEl.textContent = `匿名编号 ${state.learner.code}`;
      await Promise.all([loadFavorites(), loadProgress()]);
    }
    renderBanner();
    render();
  } catch (error) {
    app.innerHTML = `<div class="card"><p class="notice notice-danger">${esc(error.message)}</p></div>`;
  }
}

function renderBanner() {
  if (!state.demo) { bannerEl.innerHTML = ''; return; }
  bannerEl.innerHTML = `
    <div class="banner"><div class="wrap">
      <strong>演示模式</strong>
      <span>当前界面里的统计与名单均为开发验证用的演示数据，不代表真实试点结果。${state.publicDemo ? ' 这是公开演示环境：数据随时可能被清空，请不要填写真实个人信息。' : ''}</span>
    </div></div>`;
}

async function loadFavorites() {
  try {
    const data = await api('/api/student/favorites');
    state.favorites = data.favorites;
  } catch { state.favorites = []; }
}

async function loadProgress() {
  try {
    const data = await api('/api/student/progress');
    state.progress = data.courses;
  } catch { state.progress = []; }
}

function render() {
  state.pending = false;
  const activeId = document.activeElement?.id || null;
  const caret = activeId && typeof document.activeElement.selectionStart === 'number'
    ? document.activeElement.selectionStart
    : null;

  if (!state.learner) app.innerHTML = renderEntry();
  else if (state.view === 'exercise') app.innerHTML = renderExercise();
  else if (state.view === 'attempt') app.innerHTML = renderAttempt();
  else app.innerHTML = renderHome();

  // 全量重绘会丢焦点，键盘/读屏用户每次操作都要重新 Tab，这里尽量还原
  if (activeId) {
    const el = document.getElementById(activeId);
    if (el && typeof el.focus === 'function') {
      el.focus();
      if (caret !== null && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(caret, caret); } catch { /* 不支持选区就算了 */ }
      }
    }
  }
}

/* ---------------- 入口 ---------------- */

function renderEntry() {
  const live = (state.courses || []).filter((c) => c.status === 'live' && c.pack);
  const pending = (state.courses || []).filter((c) => !(c.status === 'live' && c.pack));
  const liveNames = live.slice(0, 6).map((c) => esc(c.name));
  return `
  <div class="layout">
    <section>
      <div class="card">
        <h1>带着你写下的那一步进来</h1>
        <p class="muted" style="margin-top:6px">选一门课、一道练习，写下你自己的尝试。陪练只问一个问题，帮你找到该看的那一处。</p>
        <div class="divider"></div>
        <div class="field">
          <span>匿名编号 <span class="hint">（继续上次的进度就填原来的编号；留空则生成新的）</span></span>
          <input type="text" id="entry-code" placeholder="例如 E-T01 或 S-7K3M9Q" autocomplete="off" value="${esc(state.entryCode)}" aria-label="匿名编号">
        </div>
        <div class="field" id="claim-field" ${state.claimNeeded ? '' : 'hidden'}>
          <span>激活码 <span class="hint">（助教分配编号时一并给你的 6 位码，没有它绑不上受试者身份）</span></span>
          <input type="text" id="entry-claim" placeholder="例如 K7QM2P" autocomplete="off" value="${esc(state.claimValue)}" aria-label="激活码">
        </div>
        <div class="row">
          <button class="btn btn-primary" data-action="enter">进入</button>
          <button class="btn" data-action="new-code">生成新编号</button>
        </div>
        ${state.entryError ? `<p class="notice notice-danger" style="margin-top:12px">${esc(state.entryError)}</p>` : ''}
      </div>
      <div class="card">
        <h3>这个页面会保存什么</h3>
        <ul class="list-plain">
          <li>首次作答保存后<strong>不可覆盖</strong>；订正另存一份，界面上对照显示。</li>
          <li>只有你点了同意，作答才会进入试点记录，助教才能看到你的匿名编号。</li>
          <li>默认不把原文发送给模型服务；需要更灵活的追问时再单独打开。</li>
          <li>复测入口在训练结束 <strong>48 个自然小时</strong>后才开放，由服务端核对。</li>
        </ul>
      </div>
    </section>
    <aside>
      <div class="card">
        <h3>当前可练 ${live.length} 门</h3>
        <ul class="list-plain">
          ${liveNames.map((n) => `<li>${n}</li>`).join('')}
          ${live.length > liveNames.length ? `<li class="muted">等 ${live.length} 门课程</li>` : ''}
          ${pending.length ? `<li class="muted">${pending.length} 门还没有发布的题包</li>` : ''}
        </ul>
      </div>
    </aside>
  </div>`;
}

/* ---------------- 首页 ---------------- */

function renderHome() {
  const course = state.course ? state.courses.find((c) => c.code === state.course) : null;
  return `
  <div class="layout">
    <section>
      ${course ? renderExerciseList(course) : renderCourseGrid()}
    </section>
    <aside>
      ${renderRetestPanel()}
      ${renderProgressPanel()}
      ${renderFavoritePanel()}
    </aside>
  </div>`;
}

function renderCourseGrid() {
  const cards = state.courses.map((course) => {
    const live = course.status === 'live' && course.pack;
    return `
      <button class="course-card" data-action="pick-course" data-code="${esc(course.code)}" ${live ? '' : 'disabled'}>
        <div class="row" style="justify-content:space-between">
          <h3>${esc(course.name)}</h3>
          ${live ? '<span class="badge badge-info">可练习</span>' : '<span class="badge badge-neutral">待教师审核</span>'}
        </div>
        <p class="small muted" style="margin:6px 0 0">${esc(course.summary)}</p>
        ${live
          ? `<p class="tiny muted" style="margin:8px 0 0">题包 v${course.pack.versionNo} · ${course.trainingCount} 项训练 · 独立复测 1 项${course.pack.requiresSignoff ? ' · 待签认示例' : ''}</p>`
          : '<p class="tiny muted" style="margin:8px 0 0">题包结构已就位，任课教师审核后可开放</p>'}
      </button>`;
  }).join('');

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h1 class="page-title">选一门课</h1>
          <p class="card-sub">每门课的材料、追问与评分各自独立；收藏的自查问题可以带到另一门课用。</p>
        </div>
      </div>
      <div class="stack">${cards}</div>
    </div>`;
}

function renderExerciseList(course) {
  return `
  <div class="card">
    <div class="card-head">
      <div>
        <h2>${esc(course.name)}</h2>
        <p class="card-sub">题包 v${course.pack.versionNo} · ${esc(course.pack.label)} · 共 ${state.exercises.length} 道训练题</p>
      </div>
      <button class="btn btn-sm" data-action="back-home">换一门课</button>
    </div>
    ${course.pack.requiresSignoff ? '<p class="notice notice-warn" style="margin-bottom:12px">这套题包标注为示例，任课教师签认前只用于演示与开发验证。</p>' : ''}
    ${state.exercises.length > PAGE_SIZE ? `
      <div class="field" style="margin-bottom:14px">
        <input type="text" id="exercise-filter" aria-label="筛选题目" placeholder="按题号或关键词筛选…" value="${esc(state.exerciseFilter)}">
      </div>` : ''}
    <div class="stack" id="exercise-list"><div class="empty">正在加载练习…</div></div>
  </div>`;
}

function renderExerciseItems() {
  const list = document.getElementById('exercise-list');
  if (!list) return;
  if (!state.exercises.length) {
    list.innerHTML = '<div class="empty">这门课还没有可练习的题目</div>';
    return;
  }
  const keyword = state.exerciseFilter.trim().toLowerCase();
  const filtered = keyword
    ? state.exercises.filter((ex) => `${ex.code} ${ex.title}`.toLowerCase().includes(keyword))
    : state.exercises;
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">没有匹配的题目，换个关键词试试</div>';
    return;
  }
  const shown = filtered.slice(0, state.exerciseLimit);
  const rest = filtered.length - shown.length;
  list.innerHTML = shown.map((ex) => `
    <button class="exercise-item" data-action="open-exercise" data-id="${ex.id}">
      <span class="idx">${esc(ex.code)}</span>
      <span class="grow">
        <span style="display:block;font-weight:600">${esc(ex.title)}</span>
        <span class="tiny muted">${ex.kind === 'english' ? '英文写作' : ex.kind === 'program' ? '写比较条件' : ex.kind === 'open' ? '开放作答' : '单项判断'}</span>
      </span>
      ${ex.attempted ? '<span class="badge badge-ok">已提交</span>' : '<span class="badge badge-neutral">未开始</span>'}
    </button>`).join('')
    + (rest > 0 ? `<button class="btn btn-block" data-action="more-exercises">还有 ${rest} 道，加载更多</button>` : '');
}

/* ---------------- 练习页 ---------------- */

function renderExercise() {
  const ex = state.exercise;
  if (!ex) return '<div class="card"><div class="empty">没有选中练习</div></div>';
  const needsConsent = !state.learner.consentShare;
  return `
  <div class="layout">
    <section>
      <div class="card">
        <div class="card-head">
          <div>
            <span class="tiny mono muted">${esc(ex.code)} · 题包 v${ex.packVersionNo}</span>
            <h1 class="page-title" style="margin-top:2px">${esc(ex.title)}</h1>
          </div>
          <button class="btn btn-sm btn-ghost" data-action="back-home">返回</button>
        </div>
        <h4 class="muted" style="margin-bottom:6px">材料</h4>
        <div class="material">${richText(ex.material)}</div>
        <h4 class="muted" style="margin:16px 0 6px">题目</h4>
        <p>${richText(ex.question)}</p>
        <p class="small muted">${richText(ex.requirement)}</p>
        <div class="divider"></div>
        ${Array.isArray(ex.options) && ex.options.length ? `
        <div class="field">
          <span>选一项 <span class="hint">先自己判断，再选；选错会有追问</span></span>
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
          <span>你的尝试 <span class="hint">${ex.kind === 'program' ? '例如 score >= 60；只解析字段、数字、比较符与 and / or / not'
            : ex.kind === 'numeric' ? '只写数值，例如 6；过程写在同一个框里也可以'
            : ex.kind === 'open' ? '先写答案，再写关键步骤或依据'
            : '写下你自己的句子，不用先写对'}</span></span>
          <textarea id="first-body" aria-label="你的首次作答" class="${ex.kind === 'program' ? 'mono' : ''}" rows="4" placeholder="${ex.kind === 'program' ? 'score >= 60'
            : ex.kind === 'numeric' ? '6'
            : ex.kind === 'open' ? '答案：…… 关键步骤：……'
            : 'Everyone needs the library to stay open all night.'}"></textarea>
        </div>`}
        ${needsConsent ? `
        <div class="notice notice-info" style="margin-bottom:12px">
          <label class="row" style="align-items:flex-start;gap:8px">
            <input type="checkbox" id="consent-share" style="margin-top:4px" ${state.consentDraft ? 'checked' : ''}>
            <span>我同意把这次匿名作答与后续订正计入试点记录，助教可以看到我的匿名编号与作答内容。</span>
          </label>
          <label class="row" style="align-items:flex-start;gap:8px;margin-top:8px">
            <input type="checkbox" id="consent-model" style="margin-top:4px" ${state.modelDraft ? 'checked' : ''}>
            <span>可选：允许把原文发送给模型服务以获得更灵活的追问（不勾选时用教师审核过的固定追问）。</span>
          </label>
        </div>` : ''}
        <div class="row">
          <button class="btn btn-primary" data-action="submit-first">提交第一次尝试</button>
          <span class="tiny muted">提交后不可覆盖；改稿请用“订正”。</span>
        </div>
      </div>
    </section>
    <aside>
      <div class="card">
        <h3>这一步会发生什么</h3>
        <ul class="list-plain small">
          <li>系统先核对材料与规则，指出可以核对的<strong>具体位置</strong>。</li>
          <li>只问<strong>一个</strong>问题，等你回答后再继续。</li>
          <li>卡住两轮后，可以生成一段摘要，自己决定要不要交给助教。</li>
        </ul>
      </div>
    </aside>
  </div>`;
}

function renderAttempt() {
  const attempt = state.attempt;
  if (!attempt) return '<div class="card"><div class="empty">没有作答记录</div></div>';
  const ex = state.exercise;
  const turns = state.turns || [];
  const latestQuestion = [...turns].reverse().find((t) => t.question)?.question || '';
  return `
  <div class="layout">
    <section>
      <div class="card">
        <div class="card-head">
          <div>
            <span class="tiny mono muted">${esc(ex.code)} · ${fmtTime(attempt.createdAt)}</span>
            <h1 class="page-title" style="margin-top:2px">${esc(ex.title)}</h1>
          </div>
          <button class="btn btn-sm btn-ghost" data-action="back-home">返回</button>
        </div>
        ${ex.material ? `
        <details class="attempt-question">
          <summary>查看原题</summary>
          <div class="material">${richText(ex.material)}</div>
          ${ex.question ? `<p class="small" style="margin-top:8px">${richText(ex.question)}</p>` : ''}
        </details>` : ''}
        <div class="split">
          <div>
            <h4 class="muted" style="margin-bottom:6px">你的首次作答 <span class="badge badge-neutral">不可覆盖</span></h4>
            ${(() => {
              const opts = state.exercise?.options;
              if (Array.isArray(opts) && opts.length) {
                const picked = opts.find((o) => o.id === attempt.body);
                return picked
                  ? `<div class="material"><strong>${esc(picked.id)}.</strong> ${richText(picked.text)}</div>`
                  : `<div class="material">${esc(attempt.body)}</div>`;
              }
              return `<div class="material mono">${esc(attempt.body)}</div>`;
            })()}
          </div>
          <div>
            <h4 class="muted" style="margin-bottom:6px">系统判定</h4>
            ${verdictBadge(state.assessment?.verdict, ex.kind)}
            <ul class="list-plain small" style="margin-top:8px">
              ${(state.assessment?.findings || []).slice(0, 3).map((f) => `<li>${esc(f)}</li>`).join('')
                || (ex.kind === 'open' ? '<li class="muted">这道题没有唯一答案，按评价标准逐条看；先写下你的判断和依据。</li>' : '<li class="muted">这一版没有发现可核对的差异。</li>')}
            </ul>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>陪练的追问</h3>
          <div class="row tight">
            <button class="btn btn-sm" data-action="hint" data-level="1">要一级提示</button>
            <button class="btn btn-sm" data-action="hint" data-level="2">要二级提示</button>
          </div>
        </div>
        <div id="turns">
          ${turns.map((t) => `
            <div class="turn ${t.kind === 'hint' ? 'turn-hint' : ''}">
              ${t.observation ? `<div class="turn-obs">${richText(t.observation)}</div>` : ''}
              ${t.question ? `<div class="turn-q">${richText(t.question)}</div>` : ''}
              <div class="tiny muted" style="margin-top:6px">${fmtTime(t.createdAt)} · ${t.source === 'model' ? '模型生成' : t.source === 'fallback' ? '模型不可用，已回退固定追问' : '教师审核的规则'}</div>
            </div>`).join('') || '<div class="empty">还没有追问</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>写出你的订正</h3></div>
        <div class="field">
          <textarea id="correction-body" aria-label="订正后的内容" rows="4" placeholder="改完再提交，原稿会保留在上面。"></textarea>
        </div>
        <div class="row">
          <button class="btn btn-primary" data-action="submit-correction">提交订正</button>
          <button class="btn" data-action="favorite-question" ${latestQuestion ? '' : 'disabled'}>收藏这个自查问题</button>
          <button class="btn" data-action="make-summary">生成求助摘要</button>
        </div>
        <div id="corrections" style="margin-top:14px">
          ${(state.corrections || []).map((c, i) => `
            <div class="turn">
              <h4 class="muted">订正 ${i + 1} · ${fmtTime(c.createdAt)}</h4>
              <div class="material mono" style="margin-top:6px">${esc(c.body)}</div>
            </div>`).join('')}
        </div>
      </div>

      ${state.summary ? `
      <div class="card">
        <div class="card-head">
          <h3>求助摘要</h3>
          <button class="btn btn-sm" data-action="copy-summary">复制</button>
        </div>
        <p class="small muted">这段摘要只包含你的原句、已得到的提示和题包版本，不含姓名。要不要交给助教由你决定。</p>
        <pre class="summary" id="summary-text">${esc(state.summary)}</pre>
      </div>` : ''}

      ${state.reference ? `
      <div class="card reference-card">
        <div class="card-head">
          <h3>参考答案</h3>
          <span class="badge badge-info">订正后可见</span>
        </div>
        ${state.reference.answerText ? `
          <p style="margin-bottom:10px">
            <span class="muted small">${state.reference.kind === 'choice' ? '正确选项' : '正确答案'}</span>
            <strong style="margin-left:8px">${state.reference.kind === 'choice' && state.reference.answer ? `${esc(state.reference.answer)}. ` : ''}${richText(state.reference.answerText)}</strong>
          </p>` : ''}
        ${state.reference.explain ? `
          <h4 class="muted" style="margin:10px 0 6px">解析</h4>
          <div class="material">${richText(state.reference.explain)}</div>` : ''}
        <p class="tiny muted" style="margin-top:12px">参考答案只在订正之后出现；下次练习仍然先自己判断。</p>
      </div>` : ''}
    </section>
    <aside>
      <div class="card">
        <h3>原稿与订正</h3>
        <div class="kv" style="margin-top:10px">
          <dt>首次提交</dt><dd>${fmtTime(attempt.createdAt)}</dd>
          <dt>订正次数</dt><dd>${(state.corrections || []).length}</dd>
          <dt>题包版本</dt><dd>v${ex.packVersionNo}</dd>
        </div>
      </div>
    </aside>
  </div>`;
}

/* ---------------- 侧栏 ---------------- */

function renderRetestPanel() {
  const r = state.retest;
  if (!r || !r.available) {
    return `
      <div class="card">
        <h3>48 小时复测</h3>
        <p class="small muted" style="margin-top:6px">${esc(r?.reason || '复测入口由助教在你的匿名编号下开通。')}</p>
      </div>`;
  }
  if (r.existing) {
    return `
      <div class="card">
        <h3>48 小时复测</h3>
        <p class="small" style="margin-top:8px"><span class="badge badge-ok">已提交并锁定</span></p>
        <p class="tiny muted" style="margin-top:6px">提交于 ${fmtTime(r.existing.createdAt)}。首次复测结果锁定，再次提交只作补记。</p>
      </div>`;
  }
  if (!r.open) {
    return `
      <div class="card">
        <h3>48 小时复测</h3>
        <p class="small" style="margin-top:8px">${esc(r.reason)}</p>
        <p class="tiny muted">应测时点：${fmtTime(r.dueAt)}</p>
      </div>`;
  }
  return `
    <div class="card">
      <h3>48 小时复测</h3>
      <p class="small" style="margin-top:8px"><span class="badge badge-info">已开放</span> 这是新题，练习与提示都不开放。</p>
      <div class="material" style="margin-top:10px">${richText(r.exercise?.material || '')}</div>
      <p class="small" style="margin-top:10px">${richText(r.exercise?.question || '')}</p>
      <div class="field" style="margin-top:10px">
        <textarea id="retest-body" aria-label="复测作答" rows="4" placeholder="独立写下你的作答"></textarea>
      </div>
      ${state.course === 'programming' ? `
      <div class="field">
        <span>再说一句：为什么临界值该这样算 <span class="hint">（评分标准里「能正确解释临界值」看的是这一段）</span></span>
        <textarea id="retest-explanation" aria-label="临界值解释" rows="3" placeholder="例如：条件是“不超过 3 件”，3 正好在边界上，所以要包含 3。"></textarea>
      </div>` : ''}
      <button class="btn btn-primary btn-block" data-action="submit-retest">提交复测</button>
    </div>`;
}

function renderProgressPanel() {
  const items = [];
  for (const course of state.progress) {
    for (const item of course.items) {
      items.push({ ...item, courseName: course.name });
    }
  }
  const shown = state.progressAll ? items : items.slice(0, 8);
  const body = items.length
    ? shown.map((item) => `
        <div class="progress-item">
          <span class="dot ${item.first ? 'ok' : 'warn'}"></span>
          <span class="grow">
            <span style="display:block">${esc(item.title)}</span>
            <span class="tiny muted">${esc(item.courseName)} · 订正 ${item.corrections} 次 · 提示 ${item.hints} 次${item.retest ? ' · 已复测' : ''}</span>
          </span>
          <button class="btn btn-sm btn-ghost" data-action="resume-attempt" data-id="${item.first?.id || ''}" ${item.first ? '' : 'disabled'}>查看</button>
        </div>`).join('')
    : '<div class="empty">还没有练习记录</div>';
  return `
    <div class="card">
      <div class="card-head"><h3>我的进度</h3></div>
      ${body}
      ${!state.progressAll && items.length > 8 ? `<button class="btn btn-sm btn-block" style="margin-top:10px" data-action="progress-all">还有 ${items.length - 8} 条，查看全部</button>` : ''}
    </div>`;
}

function renderFavoritePanel() {
  const body = state.favorites.length
    ? state.favorites.map((f) => `
        <li>
          <div class="row" style="justify-content:space-between;align-items:flex-start">
            <span class="grow">${esc(f.text)}</span>
            <button class="btn btn-sm btn-ghost" data-action="del-favorite" data-id="${f.id}" aria-label="删除收藏">×</button>
          </div>
          <span class="tiny muted">来自 ${esc(f.courseId)}</span>
        </li>`).join('')
    : '<li class="muted small">收藏一条可以在别的课程里继续用的自查问题。</li>';
  return `
    <div class="card">
      <h3>收藏的自查问题</h3>
      <ul class="list-plain" style="margin-top:8px">${body}</ul>
      <div class="row" style="margin-top:10px">
        <input type="text" id="favorite-text" aria-label="收藏的自查问题" placeholder="例如：原文的哪个词支持这个判断？">
        <button class="btn btn-sm" data-action="add-favorite">收藏</button>
      </div>
      <div class="divider"></div>
      <button class="btn btn-sm btn-ghost" data-action="clear-local">清除本机草稿</button>
      <p class="tiny muted" style="margin-top:6px">只清掉这台设备记住的匿名编号和未提交的草稿；已经提交的匿名记录还在，用原编号可以继续。</p>
    </div>`;
}

/* ---------------- 交互 ---------------- */

async function withBusy(button, fn) {
  if (state.pending) return;
  state.pending = true;
  if (button) { button.disabled = true; }
  try {
    await fn();
  } catch (error) {
    toast(error.message || '操作失败', 'error');
  } finally {
    state.pending = false;
    if (button && button.isConnected) button.disabled = false;
  }
}

async function enter(code, claim = '') {
  const data = await api('/api/student/session', { method: 'POST', body: claim ? { code, claim } : (code ? { code } : {}) });
  state.learner = data.learner;
  state.entryError = '';
  state.claimNeeded = false;
  codeEl.hidden = false;
  codeEl.textContent = `匿名编号 ${data.learner.code}`;
  const bootData = await api('/api/student/bootstrap');
  state.courses = bootData.courses;
  await Promise.all([loadFavorites(), loadProgress()]);
  render();
}

async function openExercise(id) {
  const data = await api(`/api/student/exercise/${id}`);
  state.exercise = data.exercise;
  const existing = state.exercises.find((e) => e.id === Number(id));
  if (existing?.attemptId) {
    await openAttempt(existing.attemptId);
    return;
  }
  state.view = 'exercise';
  state.attempt = null;
  state.turns = [];
  state.assessment = null;
  state.corrections = [];
  state.reference = null;
  state.summary = null;
  render();
}

async function openAttempt(id) {
  const data = await api(`/api/student/attempts/${id}`);
  state.attempt = data.attempt;
  if (data.attempt.courseId) state.course = data.attempt.courseId;
  state.exercise = {
    ...(state.exercise || {}),
    ...data.exercise,
    options: data.exercise.options || null,
  };
  state.turns = data.turns;
  state.assessment = data.assessment;
  state.corrections = data.corrections;
  state.reference = data.reference || null;
  state.summary = null;
  state.view = 'attempt';
  render();
}

app.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'enter') {
    const value = document.getElementById('entry-code')?.value.trim() || '';
    const claim = document.getElementById('entry-claim')?.value.trim() || '';
    state.entryCode = value;
    state.claimValue = claim;
    if (state.pending) return;
    state.pending = true;
    el.disabled = true;
    try {
      await enter(value, claim);
    } catch (error) {
      if (error?.code === 'claim_required' || error?.code === 'claim_not_issued') {
        state.claimNeeded = true;
        state.entryError = error.message;
        render();
        document.getElementById('entry-claim')?.focus();
      } else {
        toast(error.message || '进不去', 'error');
      }
    } finally {
      state.pending = false;
      if (el.isConnected) el.disabled = false;
    }
    return;
  }
  if (action === 'new-code') {
    state.entryCode = '';
    await withBusy(el, () => enter(''));
    return;
  }
  if (action === 'pick-course') {
    const code = el.dataset.code;
    state.course = code;
    try {
      const [data, retest] = await Promise.all([
        api(`/api/student/exercises?course=${encodeURIComponent(code)}`),
        api(`/api/student/retest?course=${encodeURIComponent(code)}`).catch(() => null),
      ]);
      state.exercises = data.exercises;
      state.retest = retest;
      state.exerciseLimit = PAGE_SIZE;
      state.exerciseFilter = '';
      state.view = 'home';
      render();
      renderExerciseItems();
    } catch (error) {
      toast(error.message, 'error');
    }
    return;
  }
  if (action === 'back-home') {
    state.view = 'home';
    state.course = null;
    state.exercises = [];
    state.exercise = null;
    state.attempt = null;
    state.retest = null;
    render();
    return;
  }
  if (action === 'open-exercise') {
    await withBusy(el, () => openExercise(el.dataset.id));
    return;
  }
  if (action === 'progress-all') {
    state.progressAll = true;
    render();
    return;
  }
  if (action === 'more-exercises') {
    state.exerciseLimit += PAGE_SIZE;
    renderExerciseItems();
    return;
  }
  if (action === 'resume-attempt') {
    if (el.dataset.id) await withBusy(el, () => openAttempt(el.dataset.id));
    return;
  }
  if (action === 'submit-first') {
    const isChoice = Array.isArray(state.exercise?.options) && state.exercise.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="choice"]:checked')?.value || '')
      : (document.getElementById('first-body')?.value || '');
    if (!body.trim()) { toast(isChoice ? '先选一项' : '先写下你的尝试', 'error'); return; }
    if (!state.learner.consentShare) {
      const share = document.getElementById('consent-share')?.checked;
      const model = document.getElementById('consent-model')?.checked;
      state.consentDraft = Boolean(share);
      state.modelDraft = Boolean(model);
      if (!share) { toast('请先勾选同意，或改用本机自查', 'error'); return; }
      await api('/api/student/consent', { method: 'POST', body: { share: true, model: Boolean(model) } });
      state.learner.consentShare = true;
      state.learner.consentModel = Boolean(model);
    }
    await withBusy(el, async () => {
      const data = await api('/api/student/attempts', {
        method: 'POST',
        body: { exerciseId: state.exercise.id, body, mode: state.learner.consentModel ? 'model' : 'rule' },
      });
      if (data.alreadySubmitted) toast('这次作答已经保存过，展示的是首次记录');
      state.attempt = { ...data.attempt, body: data.attempt.body ?? body };
      state.assessment = data.assessment;
      state.turns = data.turns || (data.turn ? [data.turn] : []);
      state.corrections = [];
      state.reference = null;
      state.summary = null;
      state.view = 'attempt';
      await loadProgress();
      render();
    });
    return;
  }
  if (action === 'hint') {
    const level = Number(el.dataset.level);
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/hint`, { method: 'POST', body: { level } });
      state.turns = [...state.turns, data.turn];
      render();
    });
    return;
  }
  if (action === 'submit-correction') {
    const body = document.getElementById('correction-body')?.value || '';
    if (!body.trim()) { toast('先写下订正后的内容', 'error'); return; }
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/correction`, { method: 'POST', body: { body } });
      state.corrections = [...state.corrections, data.correction];
      state.reference = data.reference || state.reference;
      toast(data.assessment.verdict === 'accept' ? '这一版已经满足可核对的条件' : '订正已保存，可以继续改');
      await loadProgress();
      render();
    });
    return;
  }
  if (action === 'make-summary') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/summary`, { method: 'POST', body: {} });
      state.summary = data.text;
      const data2 = await api(`/api/student/attempts/${state.attempt.id}`);
      state.turns = data2.turns;
      render();
    });
    return;
  }
  if (action === 'copy-summary') {
    try {
      await navigator.clipboard.writeText(state.summary || '');
      toast('已复制');
    } catch { toast('复制失败，请手动选中复制', 'error'); }
    return;
  }
  if (action === 'favorite-question') {
    const latest = [...state.turns].reverse().find((t) => t.question)?.question;
    if (!latest) return;
    await withBusy(el, async () => {
      await api('/api/student/favorites', { method: 'POST', body: { text: latest, courseId: state.attempt.courseId || state.course || 'english' } });
      await loadFavorites();
      toast('已收藏，可以在别的课程里用');
      render();
    });
    return;
  }
  if (action === 'add-favorite') {
    const text = document.getElementById('favorite-text')?.value.trim();
    if (!text) { toast('先写一条自查问题', 'error'); return; }
    const courseId = state.course || 'english';
    await withBusy(el, async () => {
      await api('/api/student/favorites', { method: 'POST', body: { text, courseId } });
      await loadFavorites();
      render();
    });
    return;
  }
  if (action === 'del-favorite') {
    await withBusy(el, async () => {
      await api(`/api/student/favorites/${el.dataset.id}`, { method: 'DELETE' });
      await loadFavorites();
      render();
    });
    return;
  }
  if (action === 'clear-local') {
    if (!window.confirm('清除这台设备上的匿名编号和草稿？已提交的记录不会被删除。')) return;
    await withBusy(el, async () => {
      await api('/api/student/session/clear', { method: 'POST', body: {} });
      try { localStorage.clear(); } catch { /* 忽略 */ }
      state.learner = null;
      state.course = null;
      state.exercises = [];
      state.favorites = [];
      state.progress = [];
      state.retest = null;
      codeEl.hidden = true;
      render();
      toast('本机记录已清除');
    });
    return;
  }
  if (action === 'submit-retest') {
    const body = document.getElementById('retest-body')?.value || '';
    const explanation = document.getElementById('retest-explanation')?.value || '';
    if (!body.trim()) { toast('先写下你的复测作答', 'error'); return; }
    if (!state.course) { toast('请先选择课程', 'error'); return; }
    await withBusy(el, async () => {
      const data = await api('/api/student/retest', { method: 'POST', body: { course: state.course, body, explanation } });
      toast(data.message);
      const r = await api(`/api/student/retest?course=${encodeURIComponent(state.course)}`);
      state.retest = r;
      await loadProgress();
      render();
    });
  }
});

app.addEventListener('input', (event) => {
  if (event.target.id === 'exercise-filter') {
    state.exerciseFilter = event.target.value;
    state.exerciseLimit = PAGE_SIZE;
    renderExerciseItems();
  }
});

boot();
