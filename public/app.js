const root = document.getElementById('root');
const toastEl = document.getElementById('toast');

const PAGE_SIZE = 24;

const state = {
  learner: null,
  courses: [],
  demo: false,
  publicDemo: false,
  // 顶层导航：courses | progress | retest | favorites
  nav: 'courses',
  // courses 下的子视图：grid | list | exercise | attempt
  subview: 'grid',
  course: null,
  exercises: [],
  books: [],
  // 教材库
  library: [],
  libraryFacets: { categories: [], kinds: [], courses: [] },
  libraryLoaded: false,
  libraryQuery: '',
  libraryCategory: '',
  libraryCourse: '',
  libraryKind: '',
  libraryTab: 'search',
  shelf: null,
  bookDetail: null,
  bookDetailLoading: false,
  exercise: null,
  exerciseStartedAt: null,
  attempt: null,
  turns: [],
  assessment: null,
  corrections: [],
  reference: null,
  favorites: [],
  progress: [],
  masteryOverview: null,
  masteryDetail: null,
  masteryCourse: '',
  privacy: null,
  consentTextVersion: '',
  reviewQueue: null,
  notifications: null,
  reviewItemId: null,
  reviewExerciseTitle: null,
  retest: null,
  retestCourse: '',
  summary: null,
  pending: false,
  consentDraft: false,
  modelDraft: false,
  entryError: '',
  entryCode: '',
  claimNeeded: false,
  claimValue: '',
  courseFilter: '',
  courseCategory: 'all',
  exerciseFilter: '',
  exerciseLimit: PAGE_SIZE,
  railOpen: false,
};

const COURSE_CATS = [
  { key: 'all', label: '全部' },
  { key: 'stem', label: '数理基础' },
  { key: 'cs', label: '计算机 408' },
  { key: 'lang', label: '语言写作' },
  { key: 'hum', label: '人文通识' },
];

const CAT_BY_CODE = {
  physics: { key: 'stem', label: '数理基础' },
  'engineering-physics': { key: 'stem', label: '数理基础' },
  calculus: { key: 'stem', label: '数理基础' },
  'linear-algebra': { key: 'stem', label: '数理基础' },
  probability: { key: 'stem', label: '数理基础' },
  chemistry: { key: 'stem', label: '数理基础' },
  programming: { key: 'cs', label: '计算机 408' },
  'data-structures': { key: 'cs', label: '计算机 408' },
  'computer-organization': { key: 'cs', label: '计算机 408' },
  'operating-systems': { key: 'cs', label: '计算机 408' },
  'computer-networks': { key: 'cs', label: '计算机 408' },
  english: { key: 'lang', label: '语言写作' },
  japanese: { key: 'lang', label: '语言写作' },
  'academic-writing': { key: 'lang', label: '语言写作' },
  reading: { key: 'hum', label: '人文通识' },
  military: { key: 'hum', label: '人文通识' },
  history: { key: 'hum', label: '人文通识' },
};

const ICONS = {
  library: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 5.5A1.5 1.5 0 015.5 4H9v16H5.5A1.5 1.5 0 014 18.5v-13z"/><path d="M9 4h4.5A1.5 1.5 0 0115 5.5v13A1.5 1.5 0 0113.5 20H9"/><path d="M17 5l3 15" stroke-linecap="round"/></svg>',
  courses: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  progress: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 5-6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  retest: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2" stroke-linecap="round"/></svg>',
  favorites: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9z" stroke-linejoin="round"/></svg>',
  mastery: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 19V5M4 19h16"/><path d="M8 16v-3M12 16V9M16 16v-5" stroke-linecap="round"/></svg>',
  privacy: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 3l7 3v5c0 4.5-3 7.8-7 10-4-2.2-7-5.5-7-10V6z" stroke-linejoin="round"/><path d="M9.5 12l1.8 1.8 3.4-3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  review: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 12a8 8 0 1 0 2.34-5.66" stroke-linecap="round"/><path d="M4 4v4h4" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4l3 2" stroke-linecap="round"/></svg>',
  bell: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6z" stroke-linejoin="round"/><path d="M10 19a2 2 0 0 0 4 0" stroke-linecap="round"/></svg>',
  menu: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
};

function categoryOf(code) {
  return CAT_BY_CODE[code] || { key: 'hum', label: '公共课' };
}

function kindLabel(kind) {
  return { english: '英文写作', program: '比较条件', numeric: '数值计算', open: '开放作答', choice: '单项判断' }[kind] || '练习';
}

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
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const error = new ApiError(data?.error?.message || `请求失败（${res.status}）`, data?.error?.code, res.status);
    // 本机编号 cookie 失效（未签名、被篡改或签名密钥已轮换）：回到入口页让用户重新输入编号
    if (error.code === 'learner_cookie_invalid') {
      state.learner = null;
      state.entryError = error.message;
      render();
    }
    throw error;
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

function renderTex(tex, displayMode) {
  if (window.katex && typeof window.katex.renderToString === 'function') {
    try {
      return window.katex.renderToString(tex, { displayMode, throwOnError: false, strict: false, trust: false, output: 'html' });
    } catch { /* fallback */ }
  }
  return `<code class="tex-fallback">${esc(tex)}</code>`;
}

function richText(value) {
  const raw = String(value ?? '');
  if (!raw.includes('$')) return esc(raw);
  const parts = raw.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, index) => {
    if (index % 2 === 0) return esc(part);
    const display = part.startsWith('$$');
    return renderTex(display ? part.slice(2, -2) : part.slice(1, -1), display);
  }).join('');
}

let toastTimer = null;
function toast(message, kind = '') {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 3000);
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

async function boot() {
  try {
    const data = await api('/api/student/bootstrap');
    state.learner = data.learner;
    state.courses = data.courses;
    state.demo = data.demo;
    state.publicDemo = Boolean(data.publicDemo);
    state.consentTextVersion = data.consentTextVersion || '';
    if (state.learner) {
      state.retestCourse = state.learner.participant?.courseId || state.courses[0]?.code || 'english';
      await Promise.all([loadFavorites(), loadProgress(), loadMasteryOverview(), loadReviewQueue(), loadNotifications()]);
    }
    render();
  } catch (error) {
    if (error?.code === 'learner_cookie_invalid') {
      // 失效 cookie 已被服务端清掉，再取一次课程目录，展示入口页与重新输入提示
      state.learner = null;
      state.entryError = error.message;
      try {
        const data = await api('/api/student/bootstrap');
        state.courses = data.courses;
        state.demo = data.demo;
        state.publicDemo = Boolean(data.publicDemo);
      } catch { state.courses = []; }
      render();
      return;
    }
    root.innerHTML = `<div class="auth-stage"><div class="auth-panel"><p class="notice notice-danger">${esc(error.message)}</p></div></div>`;
  }
}

async function loadFavorites() {
  try { state.favorites = (await api('/api/student/favorites')).favorites; } catch { state.favorites = []; }
}

async function loadProgress() {
  try { state.progress = (await api('/api/student/progress')).courses; } catch { state.progress = []; }
}

async function loadPrivacy() {
  try { state.privacy = await api('/api/student/consent-state'); }
  catch { state.privacy = null; }
}

async function loadReviewQueue() {
  try { state.reviewQueue = await api('/api/student/review'); }
  catch { state.reviewQueue = null; }
}

async function loadNotifications() {
  try { state.notifications = await api('/api/student/notifications'); }
  catch { state.notifications = null; }
}

async function loadMasteryOverview() {
  try {
    const data = await api('/api/student/mastery');
    state.masteryOverview = data.courses || [];
    if (!state.masteryCourse) {
      const withEvidence = state.masteryOverview.find((c) => c.evidenceCount > 0) || state.masteryOverview.find((c) => c.configured);
      state.masteryCourse = withEvidence?.code || state.courses[0]?.code || '';
    }
  } catch {
    state.masteryOverview = [];
  }
}

async function loadMasteryDetail(courseCode) {
  const target = courseCode || state.masteryCourse;
  if (!target) return;
  state.masteryCourse = target;
  try { state.masteryDetail = await api(`/api/student/mastery?course=${encodeURIComponent(target)}`); }
  catch { state.masteryDetail = null; }
}

function totalMasteredCount() {
  return (state.masteryOverview || []).reduce((sum, course) => sum + (course.masteredCount || 0), 0);
}

async function loadLibrary() {
  try {
    const data = await api('/api/books');
    state.library = data.books || [];
    state.libraryFacets = data.facets || { categories: [], kinds: [], courses: [] };
    state.libraryLoaded = true;
  } catch {
    state.library = [];
    state.libraryLoaded = true;
  }
}

/** 教材库的检索与筛选（书目只有几十本，纯前端过滤即可，输入即时出结果） */
function filteredLibrary() {
  const q = state.libraryQuery.trim().toLowerCase();
  const needle = q.replace(/\s+/g, '');
  return state.library.filter((book) => {
    if (state.libraryCategory && book.category !== state.libraryCategory) return false;
    if (state.libraryKind && book.kind !== state.libraryKind) return false;
    if (state.libraryCourse && !book.courses.includes(state.libraryCourse)) return false;
    if (!needle) return true;
    const haystack = [
      book.title, book.subtitle, book.authors, book.edition, book.publisher,
      book.year, book.isbn, book.chapters, book.summary, book.category, book.kind,
      ...(book.courseNames || []),
    ].join('').toLowerCase().replace(/\s+/g, '');
    return haystack.includes(needle);
  });
}

async function loadRetest(courseCode) {  const target = courseCode || state.retestCourse || state.learner?.participant?.courseId || 'english';
  state.retestCourse = target;
  try { state.retest = await api(`/api/student/retest?course=${encodeURIComponent(target)}`); } catch { state.retest = null; }
}

function totalProgressCount() {
  return state.progress.reduce((sum, c) => sum + (c.items?.length || 0), 0);
}

function render() {
  state.pending = false;
  const activeId = document.activeElement?.id || null;
  const caret = activeId && typeof document.activeElement.selectionStart === 'number'
    ? document.activeElement.selectionStart
    : null;

  if (!state.learner) {
    root.innerHTML = renderEntry();
  } else {
    root.innerHTML = renderShell();
    if (state.nav === 'courses' && state.subview === 'list') renderExerciseItems();
      if (state.bookDetail) root.insertAdjacentHTML('beforeend', renderBookModal());
  }

  if (activeId) {
    const el = document.getElementById(activeId);
    if (el && typeof el.focus === 'function') {
      el.focus();
      if (caret !== null && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(caret, caret); } catch { /* ignore */ }
      }
    }
  }
}

/* ---------------- Fullscreen Obsidian Entry ---------------- */

function renderEntry() {
  const totalExercises = state.courses.reduce((sum, c) => sum + (c.trainingCount || 0), 0);
  return `
  <div class="auth-stage">
    <div class="auth-topbar">
      <div class="row tight">
        <span class="brand-gem" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17L12 5l7 12"/><path d="M8.5 14h7"/></svg>
        </span>
        <strong style="font-size:14.5px">学习陪练</strong>
      </div>
      <div class="row tight">
        ${state.demo ? '<span class="badge badge-warn">演示模式</span>' : ''}
        <a class="btn btn-sm btn-ghost" href="/staff.html">教学控制台 →</a>
      </div>
    </div>

    <div class="auth-hero">
      <div class="auth-eyebrow">${state.courses.length} 门公共课 · ${totalExercises.toLocaleString()} 道练习</div>
      <h1>带着你写下的<br>第一步进来</h1>
      <p>提交你的尝试，只看一处可核对的细节，只回答一个问题。订正之后对照解析，48 小时后独立复测。</p>
    </div>

    <div class="auth-panel">
      <div class="field">
        <span>匿名编号 <span class="hint">留空则立即为你生成新编号</span></span>
        <input type="text" id="entry-code" placeholder="输入已有编号（如 E-T01）或直接点击开始" autocomplete="off" value="${esc(state.entryCode)}" aria-label="匿名编号">
      </div>
      <div class="field" id="claim-field" ${state.claimNeeded ? '' : 'hidden'}>
        <span>激活码 <span class="hint">助教发放的 6 位认领码</span></span>
        <input type="text" id="entry-claim" placeholder="例如 K7QM2P" autocomplete="off" value="${esc(state.claimValue)}" aria-label="激活码">
      </div>
      <div class="row" style="margin-top:16px">
        <button class="btn btn-primary grow" data-action="enter">${state.entryCode ? '进入工作台' : '生成编号并开始 →'}</button>
        ${state.entryCode ? '<button class="btn" data-action="new-code">新编号</button>' : ''}
      </div>
      ${state.entryError ? `<p class="notice notice-danger" style="margin-top:12px">${esc(state.entryError)}</p>` : ''}
    </div>

    <div class="auth-pillars">
      <div class="pillar"><strong>一次只问一个问题</strong><span>直接引用你原句或条件里的具体位置，不堆砌提示。</span></div>
      <div class="pillar"><strong>订正后才给参考答案</strong><span>首稿永久保留不可覆盖，改完再核对标准解析。</span></div>
      <div class="pillar"><strong>48 小时独立复测</strong><span>服务端核对时间门槛，无提示新题验证真正掌握。</span></div>
    </div>
  </div>`;
}

/* ---------------- Workspace Shell ---------------- */

function renderShell() {
  const isFocus = state.nav === 'courses' && (state.subview === 'exercise' || state.subview === 'attempt');
  return `
  <div class="workspace ${state.railOpen ? 'rail-open' : ''}">
    <div class="rail-backdrop" data-action="close-rail"></div>
    <aside class="rail">
      <div class="rail-brand">
        <span class="brand-gem" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17L12 5l7 12"/><path d="M8.5 14h7"/></svg>
        </span>
        <div>
          <strong>学习陪练</strong>
          <span>Obsidian Studio</span>
        </div>
      </div>

      <div class="rail-section">工作区</div>
      <nav class="rail-nav" aria-label="主导航">
        <button class="nav-item ${state.nav === 'courses' ? 'active' : ''}" data-action="go-nav" data-nav="courses">
          ${ICONS.courses}<span>探索课程</span><span class="nav-count">${state.courses.length}</span>
        </button>
        <button class="nav-item ${state.nav === 'progress' ? 'active' : ''}" data-action="go-nav" data-nav="progress">
          ${ICONS.progress}<span>我的进度</span><span class="nav-count">${totalProgressCount()}</span>
        </button>
        <button class="nav-item ${state.nav === 'mastery' ? 'active' : ''}" data-action="go-nav" data-nav="mastery">
          ${ICONS.mastery}<span>掌握度</span><span class="nav-count">${totalMasteredCount() || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'review' ? 'active' : ''}" data-action="go-nav" data-nav="review">
          ${ICONS.review}<span>复习</span><span class="nav-count">${state.reviewQueue?.counts?.due || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'notifications' ? 'active' : ''}" data-action="go-nav" data-nav="notifications">
          ${ICONS.bell}<span>提醒</span><span class="nav-count">${state.notifications?.unread || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'retest' ? 'active' : ''}" data-action="go-nav" data-nav="retest">
          ${ICONS.retest}<span>48h 复测</span>
        </button>
        <button class="nav-item ${state.nav === 'favorites' ? 'active' : ''}" data-action="go-nav" data-nav="favorites">
          ${ICONS.favorites}<span>自查收藏</span><span class="nav-count">${state.favorites.length}</span>
        </button>
        <button class="nav-item ${state.nav === 'library' ? 'active' : ''}" data-action="go-nav" data-nav="library">
          ${ICONS.library}<span>教材库</span><span class="nav-count">${state.library.length || ''}</span>
        </button>
        <button class="nav-item ${state.nav === 'privacy' ? 'active' : ''}" data-action="go-nav" data-nav="privacy">
          ${ICONS.privacy}<span>隐私与同意</span>
        </button>
      </nav>

      <div class="rail-spacer"></div>

      ${state.demo ? `
      <div class="rail-demo">
        <strong>演示环境</strong>
        统计与示例题包仅供体验${state.publicDemo ? '，数据随时可能清空' : ''}。
      </div>` : ''}

      <div class="rail-footer">
        <div class="identity-box">
          <span class="identity-dot"></span>
          <div class="grow" style="min-width:0">
            <div class="id-main">${esc(state.learner.code)}</div>
            <div class="id-sub">匿名学习编号</div>
          </div>
          <button class="btn btn-sm btn-ghost" data-action="clear-local" title="清除本机编号与草稿">切换</button>
        </div>
        <a class="nav-item" href="/staff.html" style="font-size:12.5px">
          <span>进入教学控制台</span><span style="margin-left:auto">→</span>
        </a>
      </div>
    </aside>

    <div class="stage">
      ${renderCmdBar()}
      <main class="canvas ${isFocus ? 'canvas-focus' : ''}">
        ${renderMainView()}
      </main>
    </div>
  </div>`;
}

/* ---------------- 教材库 ---------------- */

/* ---------------- 电子图书馆 ---------------- */

const SHELF_LABELS = { want: '想读', reading: '在读', done: '读完' };
const SHELF_ORDER = ['reading', 'want', 'done'];

function renderLibraryView() {
  const facets = state.libraryFacets || { categories: [], kinds: [], courses: [] };
  const tab = state.libraryTab || 'search';
  const shelfCount = (state.shelf?.items || []).length;

  return `
  <section class="view library-view">
    <header class="view-head">
      <div>
        <h1 class="view-title">电子图书馆</h1>
        <p class="view-sub">
          ${state.courses.length} 门课程的 ${state.library.length} 本教材与参考书。可检索书目、加入书架、记录阅读笔记、办理借阅。
        </p>
      </div>
      <div class="lib-tabs" role="tablist">
        <button class="lib-tab ${tab === 'search' ? 'active' : ''}" data-action="lib-tab" data-tab="search" role="tab" aria-selected="${tab === 'search'}">馆藏检索</button>
        <button class="lib-tab ${tab === 'shelf' ? 'active' : ''}" data-action="lib-tab" data-tab="shelf" role="tab" aria-selected="${tab === 'shelf'}">我的书架${shelfCount ? ` · ${shelfCount}` : ''}</button>
      </div>
    </header>

    ${renderLibraryAlerts()}

    ${tab === 'search' ? `
    <div class="lib-bar">
      <label class="lib-search">
        <svg class="lib-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.2-3.2"/></svg>
        <input id="lib-q" type="search" placeholder="搜索书名、作者、ISBN、出版社、章节…" value="${esc(state.libraryQuery)}" aria-label="检索教材" autocomplete="off">
      </label>
      <div class="lib-selects">
        <select id="lib-course" aria-label="按课程筛选">
          <option value="">全部课程</option>
          ${(facets.courses || []).map((c) => `<option value="${esc(c.code)}" ${state.libraryCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
        <select id="lib-category" aria-label="按分类筛选">
          <option value="">全部分类</option>
          ${(facets.categories || []).map((c) => `<option value="${esc(c)}" ${state.libraryCategory === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select id="lib-kind" aria-label="按类型筛选">
          <option value="">全部类型</option>
          ${(facets.kinds || []).map((k) => `<option value="${esc(k)}" ${state.libraryKind === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div id="library-results">${renderLibraryResults()}</div>
    ` : `<div id="library-shelf">${renderShelfBoard()}</div>`}
  </section>`;
}

function renderLibraryAlerts() {
  const loans = state.shelf?.loans || [];
  const overdue = loans.filter((l) => l.overdue);
  if (!overdue.length) return '';
  return `
  <div class="lib-alert">
    <strong>有 ${overdue.length} 本借阅已逾期</strong>
    <span>${overdue.map((l) => esc(l.title)).join('、')}。演示环境不产生实际后果，但真实图书馆会冻结借阅权限。</span>
  </div>`;
}

function shelfEntryFor(bookId) {
  return (state.shelf?.items || []).find((item) => item.book.id === bookId) || null;
}

function renderLibraryResults() {
  if (!state.libraryLoaded) return '<div class="empty">正在加载书目…</div>';
  const items = filteredLibrary();
  if (!items.length) {
    return '<div class="empty">没有匹配的书目。试试「数据结构」「同济」「概率」，或清空筛选。</div>';
  }
  const active = [state.libraryCourse, state.libraryCategory, state.libraryKind].filter(Boolean).length;
  return `
  <div class="lib-count">
    共 <strong>${items.length}</strong> 本${state.libraryQuery.trim() ? `，匹配「${esc(state.libraryQuery.trim())}」` : ''}${active ? `，已套用 ${active} 个筛选` : ''}
  </div>
  <div class="book-grid">${items.map(renderBookCard).join('')}</div>`;
}

function renderBookCard(book) {
  const palette = book.category.includes('开放获取') ? 'oer' : book.category.includes('408') ? 'pro' : book.category.includes('通识') ? 'gen' : 'base';
  const entry = shelfEntryFor(book.id);
  const loan = entry?.loan || null;
  return `
  <article class="book-card" data-palette="${palette}" data-action="open-book" data-id="${book.id}" tabindex="0" role="button" aria-label="查看《${esc(book.title)}》详情">
    <div class="book-cover" aria-hidden="true"><span>${esc(book.title.slice(0, 2))}</span></div>
    <div class="book-body">
      <div class="book-top">
        <h3 class="book-title">${esc(book.title)}</h3>
        <span class="badge ${book.kind === '参考书' ? 'badge-warn' : book.kind === '开放教材' ? 'badge-info' : 'badge-ok'}">${esc(book.kind)}</span>
      </div>
      <div class="book-sub">${esc([book.edition, book.publisher, book.year].filter(Boolean).join(' · '))}</div>
      <div class="book-authors">${esc(book.authors)}</div>
      ${book.isbn ? `<div class="book-isbn mono">ISBN ${esc(book.isbn)}</div>` : ''}
      <div class="book-tags">
        ${entry ? `<span class="chip chip-shelf">${SHELF_LABELS[entry.status]}${entry.status !== 'done' ? ` ${entry.progress}%` : ''}</span>` : ''}
        ${loan ? `<span class="chip ${loan.overdue ? 'chip-danger' : 'chip-warn'}">借阅中${loan.overdue ? '·逾期' : ` · 剩 ${loan.daysLeft} 天`}</span>` : ''}
        ${book.ebookStatus === 'yes' ? `<span class="chip chip-shelf">有电子版</span>` : book.ebookStatus === 'no' ? `<span class="chip">无电子版</span>` : ''}${(book.courseNames || []).map((n) => `<span class="chip">${esc(n)}</span>`).join('')}
      </div>
    </div>
  </article>`;
}

function renderShelfBoard() {
  const shelf = state.shelf;
  if (!shelf) return '<div class="empty">正在加载书架…</div>';
  const items = shelf.items || [];
  if (!items.length) {
    return `<div class="empty">
      书架还是空的。去「馆藏检索」里点开一本书，选「想读 / 在读 / 读完」加进来。
      <div style="margin-top:12px"><button class="btn btn-sm" data-action="lib-tab" data-tab="search">去检索</button></div>
    </div>`;
  }

  const groups = SHELF_ORDER
    .map((status) => ({ status, rows: items.filter((item) => item.status === status) }))
    .filter((group) => group.rows.length);

  return groups.map((group) => `
    <div class="shelf-group">
      <div class="shelf-group-head">
        <h2 class="shelf-title">${SHELF_LABELS[group.status]}</h2>
        <span class="tiny muted">${group.rows.length} 本</span>
      </div>
      <div class="book-grid">
        ${group.rows.map((item) => renderShelfCard(item)).join('')}
      </div>
    </div>`).join('');
}

function renderShelfCard(item) {
  const book = item.book;
  const palette = book.category.includes('开放获取') ? 'oer' : book.category.includes('408') ? 'pro' : book.category.includes('通识') ? 'gen' : 'base';
  return `
  <article class="book-card" data-palette="${palette}" data-action="open-book" data-id="${book.id}" tabindex="0" role="button">
    <div class="book-cover" aria-hidden="true"><span>${esc(book.title.slice(0, 2))}</span></div>
    <div class="book-body">
      <div class="book-top">
        <h3 class="book-title">${esc(book.title)}</h3>
        <span class="badge badge-neutral">${SHELF_LABELS[item.status]}</span>
      </div>
      <div class="book-sub">${esc([book.edition, book.publisher].filter(Boolean).join(' · '))}</div>
      <div class="shelf-progress" aria-label="阅读进度 ${item.progress}%">
        <div class="shelf-progress-bar" style="width:${item.progress}%"></div>
      </div>
      <div class="book-tags">
        <span class="chip">${item.progress}%</span>
        ${item.noteCount ? `<span class="chip">笔记 ${item.noteCount}</span>` : ''}
        ${item.loan ? `<span class="chip ${item.loan.overdue ? 'chip-danger' : 'chip-warn'}">借阅中${item.loan.overdue ? '·逾期' : ` · 剩 ${item.loan.daysLeft} 天`}</span>` : ''}
      </div>
    </div>
  </article>`;
}

const ACCESS_GROUPS = [
  { key: 'campus', title: '校园网 / CARSI', hint: '需在校园网 IP 内，或用学校 VPN / CARSI 账号认证' },
  { key: 'publisher', title: '出版社官方', hint: '出版社自建平台，部分可在线阅读或需购买' },
  { key: 'open', title: '开放获取（免费）', hint: '不限 IP，可直接阅读或下载，多为英文' },
  { key: 'public', title: '公共图书馆', hint: '免费注册可用，馆内终端能访问更多库' },
  { key: 'search', title: '馆藏与版本检索', hint: '查全国馆藏、版本与定价' },
];

function renderAccessSection(access) {
  if (!access) return '<div class="tiny muted">暂无获取途径信息。</div>';
  const groups = ACCESS_GROUPS
    .map((group) => ({ ...group, items: group.key === 'campus'
      ? [...(access.campus || []), access.agency].filter(Boolean)
      : (access[group.key] || []) }))
    .filter((group) => group.items.length);

  return groups.map((group) => `
    <div class="access-group">
      <div class="access-head">
        <span class="access-title">${esc(group.title)}</span>
        <span class="tiny muted">${esc(group.hint)}</span>
      </div>
      <div class="access-list">
        ${group.items.map((item) => `
          <a class="access-item" href="${esc(item.url || item.href)}" target="_blank" rel="noreferrer noopener">
            <span class="access-name">${esc(item.name || item.label)} ↗</span>
            ${item.note ? `<span class="access-note">${esc(item.note)}</span>` : ''}
          </a>`).join('')}
      </div>
    </div>`).join('');
}
function renderBookModal() {
  const detail = state.bookDetail;
  if (!detail) return '';
  if (state.bookDetailLoading) {
    return `<div class="modal-backdrop" data-action="close-book"><div class="modal book-modal"><div class="empty">正在打开…</div></div></div>`;
  }
  const { book, links = [], shelf, loan, notes = [] } = detail;
  const status = shelf?.status || '';
  return `
  <div class="modal-backdrop" data-action="close-book">
    <div class="modal book-modal" role="dialog" aria-modal="true" aria-label="《${esc(book.title)}》">
      <div class="modal-head">
        <div>
          <h2 class="book-modal-title">${esc(book.title)}</h2>
          <div class="book-sub">${esc([book.edition, book.publisher, book.year].filter(Boolean).join(' · '))}</div>
          <div class="book-authors">${esc(book.authors)}</div>
        </div>
        <button class="btn btn-sm btn-ghost" data-action="close-book" aria-label="关闭">✕</button>
      </div>

      <div class="book-modal-meta">
        ${book.isbn ? `<span class="mono tiny">ISBN ${esc(book.isbn)}</span>` : '<span class="tiny muted">ISBN 未收录</span>'}
        <span class="chip">${esc(book.category)}</span>
        <span class="badge ${book.kind === '参考书' ? 'badge-warn' : book.kind === '开放教材' ? 'badge-info' : 'badge-ok'}">${esc(book.kind)}</span>
        ${book.ebookStatus === 'yes' ? `<span class="chip chip-shelf">有电子版</span>` : book.ebookStatus === 'no' ? `<span class="chip">无电子版</span>` : ''}${(book.courseNames || []).map((n) => `<span class="chip">${esc(n)}</span>`).join('')}
      </div>

      <div class="book-modal-section">
        <div class="section-label">我的书架</div>
        <div class="shelf-actions">
          ${SHELF_ORDER.map((key) => `
            <button class="btn btn-sm ${status === key ? 'btn-primary' : ''}" data-action="shelf-set" data-status="${key}">
              ${SHELF_LABELS[key]}
            </button>`).join('')}
          ${status ? '<button class="btn btn-sm btn-ghost" data-action="shelf-remove">移出书架</button>' : ''}
        </div>
        ${shelf ? `
        <div class="shelf-progress" style="margin-top:10px"><div class="shelf-progress-bar" style="width:${shelf.progress}%"></div></div>
        <div class="tiny muted" style="margin-top:4px">已读 ${shelf.progress}%</div>` : ''}
      </div>

      <div class="book-modal-section">
        <div class="section-label">借阅</div>
        ${loan ? `
          <div class="loan-box ${loan.overdue ? 'loan-overdue' : ''}">
            <div><strong>借阅中</strong> · 应还 ${fmtDate(loan.dueAt)}${loan.overdue ? ' · <span class="danger-text">已逾期</span>' : ` · 还剩 ${loan.daysLeft} 天`}</div>
            <button class="btn btn-sm" data-action="return-book">归还</button>
          </div>` : `
          <div class="loan-box">
            <div>当前不在借阅中。演示借期 ${14} 天，一本书同一时间只能借一次。</div>
            <button class="btn btn-sm btn-primary" data-action="borrow-book">借这本书</button>
          </div>`}
      </div>

      ${book.chapters ? `
      <div class="book-modal-section">
        <div class="section-label">对应章节</div>
        <p class="small">${esc(book.chapters)}</p>
      </div>` : ''}

      ${book.summary ? `
      <div class="book-modal-section">
        <div class="section-label">简介</div>
        <p class="small muted">${esc(book.summary)}</p>
      </div>` : ''}

      <div class="book-modal-section">
        <div class="section-label">获取途径</div>
        <p class="tiny muted" style="margin:0 0 12px">
          本馆只收书目与章节信息，不提供教材正文。下面按「校园网 / CARSI → 出版社官方 → 开放获取 → 馆藏检索」排列，能否打开取决于你学校是否订购。
        </p>
        ${renderAccessSection(detail.access)}
      </div>

      <div class="book-modal-section">
        <div class="section-label">阅读笔记 ${notes.length ? `· ${notes.length} 条` : ''}</div>
        <textarea id="book-note-input" rows="3" placeholder="记下这一章的重点、疑问，或者你打算怎么用这本书…" aria-label="新增阅读笔记"></textarea>
        <div class="note-actions">
          <input id="book-note-chapter" type="text" placeholder="章节（可选，如：第3章）" aria-label="章节" maxlength="80">
          <button class="btn btn-sm btn-primary" data-action="add-note">添加笔记</button>
        </div>
        <div class="note-list">
          ${notes.length ? notes.map((note) => `
            <div class="note-item">
              <div class="note-head">
                ${note.chapter ? `<span class="chip">${esc(note.chapter)}</span>` : ''}
                <span class="tiny muted">${fmtTime(note.createdAt)}</span>
                <button class="btn btn-xs btn-ghost note-del" data-action="delete-note" data-id="${note.id}" aria-label="删除笔记">删除</button>
              </div>
              <div class="note-body">${esc(note.body)}</div>
            </div>`).join('') : '<div class="tiny muted">还没有笔记。</div>'}
        </div>
      </div>
    </div>
  </div>`;
}

/* ---------------- 电子图书馆：动作 ---------------- */

async function loadShelf() {
  try {
    state.shelf = await api('/api/books/shelf');
  } catch {
    state.shelf = { items: [], counts: { want: 0, reading: 0, done: 0 }, notes: 0, loans: [] };
  }
}

async function openBook(id) {
  state.bookDetail = { book: { title: '', id }, loading: true };
  state.bookDetailLoading = true;
  render();
  try {
    const data = await api(`/api/books/${id}`);
    state.bookDetail = data;
  } catch (error) {
    toast(error.message || '打不开这本书', 'error');
    state.bookDetail = null;
  } finally {
    state.bookDetailLoading = false;
    render();
  }
}

function closeBook() {
  state.bookDetail = null;
  state.bookDetailLoading = false;
  render();
}

async function refreshBookDetail() {
  if (!state.bookDetail?.book?.id) return;
  const data = await api(`/api/books/${state.bookDetail.book.id}`);
  state.bookDetail = data;
}

async function setShelfStatus(status) {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  await api(`/api/books/${id}/shelf`, { method: 'PUT', body: { status, progress: status === 'done' ? 100 : (state.bookDetail?.shelf?.progress ?? 10) } });
  await Promise.all([refreshBookDetail(), loadShelf()]);
  render();
}

async function removeFromShelf() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  await api(`/api/books/${id}/shelf`, { method: 'DELETE' });
  await Promise.all([refreshBookDetail(), loadShelf()]);
  render();
}

async function borrowBook() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  try {
    await api(`/api/books/${id}/borrow`, { method: 'POST', body: {} });
    await Promise.all([refreshBookDetail(), loadShelf()]);
    toast('借阅成功，14 天内归还');
    render();
  } catch (error) {
    toast(error.message || '借不了这本书', 'error');
  }
}

async function returnBook() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  try {
    await api(`/api/books/${id}/return`, { method: 'POST', body: {} });
    await Promise.all([refreshBookDetail(), loadShelf()]);
    toast('已归还');
    render();
  } catch (error) {
    toast(error.message || '归还失败', 'error');
  }
}

async function addBookNote() {
  const id = state.bookDetail?.book?.id;
  if (!id) return;
  const input = document.getElementById('book-note-input');
  const chapter = document.getElementById('book-note-chapter');
  const body = input?.value.trim() || '';
  if (!body) { toast('先写点什么再保存', 'error'); return; }
  try {
    await api(`/api/books/${id}/notes`, { method: 'POST', body: { body, chapter: chapter?.value.trim() || '' } });
    await Promise.all([refreshBookDetail(), loadShelf()]);
    toast('笔记已保存');
    render();
  } catch (error) {
    toast(error.message || '保存失败', 'error');
  }
}

async function deleteBookNote(noteId) {
  try {
    await api(`/api/books/notes/${noteId}`, { method: 'DELETE' });
    await Promise.all([refreshBookDetail(), loadShelf()]);
    render();
  } catch (error) {
    toast(error.message || '删除失败', 'error');
  }
}
function refreshLibraryResults() {
  const box = document.getElementById('library-results');
  if (box) box.innerHTML = renderLibraryResults();
}

function renderCmdBar() {  const course = state.course ? state.courses.find((c) => c.code === state.course) : null;
  let crumb = '<span class="curr">探索课程</span>';
  let actions = '';

  if (state.nav === 'courses') {
    if (state.subview === 'list' && course) {
      crumb = `<button data-action="back-home">探索课程</button><span class="sep">/</span><span class="curr">${esc(course.name)}</span>`;
      actions = '<button class="btn btn-sm" data-action="back-home">← 全部课程</button>';
    } else if ((state.subview === 'exercise' || state.subview === 'attempt') && state.exercise) {
      crumb = `<button data-action="back-home">课程</button>${course ? `<span class="sep">/</span><button data-action="back-course">${esc(course.name)}</button>` : ''}<span class="sep">/</span><span class="curr mono">${esc(state.exercise.code)}</span>`;
      actions = '<button class="btn btn-sm" data-action="back-course">← 返回题单</button>';
    }
  } else if (state.nav === 'progress') {
    crumb = '<span class="curr">我的进度</span>';
  } else if (state.nav === 'retest') {
    crumb = '<span class="curr">48 小时独立复测</span>';
  } else if (state.nav === 'favorites') {
    crumb = '<span class="curr">收藏的自查问题</span>';
  } else if (state.nav === 'library') {
    crumb = `<button data-action="go-nav" data-nav="courses">工作区</button><span class="sep">/</span><span class="curr">教材库</span>`;
    actions = '<span class="tiny muted">共 ' + state.library.length + ' 本</span>';
  } else if (state.nav === 'library') {
    crumb = '<span class="curr">教材库</span>';
  }

  return `
  <header class="cmdbar">
    <div class="cmdbar-left">
      <button class="btn btn-sm btn-ghost mobile-menu-btn" data-action="toggle-rail" aria-label="打开菜单">${ICONS.menu}</button>
      <nav class="crumb" aria-label="路径">${crumb}</nav>
    </div>
    <div class="cmdbar-right">${actions}</div>
  </header>`;
}

function renderMainView() {
  if (state.nav === 'library') return renderLibraryView();
  if (state.nav === 'progress') return renderProgressView();
  if (state.nav === 'mastery') return renderMasteryView();
  if (state.nav === 'review') return renderReviewView();
  if (state.nav === 'notifications') return renderNotificationsView();
  if (state.nav === 'retest') return renderRetestView();
  if (state.nav === 'favorites') return renderFavoritesView();
  if (state.nav === 'privacy') return renderPrivacyView();
  if (state.nav === 'library') return renderLibraryView();
  if (state.subview === 'exercise') return renderExercise();
  if (state.subview === 'attempt') return renderAttempt();
  if (state.subview === 'list') {
    const course = state.courses.find((c) => c.code === state.course);
    if (course) return renderExerciseList(course);
  }
  return renderCourseGrid();
}

/* ---------------- 1. 课程目录（3列曜石 Bento 网格） ---------------- */

function renderCourseGrid() {
  const kw = state.courseFilter.trim().toLowerCase();
  const cat = state.courseCategory || 'all';
  const list = state.courses.filter((c) => {
    if (cat !== 'all' && categoryOf(c.code).key !== cat) return false;
    if (kw && !`${c.name} ${c.summary} ${c.code}`.toLowerCase().includes(kw)) return false;
    return true;
  });
  const totalExercises = state.courses.reduce((sum, c) => sum + (c.trainingCount || 0), 0);

  return `
  <div class="page-header">
    <div>
      <h1>探索课程</h1>
      <p>${state.courses.length} 门公共课 · ${totalExercises.toLocaleString()} 道训练题 · 每门附参考书单与独立复测</p>
    </div>
  </div>

  <div class="toolbar">
    <div class="seg-group" role="tablist" aria-label="学科分类">
      ${COURSE_CATS.map((item) => `
        <button class="seg-btn ${cat === item.key ? 'active' : ''}" data-action="filter-cat" data-cat="${item.key}">${esc(item.label)}</button>`).join('')}
    </div>
    <div class="search-box">
      <input type="text" id="course-filter" aria-label="搜索课程" placeholder="搜索课程或知识点…" value="${esc(state.courseFilter)}">
      <span class="search-kbd">/</span>
    </div>
  </div>

  <div class="bento-grid">
    ${list.map((course) => {
      const live = course.status === 'live' && course.pack;
      const meta = categoryOf(course.code);
      return `
      <button class="bento-card" data-action="pick-course" data-code="${esc(course.code)}" ${live ? '' : 'disabled'}>
        <div class="row" style="justify-content:space-between;width:100%">
          <span class="cat-tag cat-${meta.key}">${esc(meta.label)}</span>
          ${live ? '' : '<span class="badge badge-neutral">待审核</span>'}
        </div>
        <h3>${esc(course.name)}</h3>
        <p>${esc(course.summary)}</p>
        <div class="bento-foot">
          <span>${live ? `${course.trainingCount} 题 · v${course.pack.versionNo}` : '未发布'}</span>
          ${live ? '<span class="go">进入 →</span>' : ''}
        </div>
      </button>`;
    }).join('') || '<div class="empty" style="grid-column:1/-1">没有匹配的课程</div>'}
  </div>`;
}

/* ---------------- 2. 课程题单（Linear Issue List + 横排参考书单） ---------------- */

function renderExerciseList(course) {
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
      <span>参考书单 · ${state.books.length} 本核心教材与拓展读物</span>
      <span class="tiny muted">展开 / 收起</span>
    </summary>
    <div class="books-grid">
      ${state.books.map((b) => `
      <div class="book-tile">
        <span class="badge badge-info">${esc(b.tag || '参考书')}</span>
        <strong>${esc(b.title)}</strong>
        <div class="author">${esc(b.author || '')}</div>
        ${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}
      </div>`).join('')}
    </div>
  </details>` : ''}

  <div id="exercise-list"><div class="empty">正在加载题目…</div></div>`;
}

function renderExerciseItems() {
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

/* ---------------- 3. 专注做题页 ---------------- */

function renderExercise() {
  const ex = state.exercise;
  if (!ex) return '<div class="empty">未选中题目</div>';
  const needsConsent = !state.learner.consentShare;
  const reviewBanner = state.reviewItemId ? `
    <div class="notice notice-info" style="margin-bottom:12px">
      <strong>复习模式</strong>：这道题来自错题本${state.reviewExerciseTitle ? `（知识点：${esc(state.reviewExerciseTitle)}）` : ''}；答完会自动安排下一次复习。作答题仍按首答不可覆盖记录。
    </div>` : '';
  return `
  <div class="panel">
    ${reviewBanner}
    <div class="row tight" style="margin-bottom:8px">
      <span class="badge badge-info">${esc(kindLabel(ex.kind))}</span>
      <span class="tiny mono muted">${esc(ex.code)} · v${ex.packVersionNo}</span>
    </div>
    <h1 style="font-size:22px;margin-bottom:18px">${esc(ex.title)}</h1>

    <div class="material-box">${richText(ex.material)}</div>
    <p style="margin-top:16px;font-size:15px;color:var(--ink)">${richText(ex.question)}</p>
    ${ex.requirement ? `<p class="small muted">${richText(ex.requirement)}</p>` : ''}

    <div class="divider"></div>

    ${Array.isArray(ex.options) && ex.options.length ? `
    <div class="field">
      <span>选择你的判断</span>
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
      <span>写下你的第一次尝试</span>
      <textarea id="first-body" aria-label="你的首次作答" class="${ex.kind === 'program' ? 'mono' : ''}" rows="4" placeholder="${ex.kind === 'program' ? 'score >= 60'
        : ex.kind === 'numeric' ? '写出最终数值与单位'
        : ex.kind === 'open' ? '先写结论，再写关键步骤或依据'
        : '写下你自己的句子…'}"></textarea>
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

/* ---------------- 4. 专注作答与订正流 ---------------- */

function renderAttempt() {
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
      ${verdictBadge(state.assessment?.verdict, ex.kind)}
    </div>

    ${ex.material ? `
    <details class="books-drawer" style="margin-bottom:16px">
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
        <button class="btn btn-sm" data-action="hint" data-level="1">一级提示</button>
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
      <span class="tiny muted">只针对最后一个追问 · 一次只答一个</span>
    </div>
    ${latestQuestion ? `
    <div class="notice notice-info" style="margin-bottom:12px">正在回答：${richText(latestQuestion)}</div>
    <div class="field">
      <textarea id="reply-text" rows="3" aria-label="回复追问" placeholder="写下你现在的想法或改写后的句子，可以连续往返；订正稿请在下面提交。"></textarea>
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
      <textarea id="correction-body" aria-label="订正后的内容" rows="3" placeholder="改完后提交，原稿会保留在上方；订正后展示参考答案。"></textarea>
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

  ${state.reference ? `
  <div class="panel reference-panel">
    <div class="panel-head"><h3>参考答案</h3><span class="badge badge-ok">订正后解锁</span></div>
    ${state.reference.answerText ? `<p style="font-size:15.5px;margin-bottom:12px"><strong>${state.reference.kind === 'choice' && state.reference.answer ? `${esc(state.reference.answer)}. ` : ''}${richText(state.reference.answerText)}</strong></p>` : ''}
    ${state.reference.explain ? `<div class="material-box" style="border-left-color:var(--ok)">${richText(state.reference.explain)}</div>` : ''}
  </div>` : ''}`;
}

/* ---------------- 5. 独立视图：进度 / 复测 / 收藏 ---------------- */

function renderProgressView() {
  const items = [];
  for (const c of state.progress) {
    for (const item of c.items || []) items.push({ ...item, courseName: c.name });
  }
  return `
  <div class="page-header">
    <div>
      <h1>我的进度</h1>
      <p>已完成 ${items.length} 道练习记录；点击任意条目可回看原稿与订正。</p>
    </div>
  </div>
  ${items.length ? `
  <div class="issue-list">
    ${items.map((item) => `
      <button class="issue-row" data-action="resume-attempt" data-id="${item.first?.id || ''}" ${item.first ? '' : 'disabled'}>
        <span class="issue-code">${esc(item.code)}</span>
        <span class="issue-title">${esc(item.title)}</span>
        <span class="tiny muted">${esc(item.courseName)}</span>
        <span class="badge badge-neutral">订正 ${item.corrections}</span>
        ${item.retest ? '<span class="badge badge-ok">已复测</span>' : ''}
      </button>`).join('')}
  </div>` : '<div class="panel"><div class="empty">还没有作答记录，去「探索课程」挑一道题开始吧。</div></div>'}`;
}

function renderMasteryView() {
  const detail = state.masteryDetail;
  const overview = state.masteryOverview || [];
  const current = overview.find((c) => c.code === state.masteryCourse) || null;
  const selectHtml = `
    <select id="mastery-course-select" aria-label="选择掌握度课程" style="width:auto;min-width:220px">
      ${overview.filter((c) => c.configured || c.evidenceCount > 0).map((c) => `<option value="${esc(c.code)}" ${state.masteryCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('') || '<option value="">暂无已配置知识点的课程</option>'}
    </select>`;

  let body = '';
  if (!detail) {
    body = '<div class="panel"><div class="empty">正在加载掌握度…</div></div>';
  } else if (!detail.available) {
    body = `<div class="panel"><div class="empty">${esc(detail.reason || '这门课的知识点还没整理。')}</div></div>`;
  } else {
    const stateLabel = { insufficient: ['badge-neutral', '证据不足'], learning: ['badge-warn', '待巩固'], mastered: ['badge-ok', '已掌握'] };
    body = `
    <div class="panel" style="margin-bottom:16px">
      <div class="row" style="justify-content:space-between">
        <div>
          <div class="tiny muted">本课程知识点</div>
          <div class="mono" style="font-size:20px;font-weight:700">${detail.masteredCount} / ${detail.kpCount}<span class="tiny muted" style="font-weight:400;margin-left:6px">已独立掌握</span></div>
        </div>
        <div class="tiny muted" style="max-width:520px">独立轨只统计“按时、非提前、已锁定的复测”证据；训练首答与订正进入支架轨。两个进度条分开显示，避免把“在提示下做对”当成掌握。</div>
      </div>
    </div>
    <div class="panel">
      <div class="kp-list">
        ${detail.kps.map((kp) => {
          const [badgeCls, badgeLabel] = stateLabel[kp.independent.state] || ['badge-neutral', '证据不足'];
          const remaining = Math.max(0, (detail.independentMinEvidence || 3) - kp.independent.evidenceCount);
          return `
          <div class="kp-row">
            <div class="kp-head">
              <strong>${esc(kp.name)}</strong>
              <span class="badge ${badgeCls}">${badgeLabel}</span>
            </div>
            <div class="kp-bars">
              <span class="tiny muted">独立轨</span>
              <div class="kp-track"><div class="kp-fill" style="width:${kp.independent.scorePct == null ? 0 : Math.max(3, kp.independent.scorePct)}%"></div></div>
              <span class="tiny mono muted">${kp.independent.evidenceCount} 条 · ${kp.independent.scorePct == null ? '—' : `${kp.independent.scorePct}%`}</span>
              <span class="tiny muted">支架轨</span>
              <div class="kp-track"><div class="kp-fill scaffold" style="width:${kp.scaffold.scorePct == null ? 0 : Math.max(3, kp.scaffold.scorePct)}%"></div></div>
              <span class="tiny mono muted">${kp.scaffold.evidenceCount} 条 · ${kp.scaffold.scorePct == null ? '—' : `${kp.scaffold.scorePct}%`}</span>
            </div>
            ${kp.independent.state === 'insufficient' && remaining > 0 ? `<div class="tiny muted">还差 ${remaining} 条独立复测证据才显示是否掌握。</div>` : ''}
          </div>`;
        }).join('')}
      </div>
    </div>
    ${detail.recommend ? `
    <div class="panel" style="margin-top:16px">
      <div class="panel-head"><h3>推荐下一题</h3><span class="badge badge-info">${esc(detail.recommend.kpName)}</span></div>
      <div class="row" style="justify-content:space-between">
        <div>
          <div class="small"><span class="mono tiny muted">${esc(detail.recommend.code)}</span> ${esc(detail.recommend.title)}</div>
          <div class="tiny muted">${esc(detail.recommend.reason)}</div>
        </div>
        <button class="btn btn-primary" data-action="mastery-start" data-id="${detail.recommend.exerciseId}">开始这道题</button>
      </div>
    </div>` : ''}`;
  }

  return `
  <div class="page-header">
    <div><h1>掌握度</h1><p>${current ? `${esc(current.name)}：${current.evidenceCount} 条学习证据` : '按知识点看“独立掌握”与“在支架下进步”两条轨。'}</p></div>
    ${selectHtml}
  </div>
  ${body}`;
}

function renderRetestView() {
  const r = state.retest;
  const selectHtml = `
    <select id="retest-course-select" aria-label="选择复测课程" style="width:auto;min-width:220px">
      ${state.courses.map((c) => `<option value="${esc(c.code)}" ${state.retestCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>`;

  let cardBody = '';
  if (!r || !r.available) {
    cardBody = `<div class="empty">${esc(r?.reason || '当前编号未加入该课程的试点复测名单，复测由助教开通。')}</div>`;
  } else if (r.existing) {
    cardBody = `
      <div class="notice notice-info">
        <strong>首次复测已提交并锁定</strong>（${fmtTime(r.existing.createdAt)}）${r.existing.late ? '<span class="badge badge-warn" style="margin-left:6px">迟测</span>' : ''}。复测期间不提供答案或解析。
      </div>`;
  } else if (!r.open) {
    cardBody = `
      <div class="notice notice-warn">
        <strong>${esc(r.reason)}</strong> · 应测时刻：${fmtTime(r.dueAt)}
        ${r.lateUntil ? `<br><span class="tiny muted">迟测窗口截止：${fmtTime(r.lateUntil)}</span>` : ''}
      </div>`;
  } else {
    const ex = r.exercise || {};
    const isChoice = Array.isArray(ex.options) && ex.options.length > 0;
    const g = r.grading || {};
    const needsConsent = !state.learner?.consentShare;
    const gradingNotice = needsConsent ? '' : (g.usesModel
      ? '<div class="notice notice-info" style="margin-bottom:12px">你已同意把作答交给外部模型：本次复测会由 AI 按评分标准判分，规则能判的项仍由规则先判。</div>'
      : (g.consentModel
        ? '<div class="notice notice-warn" style="margin-bottom:12px">你已同意使用外部模型，但服务端当前未配置模型：本次复测只自动判客观项，其余由老师人工复核。</div>'
        : '<div class="notice notice-warn" style="margin-bottom:12px">你未同意把复测作答交给外部模型：本次只自动判客观项，其余由老师人工复核，不会产生外部请求。</div>'));
    // 只凭激活码进入、还没做过首次作答的受试者，也要能在这里补上同意
    const consentBlock = needsConsent ? `
      <div class="notice notice-info" style="margin-bottom:12px">
        <label class="row" style="align-items:flex-start;gap:8px;flex-wrap:nowrap">
          <input type="checkbox" id="retest-consent-share" style="margin-top:4px;flex:none">
          <span>同意把这次匿名复测作答计入试点记录（不可覆盖）。</span>
        </label>
        <label class="row" style="align-items:flex-start;gap:8px;margin-top:8px;flex-wrap:nowrap">
          <input type="checkbox" id="retest-consent-model" style="margin-top:4px;flex:none">
          <span>可选：允许这次复测由外部 AI 模型参与判分；不勾选则只做规则判定，其余由老师人工复核。</span>
        </label>
        <div class="tiny muted" style="margin-top:8px">同意文本版本 ${esc(state.consentTextVersion || '')} · 可在「隐私与同意」页撤回</div>
      </div>` : '';
    const lateNotice = r.inLateWindow
      ? `<div class="notice notice-warn" style="margin-bottom:12px"><strong>已超过应测时刻</strong>：现在提交会标注为“迟测”，判定与评分规则不变；迟测窗口截止 ${fmtTime(r.lateUntil)}。</div>`
      : '';
    cardBody = `
      <div class="badge badge-ok" style="margin-bottom:12px">已开放 · 无提示新题</div>
      ${lateNotice}
      ${consentBlock}
      ${gradingNotice}
      <div class="material-box">${richText(ex.material || '')}</div>
      <p style="margin:14px 0">${richText(ex.question || '')}</p>
      ${isChoice ? `
      <div class="field">
        <span>选择一个选项 <span class="hint">不提供任何提示</span></span>
        <div class="stack" id="retest-options">
          ${ex.options.map((o) => `
            <label class="choice-row">
              <input type="radio" name="retest-choice" value="${esc(o.id)}">
              <span class="choice-key">${esc(o.id)}</span>
              <span>${richText(o.text)}</span>
            </label>`).join('')}
        </div>
      </div>` : `
      <div class="field">
        <textarea id="retest-body" aria-label="复测作答" rows="4" placeholder="${ex.kind === 'numeric' ? '独立写出最终数值与单位…' : ex.kind === 'program' ? '写出你认为正确的判断条件…' : '独立写下你的复测作答…'}"></textarea>
      </div>`}
      ${state.retestCourse === 'programming' ? `
      <div class="field">
        <span>临界值解释 <span class="hint">用一句话说明边界为什么这样写</span></span>
        <textarea id="retest-explanation" aria-label="临界值解释" rows="2" placeholder="例如：不超过 3 包含 3 本身，所以用 <= 3。"></textarea>
      </div>` : ''}
      <button class="btn btn-primary" data-action="submit-retest">提交复测</button>`;
  }

  return `
  <div class="page-header">
    <div><h1>48 小时独立复测</h1><p>练习结束满 48 小时由服务端解锁，检验长期掌握情况。</p></div>
    ${selectHtml}
  </div>
  <div class="panel">${cardBody}</div>`;
}

function renderFavoritesView() {
  return `
  <div class="page-header">
    <div><h1>收藏的自查问题</h1><p>跨学科复用你最顺手的自查提问。</p></div>
  </div>
  <div class="panel">
    <div class="row" style="margin-bottom:16px">
      <input type="text" id="favorite-text" class="grow" aria-label="新增自查问题" placeholder="写下一条通用的自查问题，例如：原文的哪个词支持这个判断？">
      <button class="btn btn-primary" data-action="add-favorite">收藏</button>
    </div>
    ${state.favorites.length ? `
    <div class="issue-list">
      ${state.favorites.map((f) => `
        <div class="issue-row" style="cursor:default">
          <span class="issue-title" style="white-space:normal">${esc(f.text)}</span>
          <span class="badge badge-neutral">${esc(f.courseId)}</span>
          <button class="btn btn-sm btn-ghost" data-action="del-favorite" data-id="${f.id}">删除</button>
        </div>`).join('')}
    </div>` : '<div class="empty">还没有收藏任何自查问题。</div>'}
  </div>`;
}

/* ---------------- 错题本与复习 ---------------- */

function renderReviewView() {
  const q = state.reviewQueue;
  if (!q) return '<div class="page-header"><div><h1>复习</h1><p>正在读取复习队列…</p></div></div>';
  const card = (item, actions = '') => `
    <div class="issue-row" style="cursor:default;align-items:center">
      <div style="min-width:0;flex:1">
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <span class="badge badge-info">${esc(item.courseName)}</span>
          <strong>${esc(item.kpName)}</strong>
          ${item.state === 'blocked' ? '<span class="badge badge-warn">题池待补</span>' : ''}
          ${item.state === 'paused' ? '<span class="badge badge-neutral">已暂停</span>' : ''}
        </div>
        <div class="tiny muted" style="margin-top:3px">
          来自错题 ${item.sourceCode ? `<span class="mono">${esc(item.sourceCode)}</span>` : ''}${item.sourceTitle ? ` · ${esc(item.sourceTitle)}` : ''}
          · 已复习 ${item.reps} 次${item.lapses ? ` · 遗忘 ${item.lapses} 次` : ''}
        </div>
      </div>
      <div class="nowrap">${actions}</div>
    </div>`;
  return `
  <div class="page-header">
    <div><h1>复习</h1><p>错题按知识点聚合，到期后换一道没做过的同知识点题；答对自动拉长间隔，再错回到 1 天。</p></div>
    <div class="row">
      <span class="badge ${q.counts.due ? 'badge-warn' : 'badge-ok'}">今日到期 ${q.counts.due}</span>
      <span class="badge badge-neutral">近期 ${q.counts.upcoming}</span>
      <span class="badge badge-neutral">暂停 ${q.counts.paused}</span>
    </div>
  </div>
  <div class="panel">
    <div class="panel-head"><h3>今日复习</h3><span class="tiny muted">答完一题后会自动安排下一次</span></div>
    ${q.due.length ? q.due.map((item) => card(item, `<button class="btn btn-sm btn-primary" data-action="start-review" data-id="${item.id}">${item.resumable ? '继续复习' : '开始复习'}</button>`)).join('') : '<div class="empty">今天没有到期复习。答错的题会在次日进入这里。</div>'}
  </div>
  ${q.upcoming.length ? `<div class="panel">
    <div class="panel-head"><h3>近期安排</h3></div>
    ${q.upcoming.slice(0, 8).map((item) => card(item, `<span class="tiny muted">${fmtTime(item.dueAt)}</span>`)).join('')}
  </div>` : ''}
  ${q.paused.length ? `<div class="panel">
    <div class="panel-head"><h3>已暂停</h3><span class="tiny muted">暂停的知识点不会出现在今日复习</span></div>
    ${q.paused.map((item) => card(item, `<button class="btn btn-sm" data-action="resume-review" data-id="${item.id}">恢复</button>`)).join('')}
  </div>` : ''}
  ${q.blocked.length ? `<div class="panel">
    <div class="panel-head"><h3>等题池补充</h3></div>
    ${q.blocked.map((item) => card(item, '<span class="tiny muted">同知识点暂时没有没做过的题</span>')).join('')}
  </div>` : ''}`;
}

/* ---------------- 站内提醒 ---------------- */

function renderNotificationsView() {
  const data = state.notifications;
  if (!data) return '<div class="page-header"><div><h1>提醒</h1><p>正在读取提醒…</p></div></div>';
  return `
  <div class="page-header">
    <div><h1>提醒</h1><p>复测到期、进入迟测窗口、缺测会在这里提醒；可以在「隐私与同意」里关闭。</p></div>
    <div class="row">
      <span class="badge ${data.unread ? 'badge-warn' : 'badge-ok'}">未读 ${data.unread}</span>
      ${data.unread ? '<button class="btn btn-sm" data-action="read-all-notifications">全部已读</button>' : ''}
    </div>
  </div>
  <div class="panel">
    ${data.items.length ? data.items.map((item) => `
      <div class="issue-row" style="cursor:default;align-items:flex-start;${item.readAt ? '' : 'background:var(--surface-2)'}">
        <div style="min-width:0;flex:1">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <strong>${esc(item.title)}</strong>
            ${item.readAt ? '<span class="badge badge-neutral">已读</span>' : '<span class="badge badge-warn">未读</span>'}
          </div>
          <div class="small" style="margin-top:4px">${esc(item.body)}</div>
          <div class="tiny muted" style="margin-top:4px">${fmtTime(item.createdAt)}${item.channel !== 'inapp' && item.sentAt ? ` · 已外发 ${fmtTime(item.sentAt)}` : ''}</div>
        </div>
        ${item.readAt ? '' : `<button class="btn btn-sm" data-action="read-notification" data-id="${item.id}">标为已读</button>`}
      </div>`).join('') : '<div class="empty">还没有提醒。复测到时间后会在这里出现。</div>'}
  </div>`;
}

/* ---------------- 隐私与同意 ---------------- */

function renderPrivacyView() {
  const p = state.privacy;
  const version = p?.textVersion || state.consentTextVersion || '—';
  const history = p?.history || [];
  const text = (key) => esc(p?.texts?.[key] || '');
  return `
  <div class="page-header">
    <div><h1>隐私与同意</h1><p>你随时可以查看、修改、撤回同意，导出或删除自己的数据。同意文本版本：<span class="mono">${esc(version)}</span></p></div>
  </div>
  <div class="panel">
    <div class="panel-head"><h3>当前同意</h3><span class="badge badge-neutral">${state.learner?.isDemo ? '演示数据' : '试点数据'}</span></div>
    ${p ? `
    <label class="row" style="align-items:flex-start;gap:8px;margin-bottom:12px;flex-wrap:nowrap">
      <input type="checkbox" id="privacy-share" style="margin-top:4px;flex:none" ${p.share ? 'checked' : ''}>
      <span class="small">${text('share')}</span>
    </label>
    <label class="row" style="align-items:flex-start;gap:8px;margin-bottom:12px;flex-wrap:nowrap">
      <input type="checkbox" id="privacy-model" style="margin-top:4px;flex:none" ${p.model ? 'checked' : ''}>
      <span class="small">${text('model')}</span>
    </label>
    <label class="row" style="align-items:flex-start;gap:8px;margin-bottom:16px;flex-wrap:nowrap">
      <input type="checkbox" id="privacy-notify" style="margin-top:4px;flex:none" ${p.notify ? 'checked' : ''}>
      <span class="small">${text('notify')}</span>
    </label>
    <div class="row" style="justify-content:space-between">
      <span class="tiny muted">撤回后立即生效：不再新增试点落库、不再调用外部模型。</span>
      <button class="btn btn-primary" data-action="save-consent">保存同意设置</button>
    </div>` : '<div class="empty">正在读取同意状态…</div>'}
  </div>
  <div class="panel">
    <div class="panel-head"><h3>我的数据</h3><span class="tiny muted">只包含你自己的记录</span></div>
    <div class="row" style="justify-content:space-between;margin-bottom:12px">
      <div><div class="small"><strong>导出我的数据</strong></div><div class="tiny muted">匿名编号、作答、订正、判分、掌握度、复习与提醒记录（JSON）。</div></div>
      <a class="btn" href="/api/student/export" target="_blank" rel="noopener">下载 JSON</a>
    </div>
    <div class="row" style="justify-content:space-between">
      <div><div class="small"><strong>删除我的数据</strong></div><div class="tiny muted">永久删除你的匿名编号与全部作答/掌握度/复习记录；受试者席位会匿名化。不可恢复。</div></div>
      <button class="btn btn-danger" data-action="delete-data">删除我的数据</button>
    </div>
  </div>
  ${history.length ? `
  <div class="panel">
    <div class="panel-head"><h3>同意变更记录</h3><span class="tiny muted">最近 ${history.length} 条</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>时间</th><th>项目</th><th>动作</th><th>文本版本</th></tr></thead>
      <tbody>${history.map((h) => `<tr><td class="tiny mono muted">${fmtTime(h.at)}</td><td>${esc(h.purpose)}</td><td>${h.granted ? '<span class="badge badge-ok">同意</span>' : '<span class="badge badge-warn">撤回</span>'}</td><td class="tiny mono">${esc(h.textVersion || '—')}</td></tr>`).join('')}</tbody>
    </table></div>
  </div>` : ''}`;
}

/* ---------------- 交互逻辑 ---------------- */

async function withBusy(btn, fn) {
  if (state.pending) return;
  state.pending = true;
  if (btn) btn.disabled = true;
  try { await fn(); } catch (error) { toast(error.message || '操作失败', 'error'); }
  finally { state.pending = false; if (btn && btn.isConnected) btn.disabled = false; }
}

async function enter(code, claim = '') {
  const data = await api('/api/student/session', { method: 'POST', body: claim ? { code, claim } : (code ? { code } : {}) });
  state.learner = data.learner;
  state.entryError = '';
  state.claimNeeded = false;
  const bootData = await api('/api/student/bootstrap');
  state.courses = bootData.courses;
  state.retestCourse = state.learner.participant?.courseId || state.courses[0]?.code || 'english';
  await Promise.all([loadFavorites(), loadProgress()]);
  render();
}

async function openCourse(code) {
  state.nav = 'courses';
  state.course = code;
  state.subview = 'list';
  state.railOpen = false;
  const [data, retest] = await Promise.all([
    api(`/api/student/exercises?course=${encodeURIComponent(code)}`),
    api(`/api/student/retest?course=${encodeURIComponent(code)}`).catch(() => null),
  ]);
  state.exercises = data.exercises;
  state.books = data.books || [];
  state.retest = retest;
  state.retestCourse = code;
  state.exerciseLimit = PAGE_SIZE;
  state.exerciseFilter = '';
  render();
}

async function openExercise(id) {
  const data = await api(`/api/student/exercise/${id}`);
  state.exercise = data.exercise;
  state.exerciseStartedAt = Date.now();
  const existing = state.exercises.find((e) => e.id === Number(id));
  if (existing?.attemptId) { await openAttempt(existing.attemptId); return; }
  state.nav = 'courses';
  state.subview = 'exercise';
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
  state.exercise = { ...(state.exercise || {}), ...data.exercise, options: data.exercise.options || null };
  state.turns = data.turns;
  state.assessment = data.assessment;
  state.corrections = data.corrections;
  state.reference = data.reference || null;
  state.summary = null;
  state.nav = 'courses';
  state.subview = 'attempt';
  state.railOpen = false;
  render();
}

root.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'toggle-rail') { state.railOpen = !state.railOpen; render(); return; }
  if (action === 'close-rail') { state.railOpen = false; render(); return; }

    if (action === 'open-book') {
      await openBook(Number(el.dataset.id));
      return;
    }

    if (action === 'close-book') {
      if (event.target === el || el.classList.contains('modal')) closeBook();
      return;
    }

    if (action === 'lib-tab') {
      state.libraryTab = el.dataset.tab === 'shelf' ? 'shelf' : 'search';
      if (state.libraryTab === 'shelf' && !state.shelf) await loadShelf();
      render();
      return;
    }

    if (action === 'shelf-set') { await setShelfStatus(el.dataset.status); return; }
    if (action === 'shelf-remove') { await removeFromShelf(); return; }
    if (action === 'borrow-book') { await borrowBook(); return; }
    if (action === 'return-book') { await returnBook(); return; }
    if (action === 'add-note') { await addBookNote(); return; }
    if (action === 'delete-note') { await deleteBookNote(Number(el.dataset.id)); return; }

  if (action === 'go-nav') {
    state.nav = el.dataset.nav;
    state.railOpen = false;
    if (state.nav === 'courses' && state.subview !== 'grid' && !state.course) state.subview = 'grid';
    if (state.nav === 'progress') await loadProgress();
    if (state.nav === 'mastery') { await loadMasteryOverview(); await loadMasteryDetail(); }
    if (state.nav === 'retest') await loadRetest();
    if (state.nav === 'favorites') await loadFavorites();
    if (state.nav === 'privacy') await loadPrivacy();
    if (state.nav === 'review') await loadReviewQueue();
    if (state.nav === 'notifications') await loadNotifications();
      if (state.nav === 'library') { if (!state.libraryLoaded) await loadLibrary(); if (!state.shelf) await loadShelf(); }
    render();
    return;
  }
  if (action === 'start-review') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/review/${el.dataset.id}/start`, { method: 'POST', body: {} });
      const item = [...(state.reviewQueue?.due || []), ...(state.reviewQueue?.upcoming || [])].find((row) => row.id === Number(el.dataset.id));
      const courseCode = item?.courseId || state.reviewQueue?.due?.[0]?.courseId || state.course;
      const list = await api(`/api/student/exercises?course=${encodeURIComponent(courseCode)}`);
      state.course = courseCode;
      state.exercises = list.exercises;
      state.books = list.books || [];
      state.retest = null;
      state.reviewItemId = Number(el.dataset.id);
      state.reviewExerciseTitle = item?.kpName || '';
      await openExercise(data.exercise.id);
      toast(`开始复习：${item?.kpName || '这个知识点'}`);
    });
    return;
  }
  if (action === 'resume-review') {
    await withBusy(el, async () => {
      await api(`/api/student/review/${el.dataset.id}/pause`, { method: 'POST', body: { paused: false } });
      await loadReviewQueue();
      render();
      toast('已恢复复习');
    });
    return;
  }
  if (action === 'read-notification') {
    await withBusy(el, async () => {
      await api(`/api/student/notifications/${el.dataset.id}/read`, { method: 'POST', body: {} });
      await loadNotifications();
      render();
    });
    return;
  }
  if (action === 'read-all-notifications') {
    await withBusy(el, async () => {
      await api('/api/student/notifications/read-all', { method: 'POST', body: {} });
      await loadNotifications();
      render();
    });
    return;
  }
  if (action === 'save-consent') {
    const share = Boolean(document.getElementById('privacy-share')?.checked);
    const model = Boolean(document.getElementById('privacy-model')?.checked);
    const notify = Boolean(document.getElementById('privacy-notify')?.checked);
    await withBusy(el, async () => {
      await api('/api/student/consent', {
        method: 'POST',
        body: { share, model, notify, textVersion: state.consentTextVersion || undefined },
      });
      state.learner.consentShare = share;
      state.learner.consentModel = model;
      await loadPrivacy();
      toast(share ? '同意设置已保存' : '已撤回“记入试点记录”的同意');
      render();
    });
    return;
  }
  if (action === 'delete-data') {
    const answer = window.prompt('删除不可恢复。请输入 DELETE 确认删除你的全部个人数据：');
    if (String(answer || '').trim().toUpperCase() !== 'DELETE') { toast('未删除：确认文字不匹配'); return; }
    await withBusy(el, async () => {
      const data = await api('/api/student/data', { method: 'DELETE', body: { confirm: 'DELETE' } });
      state.learner = null;
      state.privacy = null;
      state.nav = 'courses';
      state.subview = 'grid';
      state.course = null;
      state.exercises = [];
      state.retest = null;
      try { localStorage.clear(); } catch { /* ignore */ }
      render();
      toast(data.note || '个人数据已删除');
    });
    return;
  }
  if (action === 'mastery-start') {
    state.course = state.masteryCourse;
    state.nav = 'courses';
    state.subview = 'exercise';
    await withBusy(el, async () => {
      await openExercise(Number(el.dataset.id));
    });
    return;
  }

  if (action === 'enter') {
    const code = document.getElementById('entry-code')?.value.trim() || '';
    const claim = document.getElementById('entry-claim')?.value.trim() || '';
    state.entryCode = code;
    state.claimValue = claim;
    await withBusy(el, async () => {
      try {
        await enter(code, claim);
      } catch (error) {
        if (error?.code === 'claim_required' || error?.code === 'claim_not_issued') {
          state.claimNeeded = true;
          state.entryError = error.message;
          render();
          document.getElementById('entry-claim')?.focus();
          return;
        }
        throw error;
      }
    });
    return;
  }
  if (action === 'new-code') { state.entryCode = ''; await withBusy(el, () => enter('')); return; }
  if (action === 'filter-cat') { state.courseCategory = el.dataset.cat || 'all'; render(); return; }
  if (action === 'pick-course') { await withBusy(el, () => openCourse(el.dataset.code)); return; }
  if (action === 'back-home') { state.nav = 'courses'; state.subview = 'grid'; state.course = null; state.exercises = []; state.books = []; render(); return; }
  if (action === 'back-course') {
    if (!state.course) { state.subview = 'grid'; render(); return; }
    if (!state.exercises.length) { await withBusy(el, () => openCourse(state.course)); return; }
    state.nav = 'courses';
    state.subview = 'list';
    render();
    return;
  }
  if (action === 'open-exercise') { state.reviewItemId = null; state.reviewExerciseTitle = null; await withBusy(el, () => openExercise(el.dataset.id)); return; }
  if (action === 'more-exercises') { state.exerciseLimit += PAGE_SIZE; renderExerciseItems(); return; }
  if (action === 'resume-attempt') { if (el.dataset.id) await withBusy(el, () => openAttempt(el.dataset.id)); return; }

  if (action === 'submit-first') {
    const isChoice = Array.isArray(state.exercise?.options) && state.exercise.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="choice"]:checked')?.value || '')
      : (document.getElementById('first-body')?.value || '');
    if (!body.trim()) { toast(isChoice ? '请先选一项' : '请先写下你的尝试', 'error'); return; }
    if (!state.learner.consentShare) {
      const share = document.getElementById('consent-share')?.checked;
      const model = document.getElementById('consent-model')?.checked;
      state.consentDraft = Boolean(share);
      state.modelDraft = Boolean(model);
      if (!share) { toast('请先勾选同意记入学习记录', 'error'); return; }
      await api('/api/student/consent', { method: 'POST', body: { share: true, model: Boolean(model), textVersion: state.consentTextVersion || undefined } });
      state.learner.consentShare = true;
      state.learner.consentModel = Boolean(model);
    }
    await withBusy(el, async () => {
      const elapsedSec = state.exerciseStartedAt ? Math.round((Date.now() - state.exerciseStartedAt) / 1000) : null;
      const data = await api('/api/student/attempts', {
        method: 'POST',
        body: {
          exerciseId: state.exercise.id,
          body,
          mode: state.learner.consentModel ? 'model' : 'rule',
          elapsedSec,
          ...(state.reviewItemId ? { reviewItemId: state.reviewItemId } : {}),
        },
      });
      if (data.alreadySubmitted) toast('展示已保存的首次记录');
      if (data.review?.updated) {
        toast(`复习完成：${data.review.intervalDays} 天后再复习`);
        state.reviewItemId = null;
        state.reviewExerciseTitle = null;
        loadReviewQueue().catch(() => {});
      }
      state.attempt = { ...data.attempt, body: data.attempt.body ?? body };
      state.assessment = data.assessment;
      state.turns = data.turns || (data.turn ? [data.turn] : []);
      state.corrections = [];
      state.reference = null;
      state.summary = null;
      state.subview = 'attempt';
      await loadProgress();
      render();
    });
    return;
  }
  if (action === 'hint') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/hint`, { method: 'POST', body: { level: Number(el.dataset.level) } });
      state.turns = [...state.turns, data.turn];
      render();
    });
    return;
  }
  if (action === 'send-message') {
    const text = document.getElementById('reply-text')?.value.trim() || '';
    if (!text) { toast('请先写下你的想法', 'error'); return; }
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/message`, { method: 'POST', body: { text } });
      if (data.turn) state.turns = [...state.turns, data.turn];
      if (data.assessment) {
        state.assessment = {
          ...(state.assessment || {}),
          verdict: data.assessment.verdict,
          findings: data.assessment.findings || [],
        };
      }
      if (data.suggestSummary) toast('已经连续几轮了，可以点“生成求助摘要”整理给助教');
      render();
    });
    return;
  }
  if (action === 'submit-correction') {
    const isChoice = Array.isArray(state.exercise?.options) && state.exercise.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="correction-choice"]:checked')?.value || '')
      : (document.getElementById('correction-body')?.value || '');
    if (!body.trim()) { toast(isChoice ? '请选一项作为订正' : '请先写下订正内容', 'error'); return; }
    await withBusy(el, async () => {
      const elapsedSec = state.exerciseStartedAt ? Math.round((Date.now() - state.exerciseStartedAt) / 1000) : null;
      const data = await api(`/api/student/attempts/${state.attempt.id}/correction`, { method: 'POST', body: { body, elapsedSec } });
      state.corrections = [...state.corrections, data.correction];
      state.reference = data.reference || state.reference;
      toast(data.assessment.verdict === 'accept' ? '订正已满足可核对条件' : '订正已保存，参考答案已解锁');
      await loadProgress();
      render();
    });
    return;
  }
  if (action === 'make-summary') {
    await withBusy(el, async () => {
      const data = await api(`/api/student/attempts/${state.attempt.id}/summary`, { method: 'POST', body: {} });
      state.summary = data.text;
      render();
    });
    return;
  }
  if (action === 'copy-summary') {
    try { await navigator.clipboard.writeText(state.summary || ''); toast('已复制到剪贴板'); } catch { toast('复制失败', 'error'); }
    return;
  }
  if (action === 'favorite-question') {
    const latest = [...state.turns].reverse().find((t) => t.question)?.question;
    if (!latest) return;
    await withBusy(el, async () => {
      await api('/api/student/favorites', { method: 'POST', body: { text: latest, courseId: state.attempt.courseId || state.course || 'english' } });
      await loadFavorites();
      toast('已加入自查收藏');
      render();
    });
    return;
  }
  if (action === 'add-favorite') {
    const text = document.getElementById('favorite-text')?.value.trim();
    if (!text) { toast('请先输入自查问题', 'error'); return; }
    await withBusy(el, async () => {
      await api('/api/student/favorites', { method: 'POST', body: { text, courseId: state.course || 'english' } });
      await loadFavorites();
      toast('已收藏');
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
    if (!window.confirm('退出当前编号并清除本机草稿？（已提交记录保留在服务端，用原编号可续用）')) return;
    await withBusy(el, async () => {
      await api('/api/student/session/clear', { method: 'POST', body: {} });
      try { localStorage.clear(); } catch { /* ignore */ }
      state.learner = null;
      state.course = null;
      state.subview = 'grid';
      state.nav = 'courses';
      state.railOpen = false;
      render();
      toast('已切换退出');
    });
    return;
  }
  if (action === 'submit-retest') {
    const isChoice = Array.isArray(state.retest?.exercise?.options) && state.retest.exercise.options.length > 0;
    const body = isChoice
      ? (document.querySelector('input[name="retest-choice"]:checked')?.value || '')
      : (document.getElementById('retest-body')?.value || '');
    const explanation = document.getElementById('retest-explanation')?.value || '';
    if (!body.trim()) { toast(isChoice ? '请先选一项' : '请先写下复测作答', 'error'); return; }
    await withBusy(el, async () => {
      if (!state.learner.consentShare) {
        const share = document.getElementById('retest-consent-share')?.checked;
        const model = document.getElementById('retest-consent-model')?.checked;
        if (!share) { toast('请先勾选同意把复测作答计入试点记录', 'error'); return; }
        await api('/api/student/consent', { method: 'POST', body: { share: true, model: Boolean(model) } });
        state.learner.consentShare = true;
        state.learner.consentModel = Boolean(model);
      }
      const data = await api('/api/student/retest', { method: 'POST', body: { course: state.retestCourse, body, explanation } });
      toast(data.message);
      await loadRetest(state.retestCourse);
      await loadProgress();
      render();
    });
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.bookDetail) { event.preventDefault(); closeBook(); }
});

root.addEventListener('input', (event) => {
  if (event.target.id === 'entry-code') { state.entryCode = event.target.value; return; }
  if (event.target.id === 'course-filter') { state.courseFilter = event.target.value; render(); return; }
  if (event.target.id === 'lib-q') { state.libraryQuery = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'exercise-filter') { state.exerciseFilter = event.target.value; state.exerciseLimit = PAGE_SIZE; renderExerciseItems(); }
});

root.addEventListener('change', async (event) => {
  if (event.target.id === 'lib-course') { state.libraryCourse = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'lib-category') { state.libraryCategory = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'lib-kind') { state.libraryKind = event.target.value; refreshLibraryResults(); return; }
  if (event.target.id === 'retest-course-select') {
    await loadRetest(event.target.value);
    render();
  }
  if (event.target.id === 'mastery-course-select') {
    await loadMasteryDetail(event.target.value);
    render();
  }
});

boot();
