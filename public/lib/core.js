export const PAGE_SIZE = 24;

export const state = {
  learner: null,
  courses: [],
  demo: false,
  publicDemo: false,
  // 顶层导航：today | courses | progress | mastery | review | notifications | retest | favorites | library | privacy
  nav: 'today',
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
  focusMode: false,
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
  weeklyReport: null,
  courseDiagnostic: null,
  conceptGuide: null,
  conceptGuideLoading: false,
  aiConfigData: null,
  aiProviderGroup: 'all',
  aiDraft: null,
  aiTestResult: null,
  aiFetchedModels: [],
  aiKeyVisible: false,
  allBookNotes: [],
  allNotesQuery: '',
  customQuestions: [],
  activeCustomId: null,
  pinNeeded: false,
  pinValue: '',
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
  exerciseKpFilter: 0,
  exerciseStatusFilter: 'all',
  exerciseLimit: PAGE_SIZE,
  selectedErrorTag: '',
  examSession: null,
  railOpen: false,
};

export const COURSE_CATS = [
  { key: 'all', label: '全部' },
  { key: 'stem', label: '数理基础' },
  { key: 'cs', label: '计算机 408' },
  { key: 'lang', label: '语言写作' },
  { key: 'hum', label: '人文通识' },
];

export const CAT_BY_CODE = {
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

export const ICONS = {
  today: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  library: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 5.5A1.5 1.5 0 015.5 4H9v16H5.5A1.5 1.5 0 014 18.5v-13z"/><path d="M9 4h4.5A1.5 1.5 0 0115 5.5v13A1.5 1.5 0 0113.5 20H9"/><path d="M17 5l3 15" stroke-linecap="round"/></svg>',
  courses: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  progress: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 5-6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  retest: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2" stroke-linecap="round"/></svg>',
  favorites: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9z" stroke-linejoin="round"/></svg>',
  mastery: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 19V5M4 19h16"/><path d="M8 16v-3M12 16V9M16 16v-5" stroke-linecap="round"/></svg>',
  privacy: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 3l7 3v5c0 4.5-3 7.8-7 10-4-2.2-7-5.5-7-10V6z" stroke-linejoin="round"/><path d="M9.5 12l1.8 1.8 3.4-3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  review: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 12a8 8 0 1 0 2.34-5.66" stroke-linecap="round"/><path d="M4 4v4h4" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4l3 2" stroke-linecap="round"/></svg>',
  bell: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6z" stroke-linejoin="round"/><path d="M10 19a2 2 0 0 0 4 0" stroke-linecap="round"/></svg>',
  ai: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" stroke-linecap="round"/><circle cx="12" cy="12" r="3.5"/></svg>',
  ask: '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 5h16v11H7l-3 3V5z" stroke-linejoin="round"/><path d="M9.5 9.5a2.5 2.5 0 014.5 1.5c0 1.5-2 1.8-2 3" stroke-linecap="round"/><circle cx="12" cy="16.5" r=".5" fill="currentColor"/></svg>',
  menu: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
};

let renderHook = () => {};
export function setRenderHook(fn) { renderHook = fn; }
export function triggerRender() { renderHook(); }

export function categoryOf(code) {
  return CAT_BY_CODE[code] || { key: 'hum', label: '公共课' };
}

export function kindLabel(kind) {
  return { english: '英文写作', program: '比较条件', numeric: '数值计算', open: '开放作答', choice: '单项判断' }[kind] || '练习';
}

export class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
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
    if (error.code === 'learner_cookie_invalid') {
      state.learner = null;
      state.entryError = error.message;
      triggerRender();
    }
    throw error;
  }
  return data;
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderTex(tex, displayMode) {
  if (typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function') {
    try {
      return window.katex.renderToString(tex, { displayMode, throwOnError: false, strict: false, trust: false, output: 'html' });
    } catch { /* fallback */ }
  }
  return `<code class="tex-fallback">${esc(tex)}</code>`;
}

function renderInlineText(segment) {
  const renderCodeAndEsc = (text) => {
    if (!text.includes('`')) return esc(text);
    const parts = text.split(/(`[^`\n]+`)/g);
    return parts.map((p, idx) => (idx % 2 === 1 ? `<code class="inline-code">${esc(p.slice(1, -1))}</code>` : esc(p))).join('');
  };
  if (!segment.includes('$')) return renderCodeAndEsc(segment);
  const parts = segment.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, index) => {
    if (index % 2 === 0) return renderCodeAndEsc(part);
    const display = part.startsWith('$$');
    return renderTex(display ? part.slice(2, -2) : part.slice(1, -1), display);
  }).join('');
}

export function richText(value) {
  const raw = String(value ?? '');
  if (!raw.includes('```')) return renderInlineText(raw);
  const blocks = raw.split(/(```[\w+-]*\r?\n[\s\S]*?```)/g);
  return blocks.map((block, index) => {
    if (index % 2 === 0) return renderInlineText(block);
    const m = block.match(/^```([\w+-]*)\r?\n([\s\S]*?)```$/);
    const body = m ? m[2].replace(/\r?\n$/, '') : block.slice(3, -3);
    return `<pre class="code-block"><code>${esc(body)}</code></pre>`;
  }).join('');
}

let toastTimer = null;
export function toast(message, kind = '') {
  const toastEl = typeof document !== 'undefined' ? document.getElementById('toast') : null;
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 3000);
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function verdictBadge(verdict, kind) {
  if (kind === 'open') return '<span class="badge badge-info">开放题 · 按标准评</span>';
  if (verdict === 'accept') return '<span class="badge badge-ok">可核对项已满足</span>';
  if (verdict === 'deny') return '<span class="badge badge-danger">与材料不一致</span>';
  return '<span class="badge badge-warn">还需要补充</span>';
}

/* ---------------- 本机未提交草稿暂存（sessionStorage，切号/删除即清） ---------------- */

const DRAFT_PREFIX = 'lc_draft:';

export function getDraft(key) {
  if (typeof sessionStorage === 'undefined') return '';
  try { return sessionStorage.getItem(DRAFT_PREFIX + key) || ''; } catch { return ''; }
}

export function setDraft(key, value) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    if (value) sessionStorage.setItem(DRAFT_PREFIX + key, value);
    else sessionStorage.removeItem(DRAFT_PREFIX + key);
  } catch { /* ignore */ }
}

export function clearDraft(key) {
  setDraft(key, '');
}

export function clearAllDrafts() {
  if (typeof sessionStorage === 'undefined') return;
  try {
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith(DRAFT_PREFIX)) sessionStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}
