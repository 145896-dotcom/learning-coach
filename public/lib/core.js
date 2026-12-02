import { ICONS } from './icons.js';
export { ICONS };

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
  activity: [],
  streakDays: 0,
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
  cmdkOpen: false,
  cmdkQuery: '',
  cmdkIndex: 0,
  railOpen: false,
  railCollapsed: (() => { try { return localStorage.getItem('lc_rail_collapsed') === '1'; } catch { return false; } })(),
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
  if (verdict === 'accept') return '<span class="badge badge-ok pulse-ok">可核对项已满足</span>';
  if (verdict === 'deny') return '<span class="badge badge-danger">与材料不一致</span>';
  return '<span class="badge badge-warn">还需要补充</span>';
}

export function emptyStateHtml(title, desc = '', actionHtml = '') {
  return `
  <div class="empty empty-rich">
    <svg class="empty-art" width="44" height="44" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="8" y="10" width="32" height="28" rx="6" opacity="0.55"/>
      <path d="M15 19h18M15 26h12M15 32h7"/>
      <circle cx="35" cy="31" r="5" fill="var(--surface)" stroke="var(--accent)" stroke-width="1.8"/>
      <path d="M33.2 31l1.2 1.2 2.4-2.4" stroke="var(--accent)" stroke-width="1.8"/>
    </svg>
    <div class="empty-title">${esc(title)}</div>
    ${desc ? `<div class="empty-desc">${esc(desc)}</div>` : ''}
    ${actionHtml ? `<div class="empty-actions">${actionHtml}</div>` : ''}
  </div>`;
}

export function skeletonHtml(rows = 3) {
  return `<div class="skeleton-stack" aria-busy="true" aria-label="正在加载">${Array.from({ length: rows }, (_, i) => `
    <div class="skeleton-row">
      <div class="skeleton-line" style="width:${i % 2 === 0 ? '42%' : '58%'}"></div>
      <div class="skeleton-line short" style="width:${i % 2 === 0 ? '78%' : '66%'}"></div>
    </div>`).join('')}</div>`;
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
