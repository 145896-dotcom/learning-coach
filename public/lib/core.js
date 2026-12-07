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
  progressErrorCounts: { scope_missed: 0, concept_confused: 0, boundary_missed: 0, calc_typo: 0 },
  overconfidentCount: 0,
  progressTagFilter: 'all',
  pomodoro: { running: false, leftSec: 1500, totalSec: 1500 },
  activity: [],
  streakDays: 0,
  shortcutsOpen: false,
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
  aiModelFilter: '',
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
  selectedConfidence: '',
  stepCheckResult: null,
  previewResult: null,
  personalNote: '',
  dailyMix: null,
  flashcards: null,
  progressCourseFilter: 'all',
  cmdkRemoteExercises: [],
  weeklyGoal: (() => { try { const n = Number(localStorage.getItem('lc_weekly_goal')); return [5, 10, 20].includes(n) ? n : 10; } catch { return 10; } })(),
  askCourseKps: {},
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  examSession: null,
  cmdkOpen: false,
  cmdkQuery: '',
  cmdkIndex: 0,
  railOpen: false,
  railCollapsed: (() => { try { return localStorage.getItem('lc_rail_collapsed') === '1'; } catch { return false; } })(),
  lab: { open: false, engine: '', mode: '', raw: '', playing: true, step: 0, p1: 50, p2: 50 },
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

export async function ensureShareConsent(actionDesc = '保存书架、读书笔记或收藏') {
  if (state.learner?.consentShare) return true;
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    const ok = window.confirm(`${actionDesc}需要开启「匿名学习记录保存」权限（可随时在「隐私与同意」页撤回或删除）。是否开启并继续？`);
    if (!ok) return false;
  }
  const saved = await api('/api/student/consent', {
    method: 'POST',
    body: { share: true, textVersion: state.consentTextVersion || undefined },
  });
  if (saved?.learner) state.learner = saved.learner;
  else if (state.learner) state.learner.consentShare = true;
  return true;
}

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

export function isLabAllowed(st = state) {
  if (!st) return true;
  if (st.nav === 'retest') return false;
  if (st.nav === 'courses' && st.subview === 'exam' && !st.examSession?.result) return false;
  return true;
}

export function isInteractiveFormula(tex) {
  const s = String(tex || '').trim();
  if (s.length < 3) return false;
  const stripped = s
    .replace(/\\(?:mathrm|mathbf|mathit|text|rm)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\,/g, '')
    .trim();
  // 排除纯单字母、纯数字或简单编号列表（如 x, A, P_1, P_1, P_2, 1\mu s）
  if (/^[A-Za-z0-9\s,._^{}()\\]+$/.test(stripped) && !/[=<>+\-*/^]|\\(?:lim|int|sum|frac|dfrac|sqrt|sin|cos|tan|ln|log|to|rightarrow|le|ge|leqslant|geqslant|times|cdot|begin|det|Delta)|[PEDr]\(/.test(stripped)) {
    return false;
  }
  return /[=<>+\-*/^]|\\(?:lim|int|sum|frac|dfrac|sqrt|sin|cos|tan|ln|log|to|rightarrow|le|ge|leqslant|geqslant|times|cdot|begin|det|Delta)|[PEDr]\(/.test(s);
}

function decoratePlainSegment(text, interactive) {
  if (!interactive || !text) return esc(text);
  const hasKana = /[\u3040-\u30ff]/.test(text);
  const pattern = hasKana
    ? /(【[^】]{1,24}】|f\(x\)\s*=\s*[^\s，。；]+|[A-Z]\s*=\s*\[\[[0-9,\s[\]-]+\]\]|\b(?:score|stock|late_days)\s*(?:>=|<=|!=|==|>|<)\s*-?\d+)/g
    : /(f\(x\)\s*=\s*[^\s，。；]+|[A-Z]\s*=\s*\[\[[0-9,\s[\]-]+\]\]|\b(?:score|stock|late_days)\s*(?:>=|<=|!=|==|>|<)\s*-?\d+)/g;
  const parts = text.split(pattern);
  if (parts.length === 1) return esc(text);
  return parts.map((p, idx) => {
    if (idx % 2 === 0) return esc(p);
    if (p.startsWith('【') && p.endsWith('】')) {
      return `<span class="lab-token jp-token" role="button" tabindex="0" data-action="open-lab" data-lab-kind="japanese" data-lab-raw="${esc(p)}" title="点击展开日语活用与助词弧线演示">${esc(p)}</span>`;
    }
    const kind = /\b(?:score|stock|late_days)\b/.test(p) ? 'code' : 'formula';
    return `<span class="lab-token tex-interactive" role="button" tabindex="0" data-action="open-lab" data-lab-kind="${kind}" data-lab-raw="${esc(p)}" title="点击展开动态原理演示">${esc(p)}</span>`;
  }).join('');
}

function renderInlineText(segment, interactive) {
  const renderCodeAndEsc = (text) => {
    if (!text.includes('`')) return decoratePlainSegment(text, interactive);
    const parts = text.split(/(`[^`\n]+`)/g);
    return parts.map((p, idx) => {
      if (idx % 2 === 0) return decoratePlainSegment(p, interactive);
      const inner = p.slice(1, -1);
      if (interactive && /(?:&&|\|\||<=|>=|!=|==|\[|\bfor\b|\bwhile\b|->)/.test(inner)) {
        return `<span class="lab-token" role="button" tabindex="0" data-action="open-lab" data-lab-kind="code" data-lab-raw="${esc(inner.slice(0, 180))}" title="点击展开代码与边界步进演示"><code class="inline-code">${esc(inner)}</code></span>`;
      }
      return `<code class="inline-code">${esc(inner)}</code>`;
    }).join('');
  };
  if (!segment.includes('$')) return renderCodeAndEsc(segment);
  const parts = segment.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, index) => {
    if (index % 2 === 0) return renderCodeAndEsc(part);
    const display = part.startsWith('$$');
    const tex = display ? part.slice(2, -2) : part.slice(1, -1);
    const html = renderTex(tex, display);
    if (interactive && isInteractiveFormula(tex)) {
      return `<span class="lab-token tex-interactive ${display ? 'is-display' : ''}" role="button" tabindex="0" data-action="open-lab" data-lab-kind="formula" data-lab-raw="${esc(tex.slice(0, 180))}" title="点击展开公式动态演示">${html}</span>`;
    }
    return html;
  }).join('');
}

export function richText(value, opts = {}) {
  const raw = String(value ?? '');
  const interactive = opts.interactive !== undefined ? Boolean(opts.interactive) : isLabAllowed(state);
  if (!raw.includes('```')) return renderInlineText(raw, interactive);
  const blocks = raw.split(/(```[\w+-]*\r?\n[\s\S]*?```)/g);
  return blocks.map((block, index) => {
    if (index % 2 === 0) return renderInlineText(block, interactive);
    const m = block.match(/^```([\w+-]*)\r?\n([\s\S]*?)```$/);
    const body = m ? m[2].replace(/\r?\n$/, '') : block.slice(3, -3);
    if (interactive) {
      return `<div class="code-block-wrap"><button type="button" class="lab-code-btn" data-action="open-lab" data-lab-kind="code" data-lab-raw="${esc(body.slice(0, 180))}" title="点击展开代码动态步进演示">▶ 动态步进演示</button><pre class="code-block"><code>${esc(body)}</code></pre></div>`;
    }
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
