import { ICONS } from './lib/icons.js';
import { themeToggleButton } from './lib/theme.js';
import { deployButtonHtml, openDeployHub, initDeployHubAutoOpen } from './lib/deploy-hub.js';
import { esc, fmtTime, toLocalInput, pct, renderSignificanceHint, hasUnbalancedDollar, staffPreviewRichText } from './staff/helpers.js';
import { renderDraftExerciseEditor, renderNewExerciseForm, renderAiVariantsBox, renderProjectorView } from './staff/panels.js';

const root = document.getElementById('root');
const toastEl = document.getElementById('toast');

const state = {
  user: null,
  demo: false,
  publicDemo: false,
  tab: 'overview',
  course: null,
  courseSub: 'packs',
  reviewFilter: 'needs',
  insightsExercise: null,
  projectorMode: false,
  showNewExercise: false,
  lastValidation: null,
  data: {},
  loginError: '',
  loginUsername: '',
  railOpen: false,
};

const TABS = {
  teacher: [
    { key: 'overview', label: '教学概览' },
    { key: 'course', label: '课程题包' },
    { key: 'review', label: '抽检复核' },
  ],
  assistant: [
    { key: 'pilot', label: '试点登记' },
  ],
  admin: [
    { key: 'overview', label: '教学概览' },
    { key: 'course', label: '课程题包' },
    { key: 'review', label: '抽检复核' },
    { key: 'pilot', label: '试点登记' },
    { key: 'system', label: '系统运维' },
  ],
};

const TAB_ICONS = {
  overview: ICONS.overview,
  course: ICONS.pack,
  review: ICONS.checkCircle,
  pilot: ICONS.users,
  system: ICONS.server,
};

class ApiError extends Error {
  constructor(message, code, status) { super(message); this.code = code; this.status = status; }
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
  if (!res.ok) throw new ApiError(data?.error?.message || `请求失败（${res.status}）`, data?.error?.code, res.status);
  return data;
}

let toastTimer = null;
function toast(message, kind = '') {
  toastEl.textContent = message;
  toastEl.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 3000);
}

function stateBadge(row) {
  const map = { pass: ['badge-ok', '达标'], fail: ['badge-danger', '未达标'], missing: ['badge-warn', '缺测'], pending: ['badge-neutral', '待结案'], excluded: ['badge-neutral', '未分配'] };
  const [cls, label] = map[row.state] || ['badge-neutral', row.state];
  const late = row.late ? '<span class="badge badge-warn" style="margin-left:4px">迟测</span>' : '';
  return `<span class="badge ${cls}">${esc(label)}</span>${late}`;
}

function packStatusBadge(status) {
  const map = { published: ['badge-ok', '已发布'], draft: ['badge-neutral', '草稿'], paused: ['badge-warn', '已暂停'], archived: ['badge-neutral', '历史'] };
  const [cls, label] = map[status] || ['badge-neutral', status];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function sourceBadge(source) {
  if (source === 'ai') return '<span class="badge badge-info">AI 判定</span>';
  if (source === 'mixed') return '<span class="badge badge-info">规则 + AI</span>';
  if (source === 'human') return '<span class="badge badge-ok">人工</span>';
  return '<span class="badge badge-warn">待人工</span>';
}

function verdictBadge2(verdict) {
  if (verdict === 'pass') return '<span class="badge badge-ok">达标</span>';
  if (verdict === 'fail') return '<span class="badge badge-danger">未达标</span>';
  return '<span class="badge badge-neutral">待判定</span>';
}

function sampleTypeLabel(type) { return { correct: '正确', typical_error: '典型错误', insufficient: '信息不足' }[type] || type; }
function sampleResultBadge(result) {
  if (!result || result === '待补录') return '<span class="badge badge-neutral">待补录</span>';
  if (result === '一致') return '<span class="badge badge-ok">一致</span>';
  if (result === '错误接受' || result === '错误否定') return `<span class="badge badge-danger">${esc(result)}</span>`;
  return `<span class="badge badge-warn">${esc(result)}</span>`;
}

function tabsFor(user) { return TABS[user.role] || []; }

async function boot() {
  try {
    const meta = await api('/api/public/meta');
    state.demo = Boolean(meta.demo);
    state.publicDemo = Boolean(meta.publicDemo);
  } catch { state.demo = false; state.publicDemo = false; }
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
    afterLogin();
  } catch {
    renderLogin();
  }
  initDeployHubAutoOpen({ disabled: state.publicDemo });
}

function afterLogin() {
  const tabs = tabsFor(state.user);
  if (!tabs.some((t) => t.key === state.tab)) state.tab = tabs[0]?.key || 'overview';
  renderShell();
  loadTab();
}

/* ---------------- Fullscreen Obsidian Staff Login ---------------- */

function renderLogin() {
  root.innerHTML = `
  <div class="auth-stage">
    <div class="auth-topbar">
      <div class="row tight">
        <span class="brand-gem staff" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 7h14M5 12h9M5 17h14"/></svg>
        </span>
        <strong style="font-size:14.5px">教学控制台</strong>
      </div>
      <div class="row tight">
        ${deployButtonHtml({ hidden: state.publicDemo })}
        ${themeToggleButton()}
        <a class="btn btn-sm btn-ghost" href="/ops.html">运维台</a>
        <a class="btn btn-sm btn-ghost" href="/">← 返回学生端</a>
      </div>
    </div>

    <div class="auth-hero">
      <div class="auth-eyebrow">${state.demo ? '演示模式' : '试点模式'} · Staff Console</div>
      <h1>教学与试点控制台</h1>
      <p>管理题包版本、自动判分抽检、分层分组与匿名导出。</p>
    </div>

    <div class="auth-panel">
      <form id="login-form">
        <label class="field"><span>账号</span><input type="text" id="username" autocomplete="username" required value="${esc(state.loginUsername)}" placeholder="admin / teacher.english / assistant"></label>
        <label class="field"><span>口令</span><input type="password" id="password" autocomplete="current-password" required placeholder="输入账号口令"></label>
        ${state.loginError ? `<p class="notice notice-danger" style="margin-bottom:14px">${esc(state.loginError)}</p>` : ''}
        <button class="btn btn-primary btn-block" type="submit">登录控制台 →</button>
      </form>
      ${state.demo ? `<p class="tiny muted" style="margin-top:14px;text-align:center">演示口令见 <span class="mono">data/demo-credentials.txt</span></p>` : ''}
    </div>
  </div>`;

  document.getElementById('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;
    state.loginUsername = username;
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: { username, password } });
      state.user = data.user;
      state.loginError = '';
      afterLogin();
    } catch (error) {
      state.loginError = state.demo ? `${error.message}（请核对 data/demo-credentials.txt）` : error.message;
      renderLogin();
      document.getElementById('password')?.focus();
    }
  });
}

/* ---------------- Staff Workspace Shell ---------------- */

function renderShell() {
  const tabs = tabsFor(state.user);
  const currentTab = tabs.find((t) => t.key === state.tab);
  root.innerHTML = `
  <div class="workspace ${state.railOpen ? 'rail-open' : ''}">
    <div class="rail-backdrop" data-action="close-rail"></div>
    <aside class="rail">
      <div class="rail-brand">
        <span class="brand-gem staff" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 7h14M5 12h9M5 17h14"/></svg>
        </span>
        <div>
          <strong>教学控制台</strong>
          <span>Paper &amp; Ink</span>
        </div>
      </div>

      <div class="rail-section">导航</div>
      <nav class="rail-nav">
        ${tabs.map((t) => `
          <button class="nav-item ${state.tab === t.key ? 'active' : ''}" data-tab="${t.key}">
            ${TAB_ICONS[t.key] || ''}<span>${esc(t.label)}</span>
          </button>`).join('')}
      </nav>

      <div class="rail-spacer"></div>

      ${state.demo ? '<div class="rail-demo"><strong>演示模式</strong>当前名单与统计为开发验证数据。</div>' : ''}

      <div class="rail-footer">
        <div class="identity-box">
          <span class="identity-dot"></span>
          <div class="grow" style="min-width:0">
            <div class="id-main">${esc(state.user.displayName)}</div>
            <div class="id-sub mono">${esc(state.user.username)}</div>
          </div>
          <button class="btn btn-sm btn-ghost" data-action="logout">退出</button>
        </div>
        <a class="nav-item" href="/ops.html" style="font-size:12.5px"><span>系统运维台</span><span style="margin-left:auto">→</span></a>
        <a class="nav-item" href="/" style="font-size:12.5px"><span>进入学生端</span><span style="margin-left:auto">→</span></a>
      </div>
    </aside>

    <div class="stage">
      <header class="cmdbar">
        <div class="cmdbar-left">
          <button class="btn btn-sm btn-ghost mobile-menu-btn" data-action="toggle-rail" aria-label="菜单">
            ${ICONS.menu}
          </button>
          <span class="crumb"><span class="curr">${esc(currentTab?.label || '控制台')}</span></span>
        </div>
        <div class="cmdbar-right row tight">
          <div id="cmd-actions" class="row tight"></div>
          ${deployButtonHtml({ hidden: state.publicDemo })}
          ${themeToggleButton()}
        </div>
      </header>
      <main class="canvas" id="panel"><div class="empty">正在加载…</div></main>
    </div>
  </div>`;
}

function panel(html, cmdActions = '') {
  const el = document.getElementById('panel');
  if (el) el.innerHTML = html;
  const act = document.getElementById('cmd-actions');
  if (act) act.innerHTML = cmdActions;
}

function courseSelectHtml(courses, fallback = '') {
  if (!courses || courses.length <= 1) {
    return `<strong style="font-size:16px">${esc(courses?.[0]?.course?.name || courses?.[0]?.name || fallback)}</strong>`;
  }
  return `
    <select id="staff-course-select" aria-label="选择课程" style="width:auto;min-width:220px;max-width:340px">
      ${courses.map((c) => {
        const code = c.course ? c.course.code : c.code;
        const name = c.course ? c.course.name : c.name;
        return `<option value="${esc(code)}" ${state.course === code ? 'selected' : ''}>${esc(name)}</option>`;
      }).join('')}
    </select>`;
}

/* ---------------- Tab Loaders ---------------- */

async function loadTab() {
  panel('<div class="empty">正在加载…</div>');
  try {
    if (state.tab === 'overview') await loadOverview();
    else if (state.tab === 'course') await loadCourse();
    else if (state.tab === 'review') await loadReview();
    else if (state.tab === 'pilot') await loadPilot();
    else if (state.tab === 'system') await loadSystem();
  } catch (error) {
    panel(`<div class="panel"><p class="notice notice-danger">${esc(error.message)}</p></div>`);
  }
}

async function loadOverview() {
  const data = await api('/api/teacher/overview');
  state.data.overview = data;
  if (!state.course && data.courses[0]) state.course = data.courses[0].course.code;

  const totalCourses = data.courses.length;
  const totalMissing = data.courses.reduce((sum, c) => sum + (c.groups?.coach?.missing || 0) + (c.groups?.commentary?.missing || 0), 0);
  const totalPending = data.courses.reduce((sum, c) => sum + (c.groups?.coach?.pending || 0) + (c.groups?.commentary?.pending || 0), 0);
  const samplesDone = data.courses.reduce((sum, c) => sum + (c.samples?.done || 0), 0);
  const samplesTotal = data.courses.reduce((sum, c) => sum + (c.samples?.total || 0), 0);

  panel(`
    <div class="page-header">
      <div><h1>教学概览</h1><p>共 ${totalCourses} 门课程 · 点击任意卡片进入题包管理与发布向导</p></div>
      <div class="row">
        <button class="btn btn-sm" data-tab="review">自动判分与抽检 →</button>
      </div>
    </div>
    <div class="metric-grid" style="margin-bottom:18px">
      <div class="metric-card"><div class="label">管理课程</div><div class="val">${totalCourses}</div><div class="tiny muted">已接入多学科题包</div></div>
      <div class="metric-card"><div class="label">复测待结案</div><div class="val ${totalPending ? 'warn-text' : ''}">${totalPending}</div><div class="tiny muted">待评阅或未过 48h</div></div>
      <div class="metric-card"><div class="label">累计缺测</div><div class="val">${totalMissing}</div><div class="tiny muted">超过迟测窗口</div></div>
      <div class="metric-card"><div class="label">质量样例</div><div class="val">${samplesDone}/${samplesTotal}</div><div class="tiny muted">自动化校对进度</div></div>
    </div>
    <div class="bento-grid">
      ${data.courses.map((c) => {
        const g = c.groups;
        const diff = c.diffPoints;
        return `
        <button class="bento-card" data-action="open-course" data-code="${esc(c.course.code)}">
          <div class="row" style="justify-content:space-between;width:100%">
            <span class="mono tiny muted">${c.packVersion ? `v${c.packVersion.versionNo}` : '无题包'}</span>
            ${diff == null ? '<span class="badge badge-neutral">待结案</span>' : diff >= c.gapTarget ? `<span class="badge badge-ok">+${diff.toFixed(1)}pp</span>` : `<span class="badge badge-warn">${diff > 0 ? '+' : ''}${diff.toFixed(1)}pp</span>`}
          </div>
          <h3>${esc(c.course.name)}</h3>
          <div class="row" style="margin-top:12px;gap:16px">
            <div><div class="tiny muted">陪练达标</div><div class="mono" style="font-weight:650">${pct(g.coach.rate)}</div></div>
            <div><div class="tiny muted">讲评达标</div><div class="mono" style="font-weight:650">${pct(g.commentary.rate)}</div></div>
            <div><div class="tiny muted">样例</div><div class="mono" style="font-weight:650">${c.samples.done}/${c.samples.total}</div></div>
          </div>
          ${renderSignificanceHint(c.significance)}
          <div class="bento-foot"><span>缺测 ${g.coach.missing + g.commentary.missing}</span><span class="go">管理 →</span></div>
        </button>`;
      }).join('')}
    </div>`);
}

async function loadCourse() {
  const overview = state.data.overview || (await api('/api/teacher/overview').then((d) => { state.data.overview = d; return d; }));
  const courses = overview.courses;
  if (!state.course && courses[0]) state.course = courses[0].course.code;
  const detail = await api(`/api/teacher/course/${encodeURIComponent(state.course)}`);
  state.data.course = detail;
  if (state.courseSub === 'insights') {
    detail.insights = await api(`/api/teacher/training-insights?course=${encodeURIComponent(state.course)}`);
    if (state.insightsExercise) {
      detail.insightsDrilldown = await api(`/api/teacher/training-insights?course=${encodeURIComponent(state.course)}&exerciseId=${state.insightsExercise}`);
    }
  }
  if (state.courseSub === 'mastery') {
    detail.mastery = await api(`/api/teacher/mastery?course=${encodeURIComponent(state.course)}`);
  }
  if (state.courseSub === 'knowledge') {
    detail.knowledge = await api(`/api/teacher/knowledge?course=${encodeURIComponent(state.course)}`);
  }
  if (state.courseSub === 'exercises') {
    const targetPack = detail.packs.find((p) => p.status === 'draft' || p.status === 'paused')
      || detail.packs.find((p) => p.status === 'published')
      || detail.packs[0];
    if (targetPack) {
      detail.packExercises = await api(`/api/teacher/packs/${targetPack.id}/exercises`);
    } else {
      detail.packExercises = { pack: null, exercises: [], signoff: { signed: 0, total: 0 } };
    }
    detail.aiVariants = await api(`/api/teacher/ai-variants?course=${encodeURIComponent(state.course)}`).then((d) => d.items || []).catch(() => []);
  }
  renderCoursePanel(courses, detail);
}

function renderCoursePanel(courses, detail) {
  const active = detail.packs.find((p) => p.status === 'published') || detail.packs[0] || null;
  const sub = state.courseSub || 'packs';

  let tableHtml = '';
  if (sub === 'packs') {
    const validation = state.lastValidation && detail.packs.some((p) => p.id === state.lastValidation.packId) ? state.lastValidation : null;
    const wip = detail.packs.find((p) => p.status === 'draft' || p.status === 'paused') || null;
    const wipSign = wip?.signoff || { signed: 0, total: 0 };
    const wipGate = wip?.validation || {};
    const step1Done = Boolean(wip);
    const step2Done = Boolean(wip);
    const step3Done = Boolean(wip && wipSign.total > 0 && wipSign.signed >= wipSign.total);
    const step4Done = Boolean(wip && wipGate.ok === true);
    const step4Blocked = Boolean(wip && wipGate.ok === false);
    const wizardHtml = `
      <div class="publish-wizard">
        <div class="panel-head" style="margin-bottom:10px">
          <h3>发布向导${wip ? ` · 当前处理 v${wip.version_no}（${wip.status === 'draft' ? '草稿' : '已暂停'}）` : ' · 当前已全部发布'}</h3>
          ${!wip ? '<button class="btn btn-sm btn-primary" data-action="new-version">新建草稿开始下一版</button>' : '<button class="btn btn-sm" data-action="course-sub" data-sub="exercises">查看/编辑草稿题 →</button>'}
        </div>
        <div class="wizard-steps">
          <div class="wizard-step ${step1Done ? 'is-done' : 'is-active'}">
            <div class="wizard-num">1</div>
            <div class="wizard-body"><strong>新建草稿</strong><div class="tiny muted">${wip ? `v${wip.version_no} 已就绪` : '复制当前版为可编辑草稿'}</div></div>
          </div>
          <div class="wizard-step ${step2Done ? 'is-done' : ''}">
            <div class="wizard-num">2</div>
            <div class="wizard-body"><strong>知识点标注</strong><div class="tiny muted">${wip ? '<button class="btn btn-xs btn-ghost" data-action="course-sub" data-sub="knowledge">去知识点页 →</button>' : '导入 CSV 或手动打标'}</div></div>
          </div>
          <div class="wizard-step ${step3Done ? 'is-done' : (wip ? 'is-active' : '')}">
            <div class="wizard-num">3</div>
            <div class="wizard-body"><strong>逐题签认</strong><div class="tiny muted">${wip ? `${wipSign.signed}/${wipSign.total} 已签认` : '试点模式发布前必做'}</div></div>
            ${wip && !step3Done ? `<button class="btn btn-xs" data-action="signoff" data-id="${wip.id}">一键签认</button>` : ''}
          </div>
          <div class="wizard-step ${step4Done ? 'is-done' : (step4Blocked ? 'is-blocked' : (step3Done ? 'is-active' : ''))}">
            <div class="wizard-num">4</div>
            <div class="wizard-body"><strong>质量门检查</strong><div class="tiny muted">${!wip ? '校验题干/选项/评分项' : step4Done ? '已通过' : step4Blocked ? `阻断：严重 ${wipGate.severe}` : '待运行检查'}</div></div>
            ${wip ? `<button class="btn btn-xs" data-action="validate-pack" data-id="${wip.id}">运行检查</button>` : ''}
          </div>
          <div class="wizard-step ${wip && step3Done && step4Done ? 'is-active' : ''}">
            <div class="wizard-num">5</div>
            <div class="wizard-body"><strong>发布上线</strong><div class="tiny muted">${wip?.status === 'paused' ? '重新签认后可回滚恢复' : '切换为学生可见版本'}</div></div>
            ${wip && wip.status === 'draft' ? `<button class="btn btn-xs btn-primary" data-action="publish" data-id="${wip.id}">发布</button>` : ''}
          </div>
        </div>
      </div>`;
    tableHtml = `
      ${wizardHtml}
      <div class="table-wrap">
        <table>
          <thead><tr><th>版本</th><th>状态</th><th>签认</th><th>质量门</th><th>发布时间</th><th>操作</th></tr></thead>
          <tbody>
            ${detail.packs.map((p) => {
              const signoff = p.signoff || { signed: 0, total: 0 };
              const gate = p.validation || {};
              return `
              <tr>
                <td><strong class="mono">v${p.version_no}</strong>${p.label ? `<div class="tiny muted">${esc(p.label)}</div>` : ''}</td>
                <td>${packStatusBadge(p.status)}</td>
                <td class="small">${p.signed_off_by ? esc(p.signed_off_by) : '<span class="muted">待签认</span>'}
                  <div class="tiny mono muted">有效签认 ${signoff.signed}/${signoff.total}</div></td>
                <td class="small">${gate.ok == null ? '<span class="muted">未检查</span>' : gate.ok ? '<span class="badge badge-ok">通过</span>' : `<span class="badge badge-danger">严重 ${gate.severe}</span>`}
                  <div class="tiny muted">警告 ${gate.warnings || 0}${gate.checkedAt ? ' · ' + fmtTime(gate.checkedAt) : ''}</div></td>
                <td class="small mono">${fmtTime(p.published_at)}</td>
                <td class="nowrap">
                  ${(p.status === 'draft' || p.status === 'paused') && signoff.signed < signoff.total ? `<button class="btn btn-sm" data-action="signoff" data-id="${p.id}">签认全部</button>` : ''}
                  ${p.status === 'draft' || p.status === 'paused' ? `<button class="btn btn-sm" data-action="validate-pack" data-id="${p.id}">质量门</button>` : ''}
                  ${detail.packs.length > 1 ? `<button class="btn btn-sm" data-action="diff-pack" data-id="${p.id}">版本对比</button>` : ''}
                  <a class="btn btn-sm btn-ghost" href="/api/teacher/packs/${p.id}/export" target="_blank" rel="noopener">导出 JSON</a>
                  ${p.status === 'draft' ? `<button class="btn btn-sm btn-primary" data-action="publish" data-id="${p.id}">发布</button>` : ''}
                  ${p.status === 'published' ? `<button class="btn btn-sm" data-action="pause" data-id="${p.id}">暂停</button>` : ''}
                  ${(p.status === 'archived' || p.status === 'paused') ? `<button class="btn btn-sm" data-action="rollback" data-id="${p.id}">回滚</button>` : ''}
                </td>
              </tr>`;
            }).join('') || '<tr><td colspan="6" class="empty">还没有题包版本</td></tr>'}
          </tbody>
        </table>
      </div>
      ${wip && wip.status === 'draft' ? `
      <div class="panel" style="margin-top:14px">
        <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
          <strong>批量导入标准题包 JSON 到草稿 v${wip.version_no}</strong>
          <input type="file" id="pack-import-file" accept=".json,application/json" style="max-width:240px">
          <label class="row tight tiny"><input type="checkbox" id="pack-import-replace"> 同题号覆盖更新</label>
          <button class="btn btn-sm btn-primary" data-action="import-pack-json" data-pack="${wip.id}">导入题目 JSON</button>
        </div>
        <p class="tiny muted" style="margin:6px 0 0">支持导入由本系统「导出 JSON」生成的题包文件；导入后自动重置签认与质量门状态，需重新签认检查再发布。</p>
      </div>` : ''}
      ${state.packDiff && state.packDiff.packId ? `
      <div class="panel" style="margin-top:14px">
        <div class="panel-head">
          <h3>版本差异对比：v${state.packDiff.versionNo} vs 基准 ${state.packDiff.baseVersionNo ? `v${state.packDiff.baseVersionNo}` : '（无历史基准版）'}</h3>
          <button class="btn btn-xs btn-ghost" data-action="close-pack-diff">关闭</button>
        </div>
        <div class="row tight" style="margin-bottom:10px;flex-wrap:wrap">
          <span class="badge badge-ok">新增 ${state.packDiff.added.length} 题</span>
          <span class="badge badge-warn">修改 ${state.packDiff.modified.length} 题</span>
          <span class="badge badge-danger">删除 ${state.packDiff.removed.length} 题</span>
          <span class="badge badge-neutral">未变 ${state.packDiff.unchangedCount} 题</span>
        </div>
        ${state.packDiff.added.length ? `<div class="small" style="margin-bottom:6px"><strong>+ 新增：</strong>${state.packDiff.added.slice(0, 12).map((x) => `${esc(x.code)} ${esc(x.title)}`).join('；')}</div>` : ''}
        ${state.packDiff.modified.length ? `<div class="small" style="margin-bottom:6px"><strong>~ 修改：</strong>${state.packDiff.modified.slice(0, 12).map((x) => {
          const labels = Array.isArray(x.changedLabels) && x.changedLabels.length ? x.changedLabels : (x.changedFields || []);
          const jump = wip && x.exerciseId ? `<button type="button" class="chip chip-btn" data-action="diff-jump-edit" data-id="${x.exerciseId}">${esc(x.code)}（${esc(labels.join('、'))}）→</button>` : `${esc(x.code)}（${esc(labels.join('、'))}）`;
          return jump;
        }).join(' ')}</div>` : ''}
        ${state.packDiff.removed.length ? `<div class="small"><strong>- 删除：</strong>${state.packDiff.removed.slice(0, 12).map((x) => `${esc(x.code)} ${esc(x.title)}`).join('；')}</div>` : ''}
        ${!state.packDiff.added.length && !state.packDiff.modified.length && !state.packDiff.removed.length ? '<div class="tiny muted">当前版本与基准版本内容及知识点标签完全一致。</div>' : ''}
      </div>` : ''}
      ${validation ? `
      <div class="panel" style="margin-top:14px">
        <div class="panel-head"><h3>质量门结果 v${detail.packs.find((p) => p.id === validation.packId)?.version_no ?? ''}</h3>
          <span class="badge ${validation.result.ok ? 'badge-ok' : 'badge-danger'}">${validation.result.ok ? '可发布' : '阻断发布'}</span></div>
        ${(validation.result.severe || []).length ? `<div class="notice notice-danger" style="margin-bottom:10px"><strong>严重问题 ${validation.result.severe.length} 个</strong>${validation.result.severe.map((item) => `<div class="small">• ${esc(item.message)}</div>`).join('')}</div>` : ''}
        ${(validation.result.warnings || []).length ? `<div class="notice notice-warn"><strong>警告 ${validation.result.warnings.length} 个</strong>${validation.result.warnings.slice(0, 12).map((item) => `<div class="small">• ${esc(item.message)}</div>`).join('')}</div>` : ''}
        ${!(validation.result.severe || []).length && !(validation.result.warnings || []).length ? '<div class="empty">没有发现问题。</div>' : ''}
      </div>` : ''}
      ${(() => {
        const rf = detail.retestForms || { forms: [], availableRetests: [] };
        const forms = rf.forms || [];
        const retests = rf.availableRetests || [];
        return `
      <div class="panel" style="margin-top:14px">
        <div class="panel-head">
          <h3>48h 等效复测卷配置（按匿名编号确定性分卷）</h3>
          <span class="tiny muted">共 ${forms.length} 套卷 · 当前已发布复测题 ${retests.length} 道</span>
        </div>
        ${forms.length ? `<div class="stack" style="gap:8px;margin-bottom:12px">${forms.map((f) => `
          <div class="row" style="justify-content:space-between;align-items:center;padding:8px 10px;background:var(--surface-2);border-radius:8px;gap:8px;flex-wrap:wrap">
            <div class="row tight" style="flex-wrap:wrap">
              <strong class="mono">${esc(f.code)}</strong>
              <span class="small">${esc(f.label)}</span>
              ${f.active ? '<span class="badge badge-ok">启用</span>' : '<span class="badge badge-neutral">已停用</span>'}
              <span class="tiny muted">${(f.items || []).map((it) => `${esc(it.code)} ${esc(it.title)}`).join(' · ') || '无题项'}</span>
            </div>
            <button type="button" class="btn btn-xs btn-ghost" data-action="delete-retest-form" data-id="${f.id}" data-code="${esc(f.code)}">删除</button>
          </div>`).join('')}</div>` : '<p class="tiny muted" style="margin:0 0 12px">当前未配置等效分卷（将按默认顺序下发已发布复测题）。</p>'}
        ${retests.length ? `
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
          <input type="text" id="rf-code" placeholder="卷号（如 A / B）" style="width:130px">
          <input type="text" id="rf-label" placeholder="名称（如 A 卷）" style="width:160px">
          <button type="button" class="btn btn-sm btn-primary" data-action="save-retest-form">保存等效卷</button>
        </div>
        <div class="row tight" style="flex-wrap:wrap;gap:10px">
          ${retests.map((ex) => `<label class="row tight tiny"><input type="checkbox" data-rf-ex="${esc(ex.code)}"><span class="mono">${esc(ex.code)}</span> ${esc(ex.title.slice(0, 20))}</label>`).join('')}
        </div>` : '<div class="tiny muted">请先发布包含至少 1 道复测题的题包版本，再配置等效卷。</div>'}
      </div>`;
      })()}`;
  } else if (sub === 'participants') {
    tableHtml = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>编号</th><th>组别</th><th>分层</th><th>应测时点</th><th>状态</th></tr></thead>
          <tbody>
            ${detail.participants.map((p) => `
              <tr>
                <td class="mono">${esc(p.code)}</td>
                <td>${p.group === 'coach' ? '陪练组' : p.group === 'commentary' ? '讲评组' : '<span class="muted">未分组</span>'}</td>
                <td>${esc(p.stratum || '—')}</td>
                <td class="small mono">${fmtTime(p.dueAt)}</td>
                <td>${stateBadge(p)}</td>
              </tr>`).join('') || '<tr><td colspan="5" class="empty">暂无受试者</td></tr>'}
          </tbody>
        </table>
      </div>`;
  } else if (sub === 'insights') {
    const ins = detail.insights || { totals: {}, exercises: [], late: {}, retestWindow: null };
    const totals = ins.totals || {};
    const late = ins.late || {};
    const win = ins.retestWindow;
    const drill = detail.insightsDrilldown || null;
    const fmtDur = (sec) => (sec == null ? '—' : `${Math.floor(sec / 60)} 分 ${String(sec % 60).padStart(2, '0')} 秒`);
    const metricCards = `
      <div class="metric-grid" style="margin:14px 0">
        <div class="metric-card"><div class="label">训练作答</div><div class="val">${totals.attempted ?? 0}</div></div>
        <div class="metric-card"><div class="label">覆盖题目</div><div class="val">${totals.exercises ?? 0}</div></div>
        <div class="metric-card"><div class="label">需要关注</div><div class="val">${totals.needsHelp ?? 0}</div></div>
        <div class="metric-card"><div class="label">复测待判</div><div class="val">${totals.pendingGrading ?? 0}</div></div>
        <div class="metric-card"><div class="label">迟测（通过 / 未通过 / 待评）</div><div class="val" style="font-size:16px">${late.pass ?? 0} / ${late.fail ?? 0} / ${late.pending ?? 0}</div></div>
      </div>`;
    const windowNote = win
      ? `<p class="tiny muted" style="margin-bottom:12px">应测时刻后 ${win.onTimeGraceHours} 小时内算按时；之后至应测后 ${win.lateHours} 小时为迟测窗口（照常判分、单列统计，不进按时达标率分子）。</p>`
      : '';
    if (state.projectorMode) {
      tableHtml = renderProjectorView({ courseName: detail.stats.course.name, courseCode: state.course, ins });
    } else if (drill) {
      tableHtml = `
        ${metricCards}
        <div class="row" style="margin-bottom:12px">
          <button class="btn btn-sm" data-action="insights-back">← 返回题目列表</button>
          <strong class="mono">${esc(drill.exercise.code)}</strong>
          <span>${esc(drill.exercise.title)}</span>
          <span class="badge badge-neutral">${esc(drill.exercise.kind)}</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>编号</th><th>首答判定</th><th>提示</th><th>追问轮次</th><th>耗时</th><th>已订正</th><th>需关注</th><th>最后作答</th></tr></thead>
            <tbody>
              ${drill.rows.map((r) => `
                <tr>
                  <td class="mono">${esc(r.learnerCode)}</td>
                  <td>${r.firstVerdict === 'accept' ? '<span class="badge badge-ok">通过</span>' : r.firstVerdict === 'deny' ? '<span class="badge badge-danger">未通过</span>' : '<span class="badge badge-warn">追问</span>'}</td>
                  <td class="mono">${r.hints}</td>
                  <td class="mono">${r.rounds}</td>
                  <td class="mono tiny">${fmtDur(r.durationSec)}</td>
                  <td>${r.corrected ? '<span class="badge badge-ok">已订正</span>' : '<span class="muted tiny">未订正</span>'}</td>
                  <td>${r.needsHelp ? '<span class="badge badge-warn">需关注</span>' : '—'}</td>
                  <td class="tiny mono muted">${fmtTime(r.lastAt)}</td>
                </tr>`).join('') || '<tr><td colspan="8" class="empty">这道题还没有训练作答</td></tr>'}
            </tbody>
          </table>
        </div>`;
    } else {
      tableHtml = `
        <div class="row" style="justify-content:flex-end;margin-top:10px">
          <button class="btn btn-sm btn-primary" data-action="toggle-projector">🖥️ 课堂 5 分钟投屏讲评</button>
        </div>
        ${metricCards}
        ${windowNote}
        <div class="table-wrap">
          <table>
            <thead><tr><th>题目</th><th>题型</th><th>作答</th><th>首答通过 / 未通过</th><th>提示率</th><th>平均提示</th><th>平均轮次</th><th>平均耗时</th><th>订正率</th><th>需关注</th><th></th></tr></thead>
            <tbody>
              ${ins.exercises.map((item) => `
                <tr>
                  <td><span class="mono tiny muted">${esc(item.code)}</span><div class="small">${esc(item.title)}</div></td>
                  <td class="tiny muted">${esc(item.kind)}</td>
                  <td class="mono">${item.attempted}</td>
                  <td class="mono">${item.firstPass} / ${item.firstDeny}</td>
                  <td class="mono">${pct(item.hintRate)}</td>
                  <td class="mono">${item.avgHints}</td>
                  <td class="mono">${item.avgRounds}</td>
                  <td class="mono tiny">${fmtDur(item.avgDurationSec)}</td>
                  <td class="mono">${pct(item.correctionRate)}</td>
                  <td>${item.needsHelp ? `<span class="badge badge-warn">${item.needsHelp}</span>` : '—'}</td>
                  <td><button class="btn btn-sm" data-action="insights-exercise" data-id="${item.exerciseId}">下钻</button></td>
                </tr>`).join('') || '<tr><td colspan="11" class="empty">这门课还没有训练作答</td></tr>'}
            </tbody>
          </table>
        </div>`;
    }
  } else if (sub === 'mastery') {
    const data = detail.mastery || { kps: [], coverage: { tagged: 0, total: 0, ratio: 0 } };
    tableHtml = `
      <p class="tiny muted" style="margin:14px 0">知识点覆盖率 ${Math.round((data.coverage.ratio || 0) * 1000) / 10}%（${data.coverage.tagged}/${data.coverage.total} 题已标注）。少于 ${data.smallSample || 5} 名学生有证据时不显示百分比，只显示计数。</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>知识点</th><th>有证据学生</th><th>独立证据</th><th>支架证据</th><th>独立均分</th><th>已掌握</th><th>陪练组</th><th>讲评组</th></tr></thead>
          <tbody>
            ${(data.kps || []).map((kp) => `
              <tr>
                <td><strong>${esc(kp.name)}</strong><div class="tiny muted mono">${esc(kp.code)} · ${esc(kp.source)}</div></td>
                <td class="mono">${kp.learners}</td>
                <td class="mono">${kp.independentEvidence}</td>
                <td class="mono">${kp.scaffoldEvidence}</td>
                <td class="mono">${kp.independentAvgPct == null ? '<span class="tiny muted">样本不足</span>' : `${kp.independentAvgPct}%`}</td>
                <td class="mono">${kp.mastered}</td>
                <td class="tiny">${kp.groups.coach.learners} 人 / 掌握 ${kp.groups.coach.mastered}</td>
                <td class="tiny">${kp.groups.commentary.learners} 人 / 掌握 ${kp.groups.commentary.mastered}</td>
              </tr>`).join('') || '<tr><td colspan="8" class="empty">这门课还没有知识点，去「知识点」页签添加</td></tr>'}
          </tbody>
        </table>
      </div>`;
  } else if (sub === 'knowledge') {
    const data = detail.knowledge || { kps: [], exercises: [], coverage: { tagged: 0, total: 0 } };
    const cov = data.coverageDetail || { kpCount: data.kps.length, total: data.coverage.total || 0, tagged: data.coverage.tagged || 0, weighted: 0, fallbackRatio: 0, tagRatio: 0, difficultyRatio: 0, packStatus: '' };
    const pctText = (ratio) => `${Math.round((ratio || 0) * 1000) / 10}%`;
    tableHtml = `
      <div class="metric-grid" style="margin:14px 0">
        <div class="metric-card"><div class="label">知识点</div><div class="val">${cov.kpCount || 0}</div></div>
        <div class="metric-card"><div class="label">标签覆盖</div><div class="val">${cov.tagged}/${cov.total}<small> · ${pctText(cov.tagRatio)}</small></div></div>
        <div class="metric-card"><div class="label">难度覆盖</div><div class="val">${cov.weighted}/${cov.total}<small> · ${pctText(cov.difficultyRatio)}</small></div></div>
        <div class="metric-card"><div class="label">综合练习占比</div><div class="val">${pctText(cov.fallbackRatio)}</div></div>
      </div>
      <div class="panel" style="margin-bottom:14px">
        <div class="row">
          <strong>批量导入 / 导出</strong>
          <a class="btn btn-sm" href="/api/teacher/knowledge/export?course=${encodeURIComponent(state.course)}" target="_blank" rel="noopener">导出当前标签 CSV</a>
          <input type="file" id="kcs-file" accept=".csv,text/csv" style="max-width:240px">
          <label class="row tight tiny"><input type="checkbox" id="kcs-replace"> 覆盖已有标签</label>
          <button class="btn btn-sm btn-primary" data-action="import-kcs">导入 CSV</button>
        </div>
        <p class="tiny muted" style="margin-top:8px">CSV 列：course,exercise_code,kp_code,kp_name,weight(1–5),rubric_key(可选 k/l/m)。只能导入草稿版本；已发布题包请先「新建草稿」。默认只补空缺，勾选覆盖才会重写。</p>
      </div>
      <div class="panel" style="margin:14px 0">
        <div class="row"><strong>新建知识点</strong>
          <input type="text" id="new-kp-name" placeholder="例如：边界与比较符" style="width:240px;min-width:180px">
          <button class="btn btn-sm btn-primary" data-action="add-kp">添加</button>
          <span class="tiny muted" style="margin-left:auto">当前题包 v${esc(cov.versionNo || '')} · ${esc(cov.packStatus || '')} · 已标注 ${data.coverage.tagged}/${data.coverage.total} 题</span>
        </div>
        <div style="margin-top:10px">
          ${data.kps.map((kp) => `
            <div class="kp-manage-row">
              <span class="mono tiny muted" style="width:52px">${esc(kp.code)}</span>
              <input type="text" value="${esc(kp.name)}" data-kp-name="${kp.id}" style="max-width:260px" aria-label="知识点名称">
              <button class="btn btn-sm" data-action="rename-kp" data-id="${kp.id}">改名</button>
              <span class="tiny muted">${kp.exerciseCount} 题 · ${esc(kp.source)}</span>
            </div>`).join('') || '<div class="empty">还没有知识点</div>'}
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>题目</th><th>类型</th><th>知识点标签</th><th>难度(1–5)</th><th></th></tr></thead>
          <tbody>
            ${data.exercises.map((ex) => `
              <tr>
                <td><span class="mono tiny muted">${esc(ex.code)}</span><div class="small">${esc(ex.title)}</div></td>
                <td class="tiny muted">${esc(ex.kind)}${ex.role === 'retest' ? ' · 复测' : ''}</td>
                <td><div class="tag-grid">
                  ${data.kps.map((kp) => `<label><input type="checkbox" data-kp-exercise="${ex.id}" value="${kp.id}" ${ex.kpIds.includes(kp.id) ? 'checked' : ''}>${esc(kp.name)}</label>`).join('')}
                </div></td>
                <td><input type="number" min="1" max="5" step="1" value="${(ex.kpIds.map((id) => ex.weights[id]).find((w) => w >= 1) || '')}" data-kp-weight="${ex.id}" style="width:64px" placeholder="—"></td>
                <td><button class="btn btn-sm btn-primary" data-action="save-kp-tags" data-id="${ex.id}">保存标签</button></td>
              </tr>`).join('') || '<tr><td colspan="5" class="empty">当前题包还没有题目</td></tr>'}
          </tbody>
        </table>
      </div>`;
  } else if (sub === 'exercises') {
    const pe = detail.packExercises || { pack: null, exercises: [], signoff: { signed: 0, total: 0 } };
    const isDraft = pe.pack?.status === 'draft';
    const editing = (pe.exercises || []).find((ex) => ex.id === state.editingExerciseId) || null;
    const editorHtml = renderDraftExerciseEditor({ pe, editing, isDraft });
    const newFormHtml = renderNewExerciseForm({ pe, show: state.showNewExercise });
    const variantsHtml = renderAiVariantsBox(detail.aiVariants || []);
    const exQ = (state.exQuery || '').trim().toLowerCase();
    const exFilter = state.exFilter || 'all';
    const filteredEx = (pe.exercises || []).filter((ex) => {
      if (exFilter === 'unsigned' && ex.signed) return false;
      if (exFilter === 'retest' && ex.role !== 'retest') return false;
      if (exQ && !`${ex.code} ${ex.title} ${ex.kind}`.toLowerCase().includes(exQ)) return false;
      return true;
    });
    tableHtml = `
      ${pe.pack ? `<div class="notice ${isDraft ? 'notice-info' : 'notice-warn'} row" style="justify-content:space-between;margin-bottom:12px;align-items:center">
        <span>当前查看 <strong>v${pe.pack.versionNo}</strong>（${pe.pack.status === 'draft' ? '草稿，可直接编辑与新增' : '非草稿，只读'}）· 已签认 ${pe.signoff.signed}/${pe.signoff.total} 题</span>
        ${isDraft ? `<button class="btn btn-sm btn-primary" data-action="toggle-new-ex">${state.showNewExercise ? '收起新建表单' : '+ 新增草稿题'}</button>` : ''}
      </div>` : ''}
      ${newFormHtml}
      ${editorHtml}
      ${variantsHtml}
      <div class="row" style="justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap">
        <input type="search" id="staff-ex-q" value="${esc(state.exQuery || '')}" placeholder="按题号、标题或题型筛选…" style="max-width:260px">
        <div class="seg-group">
          <button type="button" class="seg-btn ${exFilter === 'all' ? 'active' : ''}" data-action="staff-ex-filter" data-filter="all">全部 (${(pe.exercises || []).length})</button>
          <button type="button" class="seg-btn ${exFilter === 'unsigned' ? 'active' : ''}" data-action="staff-ex-filter" data-filter="unsigned">待签认 (${(pe.exercises || []).filter((e) => !e.signed).length})</button>
          <button type="button" class="seg-btn ${exFilter === 'retest' ? 'active' : ''}" data-action="staff-ex-filter" data-filter="retest">复测题 (${(pe.exercises || []).filter((e) => e.role === 'retest').length})</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>题号</th><th>标题</th><th>角色 / 类型</th><th>签认</th><th>操作</th></tr></thead>
          <tbody>
            ${filteredEx.slice(0, 80).map((ex) => `
              <tr>
                <td class="mono">${esc(ex.code)}</td>
                <td class="small">${esc(ex.title)}</td>
                <td class="tiny muted">${ex.role === 'retest' ? '<span class="badge badge-info">复测</span>' : '训练'} · ${esc(ex.kind)}</td>
                <td>${ex.signed ? '<span class="badge badge-ok">已签认</span>' : '<span class="badge badge-neutral">待签认</span>'}</td>
                <td class="nowrap">
                  <button class="btn btn-sm" data-action="edit-exercise" data-id="${ex.id}">${isDraft ? '编辑' : '查看'}</button>
                  ${isDraft ? `<button class="btn btn-xs btn-ghost" data-action="move-exercise" data-dir="up" data-id="${ex.id}" title="上移顺序">↑</button><button class="btn btn-xs btn-ghost" data-action="move-exercise" data-dir="down" data-id="${ex.id}" title="下移顺序">↓</button>` : ''}
                  ${isDraft ? `<button class="btn btn-sm btn-ghost" data-action="duplicate-exercise" data-id="${ex.id}">克隆</button>` : ''}
                  ${isDraft && !ex.signed ? `<button class="btn btn-sm btn-ghost" data-action="signoff-one" data-pack="${pe.pack.id}" data-id="${ex.id}">签认</button>` : ''}
                  ${isDraft ? `<button class="btn btn-sm btn-ghost" data-action="delete-exercise" data-id="${ex.id}" data-code="${esc(ex.code)}">删除</button>` : ''}
                </td>
              </tr>`).join('') || '<tr><td colspan="5" class="empty">当前筛选下没有匹配的题目</td></tr>'}
          </tbody>
        </table>
      </div>
      ${filteredEx.length > 80 ? `<p class="tiny muted" style="margin-top:8px">仅展示前 80 题（当前匹配 ${filteredEx.length} 题，请用上方搜索框缩小范围）。</p>` : ''}`;
  } else {
    const matchedSamples = detail.samples.filter((s) => s.result === '一致').length;
    tableHtml = `
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px">
        <span class="tiny muted">本课质量样例共 ${detail.samples.length} 条 · 当前一致 ${matchedSamples}/${detail.samples.length} 条</span>
        ${detail.samples.length ? '<button type="button" class="btn btn-sm btn-primary" data-action="run-all-samples">⚡ 一键运行本课全部样例</button>' : ''}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>编号</th><th>类型</th><th>预期 / 实际</th><th>结果</th><th>复核人</th><th>操作</th></tr></thead>
          <tbody>
            ${detail.samples.map((s) => `
              <tr>
                <td class="mono">${esc(s.code)}</td>
                <td>${sampleTypeLabel(s.expected_type)}</td>
                <td class="small mono">${esc(s.expected_verdict || '—')} / ${esc(s.actual_verdict || '—')}</td>
                <td>${sampleResultBadge(s.result)}</td>
                <td class="small">${s.reviewer ? esc(s.reviewer) : '<span class="muted">待复核</span>'}</td>
                <td class="nowrap">
                  <button class="btn btn-sm" data-action="run-sample" data-id="${s.id}">重检</button>
                  <button class="btn btn-sm" data-action="confirm-sample" data-id="${s.id}">已复核</button>
                </td>
              </tr>`).join('') || '<tr><td colspan="6" class="empty">暂无质量样例</td></tr>'}
          </tbody>
        </table>
      </div>`;
  }

  panel(`
    <div class="toolbar">
      <div class="row">
        ${courseSelectHtml(courses, detail.stats.course.name)}
        ${active ? `<span class="tiny muted">当前 ${packStatusBadge(active.status)} <span class="mono">v${active.version_no}</span></span>` : ''}
      </div>
      <div class="seg-group">
        <button class="seg-btn ${sub === 'packs' ? 'active' : ''}" data-action="course-sub" data-sub="packs">题包 (${detail.packs.length})</button>
        <button class="seg-btn ${sub === 'exercises' ? 'active' : ''}" data-action="course-sub" data-sub="exercises">题目与编辑</button>
        <button class="seg-btn ${sub === 'participants' ? 'active' : ''}" data-action="course-sub" data-sub="participants">受试者 (${detail.participants.length})</button>
        <button class="seg-btn ${sub === 'samples' ? 'active' : ''}" data-action="course-sub" data-sub="samples">样例 (${detail.samples.length})</button>
        <button class="seg-btn ${sub === 'insights' ? 'active' : ''}" data-action="course-sub" data-sub="insights">训练卡点</button>
        <button class="seg-btn ${sub === 'mastery' ? 'active' : ''}" data-action="course-sub" data-sub="mastery">掌握度</button>
        <button class="seg-btn ${sub === 'knowledge' ? 'active' : ''}" data-action="course-sub" data-sub="knowledge">知识点</button>
      </div>
    </div>
    ${detail.review?.counts?.blocked > 0 ? `<div class="notice notice-warn" style="margin-bottom:14px">
      <strong>复习题池告急</strong>：有 ${detail.review.counts.blocked} 项学生复习因同知识点无未做新题而被顺延（涉及：${(detail.review.blockedSample || []).slice(0, 4).map((b) => esc(b.kpName)).join('、')}），建议新建草稿补充训练题。
    </div>` : ''}
    ${detail.review ? `<div class="metric-grid" style="margin-bottom:16px">
      <div class="metric-card"><div class="label">复习到期</div><div class="val">${detail.review.counts.due}<small> 项 / ${detail.review.learnersDue} 人</small></div></div>
      <div class="metric-card"><div class="label">近期复习</div><div class="val">${detail.review.counts.upcoming}</div></div>
      <div class="metric-card"><div class="label">暂停 / 等题池</div><div class="val">${detail.review.counts.paused}<small> / ${detail.review.counts.blocked}</small></div></div>
      <div class="metric-card"><div class="label">提醒通道</div><div class="val" style="font-size:14px"><button class="btn btn-sm" data-action="test-notify">自检</button></div></div>
    </div>` : ''}
    ${tableHtml}`,
  `<a class="btn btn-sm" href="/api/teacher/export?course=${encodeURIComponent(state.course)}">导出 CSV</a>
   <button class="btn btn-sm btn-primary" data-action="new-version">新建草稿</button>`);
}

async function loadReview() {
  const overview = state.data.overview || (await api('/api/teacher/overview').then((d) => { state.data.overview = d; return d; }));
  const courses = overview.courses || [];
  if (!state.course && courses[0]) state.course = courses[0].course.code;
  const courseCode = state.course || state.user.courseCode || 'english';
  const data = await api(`/api/teacher/review?course=${encodeURIComponent(courseCode)}`);
  state.data.review = data;
  renderReviewPanel(courses, data);
}

function renderReviewPanel(courses, data) {
  const needs = data.items.filter((i) => i.needsReview);
  const rest = data.items.filter((i) => !i.needsReview);
  const filter = state.reviewFilter || 'needs';
  const shown = filter === 'needs' ? needs : rest.slice(0, 30);

  panel(`
    <div class="toolbar">
      <div class="row">
        ${courseSelectHtml(courses, data.course.name)}
        <span class="tiny muted">共 ${data.stats.total} 份 · 待处理 ${needs.length} · 已复核 ${data.stats.reviewed}</span>
      </div>
      <div class="seg-group">
        <button class="seg-btn ${filter === 'needs' ? 'active' : ''}" data-action="review-filter" data-filter="needs">待我处理 (${needs.length})</button>
        <button class="seg-btn ${filter === 'auto' ? 'active' : ''}" data-action="review-filter" data-filter="auto">已自动判定 (${rest.length})</button>
      </div>
    </div>

    ${shown.length ? `<div class="stack">${shown.map((item) => {
      const rubric = item.rubric || data.rubric;
      const pending = item.verdict === 'pending';
      const reviewed = Boolean(item.reviewedAt);
      return `
      <div class="panel">
        <div class="panel-head">
          <span class="mono tiny muted">${esc(item.blindCode)} · ${fmtTime(item.submittedAt)}</span>
          <div class="row tight">
            ${item.spotCheck ? '<span class="badge badge-warn">抽检</span>' : ''}
            ${sourceBadge(item.source)}
            ${verdictBadge2(item.verdict)}
            ${reviewed ? '<span class="badge badge-ok">已复核</span>' : ''}
          </div>
        </div>
        <div class="material-box mono">${esc(item.body)}</div>
        ${item.explanation ? `<p class="small muted" style="margin-top:8px">临界值解释：${esc(item.explanation)}</p>` : ''}
        ${item.note ? `<p class="tiny muted" style="margin-top:8px">判定依据：${esc(item.note)}</p>` : ''}
        <div class="row" style="margin-top:14px;justify-content:space-between">
          <div>
            ${pending ? `<button class="btn btn-sm" data-action="retry-grade" data-attempt="${item.attemptId}">重跑自动判分</button>` : ''}
            ${!pending && !reviewed ? `<button class="btn btn-sm btn-primary" data-action="quick-confirm" data-attempt="${item.attemptId}">✓ 确认无误</button>` : ''}
          </div>
          <details ${pending ? 'open' : ''} style="flex:1">
            <summary style="cursor:pointer;font-size:12.5px;color:var(--accent-bright);text-align:right">${pending ? '填写评分' : '修改判定'}</summary>
            <form data-review-form data-attempt="${item.attemptId}" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
              ${rubric.map((r) => `
                <div class="row" style="margin-bottom:8px">
                  <span style="width:150px;font-size:13px;color:var(--ink-2)">${esc(r.label)}</span>
                  <label class="row tight"><input type="radio" name="${r.key}" value="1" ${item[r.key] === 1 ? 'checked' : ''}> 通过</label>
                  <label class="row tight"><input type="radio" name="${r.key}" value="0" ${item[r.key] === 0 ? 'checked' : ''}> 未通过</label>
                </div>`).join('')}
              <label class="field" style="margin-top:10px"><span>复核意见</span><input type="text" name="evidence" value="${esc(item.evidence || '')}" placeholder="选填：改判依据"></label>
              <button class="btn btn-sm btn-primary" type="submit" data-mode="override">保存人工判定</button>
            </form>
          </details>
        </div>
      </div>`;
    }).join('')}</div>` : `<div class="panel"><div class="empty">${filter === 'needs' ? '当前没有需要人工处理的复测记录。' : '还没有自动判定的记录。'}</div></div>`}`);
}

async function loadPilot() {
  const overview = await api('/api/assistant/overview');
  const courses = overview.courses;
  if (!state.course || !courses.some((c) => c.code === state.course)) state.course = courses[0]?.code || 'english';
  const detail = await api(`/api/assistant/participants?course=${encodeURIComponent(state.course)}`);
  const rows = detail.participants;
  let todo = null;
  try { todo = await api(`/api/assistant/todo?course=${encodeURIComponent(state.course)}`); } catch { todo = null; }

  panel(`
    <div class="toolbar">
      <div class="row">
        ${courseSelectHtml(courses)}
        <span class="tiny muted">${rows.length} 个编号</span>
      </div>
      <div class="row tight">
        <input type="text" id="seed-input" placeholder="随机种子（留空自动）" style="width:180px">
        <button class="btn btn-sm" data-action="run-grouping">生成分组</button>
        ${detail.grouping && !detail.grouping.locked ? `<button class="btn btn-sm btn-primary" data-action="lock-grouping" data-id="${detail.grouping.id}">确认锁定</button>` : ''}
        ${detail.grouping?.locked ? '<span class="badge badge-ok">已锁定</span>' : ''}
      </div>
    </div>

    ${todo ? `<div class="metric-grid" style="margin-bottom:14px">
      <div class="metric-card"><div class="label">缺测</div><div class="val">${todo.totals.missing}</div></div>
      <div class="metric-card"><div class="label">提前待核</div><div class="val">${todo.totals.earlyPending}</div></div>
      <div class="metric-card"><div class="label">迟测待评</div><div class="val">${todo.totals.latePending}</div></div>
      <div class="metric-card"><div class="label">复习到期</div><div class="val">${todo.totals.reviewDue}<small> 项</small></div></div>
    </div>
    ${todo.items.length ? `<div class="panel" style="margin-bottom:14px">
      <div class="panel-head"><h3>待办清单</h3><span class="tiny muted">只列前 100 条</span></div>
      <div class="issue-list">${todo.items.slice(0, 12).map((item) => `<div class="issue-row" style="cursor:default">
        <span class="badge badge-warn">${esc(item.type === 'missing' ? '缺测' : item.type === 'early_pending' ? '提前待核' : item.type === 'late_pending' ? '迟测待评' : '复习到期')}</span>
        <span class="issue-title">${esc(item.learnerCode ? `${item.learnerCode} · ${item.reason || ''}` : `复习到期 ${item.count} 项 / ${item.learners} 人`)}</span>
        <span class="tiny muted mono">${esc(item.course)}</span>
      </div>`).join('')}</div>
    </div>` : ''}` : ''}

    <div class="panel" style="margin-bottom:14px">
      <div class="row" style="flex-wrap:wrap;gap:8px">
        <input type="text" id="new-code" placeholder="新增编号（如 P-T13）" style="width:180px" ${detail.grouping?.locked ? 'disabled' : ''}>
        <input type="text" id="new-stratum" placeholder="分层 A/B" style="width:120px" ${detail.grouping?.locked ? 'disabled' : ''}>
        <button class="btn btn-sm btn-primary" data-action="add-participant" ${detail.grouping?.locked ? 'disabled title="分组已锁定，禁止新增受试者"' : ''}>新增编号</button>
        <a class="btn btn-sm" href="/api/assistant/participants/export-claims?course=${encodeURIComponent(state.course)}" target="_blank" rel="noopener">📋 导出激活码发放表 (CSV)</a>
        ${detail.grouping ? `<span class="tiny muted mono" style="margin-left:auto">种子 ${esc(detail.grouping.seed)}${detail.grouping.totals ? ` · 陪练 ${detail.grouping.totals.coach} / 讲评 ${detail.grouping.totals.commentary}` : ''}</span>` : ''}
      </div>
      ${!detail.grouping?.locked ? `
      <details style="margin-top:10px">
        <summary class="small" style="cursor:pointer;color:var(--accent-bright)">⚡ 批量粘贴导入受试者名单（自动全局查重并生成 6 位激活码）</summary>
        <div style="margin-top:8px">
          <textarea id="batch-participants-text" rows="3" class="mono" placeholder="每行一条：匿名编号,分层（例如：&#10;P-01,A&#10;P-02,B）" style="width:100%;margin-bottom:8px"></textarea>
          <button type="button" class="btn btn-sm btn-primary" data-action="batch-add-participants">批量生成编号与激活码</button>
        </div>
      </details>` : ''}
    </div>

    <div class="table-wrap">
      <table>
        <thead><tr><th>编号</th><th>激活码</th><th>组别</th><th>练习结束</th><th>应测时点</th><th>实际复测</th><th>缺测原因</th><th></th></tr></thead>
        <tbody>
          ${rows.map((p) => `
            <tr>
              <td class="mono">${esc(p.code)}</td>
              <td class="mono tiny muted">${p.claimCode ? esc(p.claimCode) : '—'}</td>
              <td class="small">${p.group === 'coach' ? '陪练' : p.group === 'commentary' ? '讲评' : '—'}</td>
              <td><input type="datetime-local" value="${toLocalInput(p.trainingEndAt)}" data-session="${p.participantId}" data-field="trainingEndAt" style="min-width:170px"></td>
              <td class="tiny mono muted">${fmtTime(p.dueAt)}</td>
              <td><input type="datetime-local" value="${toLocalInput(p.retestAt)}" data-session="${p.participantId}" data-field="retestAt" style="min-width:170px"></td>
              <td><input type="text" value="${esc(p.missingReason)}" data-session="${p.participantId}" data-field="missingReason" placeholder="缺测原因" style="min-width:130px"></td>
              <td><button class="btn btn-sm" data-action="save-session" data-id="${p.participantId}">保存</button></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`);
}

async function loadSystem() {
  const [system, audit, usage] = await Promise.all([
    api('/api/admin/system'),
    api('/api/admin/audit?limit=30'),
    api('/api/admin/usage?days=7').catch(() => ({ totals: { calls: 0, promptTokens: 0, completionTokens: 0, cost: 0 }, byPurpose: [], byDay: [] })),
  ]);
  panel(`
    <div class="metric-grid" style="margin-bottom:18px">
      <div class="metric-card"><div class="label">运行模式</div><div class="val" style="font-size:18px">${system.mode === 'demo' ? '演示' : '试点'}</div></div>
      <div class="metric-card"><div class="label">模型接口</div><div class="val" style="font-size:15px">${system.model.configured ? esc(system.model.model) : '未配置'}</div></div>
      <div class="metric-card"><div class="label">自动 / 人工判分</div><div class="val">${system.grading.auto}<small> / ${system.grading.human}</small></div></div>
      <div class="metric-card"><div class="label">待人工 / 抽检已核</div><div class="val">${system.grading.pending}<small> / ${system.grading.reviewed}</small></div></div>
      <div class="metric-card"><div class="label">题目总数</div><div class="val">${system.counts.exercises}</div></div>
      <div class="metric-card"><div class="label">复测门槛</div><div class="val">${system.retestDelayHours}<small>h</small></div></div>
    </div>

    <div class="metric-grid" style="margin-bottom:18px">
      <div class="metric-card"><div class="label">AI 调用（7 天）</div><div class="val">${usage.totals.calls}<small> 次 · ${usage.totals.promptTokens + usage.totals.completionTokens} tokens</small></div></div>
      <div class="metric-card"><div class="label">成本估算</div><div class="val">${Number(usage.totals.cost || 0).toFixed(4)}<small> 元</small></div></div>
      <div class="metric-card"><div class="label">迟测复测</div><div class="val">${system.observability?.lateRetests ?? 0}</div></div>
      <div class="metric-card"><div class="label">模型降级次数</div><div class="val">${system.observability?.modelFallbacks ?? 0}</div></div>
      <div class="metric-card"><div class="label">复习到期</div><div class="val">${system.observability?.reviewDue ?? 0}</div></div>
      <div class="metric-card"><div class="label">未读提醒</div><div class="val">${system.observability?.notifUnread ?? 0}</div></div>
    </div>

    <div class="panel">
      <div class="panel-head"><h3>AI 用量（近 7 天，按用途）</h3><span class="tiny muted">单价：输入 ${usage.prices?.inputPerM ?? 0} / 输出 ${usage.prices?.outputPerM ?? 0} 元每百万 token</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>用途</th><th>调用</th><th>输入 token</th><th>输出 token</th><th>成本估算</th></tr></thead>
        <tbody>${(usage.byPurpose || []).map((row) => `<tr><td class="mono tiny">${esc(row.purpose)}</td><td>${row.calls}</td><td class="mono">${row.promptTokens}</td><td class="mono">${row.completionTokens}</td><td class="mono">${Number(row.cost || 0).toFixed(4)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">还没有模型调用记录</td></tr>'}</tbody>
      </table></div>
      <p class="tiny muted" style="margin-top:8px">${esc(usage.note || '只记 token 与用途，不保存 prompt 与作答正文。')}</p>
    </div>

    <div class="panel">
      <div class="panel-head"><h3>最近审计日志</h3><span class="tiny mono muted">${esc(system.dbFile)}</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th></tr></thead>
          <tbody>${audit.audits.map((a) => `<tr><td class="tiny mono muted">${fmtTime(a.at)}</td><td>${esc(a.actorName)}</td><td class="mono tiny">${esc(a.action)}</td><td class="small muted">${esc(a.target)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`,
  `<a class="btn btn-sm" href="/api/admin/export">匿名导出 JSON</a>
   <button class="btn btn-sm" data-action="export-full">完整导出（含正文，写审计）</button>
   <button class="btn btn-sm btn-primary" data-action="backup">立即备份</button>`);
}

function collectDraftEditorChecker(currentEx) {
  if (!currentEx) return { checker: undefined };
  const nextChecker = { ...(currentEx.checker || {}) };
  if (currentEx.kind === 'choice') {
    const optEls = [...document.querySelectorAll('[data-ex-opt]')];
    if (optEls.length) nextChecker.options = optEls.map((inp) => ({ id: inp.dataset.exOpt, text: inp.value.trim() }));
    const ans = document.getElementById('ex-edit-answer')?.value;
    if (ans) nextChecker.answer = ans;
    return { checker: nextChecker };
  }
  if (currentEx.kind === 'numeric') {
    const rawExp = document.getElementById('ex-edit-expected')?.value.trim() ?? '';
    const rawTol = document.getElementById('ex-edit-tolerance')?.value.trim() ?? '';
    if (rawExp === '' || !Number.isFinite(Number(rawExp))) {
      return { error: '请填写合法的十进制标准数值（例如 9.8 或 -0.5）' };
    }
    if (rawTol !== '' && (!Number.isFinite(Number(rawTol)) || Number(rawTol) < 0)) {
      return { error: '容差必须是大于等于 0 的合法数字（例如 0.01）' };
    }
    nextChecker.expected = Number(rawExp);
    nextChecker.tolerance = rawTol === '' ? 0.01 : Number(rawTol);
    nextChecker.unit = document.getElementById('ex-edit-unit')?.value.trim() || '';
    return { checker: nextChecker };
  }
  if (currentEx.kind === 'program') {
    const fieldsEl = document.getElementById('ex-edit-fields');
    if (fieldsEl) {
      nextChecker.fields = fieldsEl.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
    }
    const expEl = document.getElementById('ex-edit-prog-expected');
    if (expEl) nextChecker.expected = expEl.value.trim();
    return { checker: nextChecker };
  }
  return { checker: undefined };
}

/* ---------------- Events ---------------- */

root.addEventListener('click', async (event) => {
  const tabEl = event.target.closest('[data-tab]');
  if (tabEl) { state.tab = tabEl.dataset.tab; state.railOpen = false; renderShell(); await loadTab(); return; }

  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'toggle-rail') {
    state.railOpen = !state.railOpen;
    document.querySelector('.workspace')?.classList.toggle('rail-open', state.railOpen);
    return;
  }
  if (action === 'close-rail') {
    state.railOpen = false;
    document.querySelector('.workspace')?.classList.toggle('rail-open', false);
    return;
  }

  if (action === 'logout') { await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {}); state.user = null; renderLogin(); return; }
  if (action === 'open-course') { state.course = el.dataset.code; state.tab = 'course'; state.courseSub = 'packs'; state.insightsExercise = null; renderShell(); await loadTab(); return; }
  if (action === 'course-sub') {
    state.courseSub = el.dataset.sub;
    state.insightsExercise = null;
    state.editingExerciseId = null;
    if (['insights', 'mastery', 'knowledge', 'exercises'].includes(state.courseSub)) { await loadCourse(); return; }
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'edit-exercise') {
    state.editingExerciseId = Number(el.dataset.id);
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'close-ex-editor') {
    state.editingExerciseId = null;
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'toggle-projector') {
    state.projectorMode = !state.projectorMode;
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'toggle-new-ex') {
    state.showNewExercise = !state.showNewExercise;
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'staff-ex-filter') {
    state.exFilter = el.dataset.filter || 'all';
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'copy-lan-url') {
    const url = el.dataset.url || '';
    if (!url) return;
    navigator.clipboard?.writeText(url).then(() => toast('已复制课堂访问链接')).catch(() => toast(url));
    return;
  }
  if (action === 'move-exercise') {
    const id = Number(el.dataset.id);
    const direction = el.dataset.dir === 'down' ? 'down' : 'up';
    try {
      const d = await api(`/api/teacher/exercises/${id}/move`, { method: 'POST', body: { direction } });
      if (d.moved) {
        toast(direction === 'up' ? '已上移题目顺序' : '已下移题目顺序');
        await loadCourse();
      } else {
        toast(direction === 'up' ? '已是第一题' : '已是最后一题');
      }
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'duplicate-exercise') {
    const id = Number(el.dataset.id);
    try {
      const d = await api(`/api/teacher/exercises/${id}/duplicate`, { method: 'POST', body: {} });
      state.editingExerciseId = d.exercise?.id || null;
      toast(`已克隆生成草稿题 ${d.exercise?.code || ''}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'delete-exercise') {
    const id = Number(el.dataset.id);
    const code = el.dataset.code || `#${id}`;
    if (!window.confirm(`确认从当前草稿包中删除题目 ${code}？此操作不可撤销。`)) return;
    try {
      await api(`/api/teacher/exercises/${id}`, { method: 'DELETE' });
      if (state.editingExerciseId === id) state.editingExerciseId = null;
      toast(`已删除草稿题 ${code}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'create-exercise') {
    const packId = Number(el.dataset.pack);
    const title = document.getElementById('new-ex-title')?.value.trim() || '';
    const question = document.getElementById('new-ex-question')?.value.trim() || '';
    if (!title || !question) { toast('请填写标题和问题', 'error'); return; }
    const payload = {
      code: document.getElementById('new-ex-code')?.value.trim() || '',
      role: document.getElementById('new-ex-role')?.value || 'training',
      kind: document.getElementById('new-ex-kind')?.value || 'choice',
      title,
      material: document.getElementById('new-ex-material')?.value || '',
      question,
      commentary: document.getElementById('new-ex-commentary')?.value || '',
    };
    try {
      const d = await api(`/api/teacher/packs/${packId}/exercises`, { method: 'POST', body: payload });
      state.showNewExercise = false;
      state.editingExerciseId = d.exercise?.id || null;
      toast(`已创建草稿题 ${d.exercise?.code || ''}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'adopt-ai-variant') {
    const exId = Number(el.dataset.id);
    try {
      const d = await api(`/api/teacher/ai-variants/${exId}/adopt`, { method: 'POST', body: {} });
      toast(`已采纳 ${d.code} 并签认至草稿 v${d.draftVersionNo}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'try-exercise') {
    const id = Number(el.dataset.id);
    const currentEx = (state.data.course?.packExercises?.exercises || []).find((x) => x.id === id) || null;
    const body = document.getElementById('ex-try-input')?.value ?? '';
    const outEl = document.getElementById('ex-try-result');
    const override = collectDraftEditorChecker(currentEx);
    if (override.error) {
      toast(override.error, 'error');
      if (outEl) outEl.innerHTML = `<span class="badge badge-danger">参数有误</span> <span class="small">${esc(override.error)}</span>`;
      return;
    }
    const payload = {
      body,
      ...(override.checker ? { checker: override.checker } : {}),
      material: document.getElementById('ex-edit-material')?.value,
      question: document.getElementById('ex-edit-question')?.value,
      requirement: document.getElementById('ex-edit-requirement')?.value,
    };
    try {
      const res = await api(`/api/teacher/exercises/${id}/try`, { method: 'POST', body: payload });
      const badgeCls = res.verdict === 'accept' ? 'badge-ok' : res.verdict === 'deny' ? 'badge-danger' : 'badge-warn';
      const label = res.verdict === 'accept' ? '接受 (accept)' : res.verdict === 'deny' ? '否定 (deny)' : '追问 (ask)';
      const findings = (res.findings || []).length ? res.findings.join('；') : '未发现可核对的差异';
      const saveBtns = body.trim() ? `
        <span style="margin-left:10px;display:inline-flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-xs btn-ghost" data-action="save-try-as-sample" data-id="${id}" data-expected="correct">+ 存为正例样例</button>
          <button type="button" class="btn btn-xs btn-ghost" data-action="save-try-as-sample" data-id="${id}" data-expected="typical_error">+ 存为反例样例</button>
        </span>` : '';
      if (outEl) outEl.innerHTML = `<span class="badge ${badgeCls}">${esc(label)}</span> <span class="small" style="margin-left:6px">${esc(findings)}</span>${saveBtns}`;
    } catch (error) {
      if (outEl) outEl.innerHTML = `<span class="badge badge-danger">试判失败</span> <span class="small">${esc(error.message)}</span>`;
    }
    return;
  }
  if (action === 'save-try-as-sample') {
    const id = Number(el.dataset.id);
    const currentEx = (state.data.course?.packExercises?.exercises || []).find((x) => x.id === id) || null;
    const packId = state.data.course?.packExercises?.pack?.id || null;
    const sampleBody = document.getElementById('ex-try-input')?.value.trim() || '';
    if (!currentEx || !sampleBody) { toast('请先在试判输入框填写样例内容', 'error'); return; }
    const expectedType = el.dataset.expected === 'typical_error' ? 'typical_error' : 'correct';
    const expectedVerdict = expectedType === 'correct' ? 'accept' : 'deny';
    try {
      const d = await api('/api/teacher/samples', {
        method: 'POST',
        body: {
          course: state.course,
          exerciseCode: currentEx.code,
          packVersionId: packId,
          sampleBody,
          expectedType,
          expectedVerdict,
        },
      });
      toast(`已保存质量样例 ${d.sample?.code || ''}（检查结果：${d.result || '已记录'}）`);
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'import-pack-json') {
    const packId = Number(el.dataset.pack);
    const file = document.getElementById('pack-import-file')?.files?.[0];
    if (!file) { toast('请先选择导出的题包 JSON 文件', 'error'); return; }
    const replace = Boolean(document.getElementById('pack-import-replace')?.checked);
    try {
      const parsed = JSON.parse(await file.text());
      const exercises = Array.isArray(parsed?.exercises) ? parsed.exercises : (Array.isArray(parsed) ? parsed : null);
      if (!exercises) { toast('JSON 中缺少 exercises 数组', 'error'); return; }
      const d = await api(`/api/teacher/packs/${packId}/import-exercises`, { method: 'POST', body: { exercises, replace } });
      toast(`导入完成：新增 ${d.added} 题，更新 ${d.updated} 题，跳过 ${d.skipped} 题`);
      await loadCourse();
    } catch (error) { toast(error.message || '导入失败', 'error'); }
    return;
  }
  if (action === 'save-exercise') {
    const id = Number(el.dataset.id);
    const currentEx = (state.data.course?.packExercises?.exercises || []).find((x) => x.id === id) || null;
    const payload = {
      title: document.getElementById('ex-edit-title')?.value ?? '',
      material: document.getElementById('ex-edit-material')?.value ?? '',
      question: document.getElementById('ex-edit-question')?.value ?? '',
      requirement: document.getElementById('ex-edit-requirement')?.value ?? '',
      commentary: document.getElementById('ex-edit-commentary')?.value ?? '',
    };
    if (currentEx) {
      const override = collectDraftEditorChecker(currentEx);
      if (override.error) { toast(override.error, 'error'); return; }
      if (override.checker) payload.checker = override.checker;
      const h1 = document.getElementById('ex-edit-hint1')?.value.trim();
      const h2 = document.getElementById('ex-edit-hint2')?.value.trim();
      if (h1 !== undefined || h2 !== undefined) {
        const prevH = currentEx.hints || {};
        payload.hints = {
          ...prevH,
          level1: typeof prevH.level1 === 'object' && prevH.level1 ? { ...prevH.level1, text: h1 || '' } : { text: h1 || '', question: '看完提示，你打算先改哪一处？' },
          level2: typeof prevH.level2 === 'object' && prevH.level2 ? { ...prevH.level2, text: h2 || '' } : { text: h2 || '', question: '看完提示，你打算先改哪一处？' },
        };
      }
      const rubricEl = document.getElementById('ex-edit-rubric');
      if (rubricEl) {
        const rawRubric = rubricEl.value.trim();
        if (!rawRubric) {
          payload.rubric = { ...(currentEx.rubric || {}), items: [] };
        } else {
          const labels = rawRubric.split(/[,，;；]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3);
          const keys = ['k', 'l', 'm'];
          payload.rubric = { ...(currentEx.rubric || {}), items: labels.map((label, idx) => ({ key: keys[idx], label })) };
        }
      }
    }
    try {
      await api(`/api/teacher/exercises/${id}`, { method: 'PATCH', body: payload });
      toast('题目已保存（签认状态将自动更新）');
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'signoff-one') {
    const packId = Number(el.dataset.pack);
    const exId = Number(el.dataset.id);
    try {
      const d = await api(`/api/teacher/packs/${packId}/signoff`, { method: 'POST', body: { exerciseIds: [exId] } });
      toast(`已签认此题（总计 ${d.signoff?.signed ?? ''}/${d.signoff?.total ?? ''}）`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'insights-exercise') { state.insightsExercise = Number(el.dataset.id); await loadCourse(); return; }
  if (action === 'insights-back') { state.insightsExercise = null; await loadCourse(); return; }
  if (action === 'export-full') {
    const reason = window.prompt('完整导出包含学生作答正文并将记入安全审计日志。\n请输入本次导出的用途说明（至少 4 个字）：');
    if (reason === null) return;
    if (reason.trim().length < 4) {
      toast('完整导出必须填写不少于 4 个字的用途说明', 'error');
      return;
    }
    window.open(`/api/admin/export?full=1&reason=${encodeURIComponent(reason.trim())}`, '_blank', 'noopener');
    toast('已开始完整导出（已记录审计原因）');
    return;
  }
  if (action === 'test-notify') {
    try {
      const d = await api('/api/teacher/notifications/test', { method: 'POST', body: {} });
      const summary = (d.results || []).map((item) => `${item.channel}: ${item.ok ? '可用' : '失败'}`).join(' · ');
      toast(summary || '站内提醒可用');
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'import-kcs') {
    const input = document.getElementById('kcs-file');
    const file = input?.files?.[0];
    if (!file) { toast('请先选择要导入的 CSV 文件', 'error'); return; }
    const replace = Boolean(document.getElementById('kcs-replace')?.checked);
    try {
      const csv = await file.text();
      const d = await api('/api/teacher/knowledge/import', { method: 'POST', body: { course: state.course, csv, replace } });
      const report = d.report || {};
      toast(`导入完成：写入 ${report.tagsWritten ?? 0} 条${report.errors?.length ? `，错误 ${report.errors.length}` : ''}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'add-kp') {
    const name = document.getElementById('new-kp-name')?.value.trim();
    if (!name) { toast('请填写知识点名称', 'error'); return; }
    try {
      await api('/api/teacher/knowledge', { method: 'POST', body: { course: state.course, name } });
      toast('已添加知识点');
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'rename-kp') {
    const id = Number(el.dataset.id);
    const name = document.querySelector(`[data-kp-name="${id}"]`)?.value.trim();
    if (!name) { toast('知识点名称不能为空', 'error'); return; }
    try {
      await api(`/api/teacher/knowledge/${id}`, { method: 'PATCH', body: { name } });
      toast('已改名');
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'save-kp-tags') {
    const exerciseId = Number(el.dataset.id);
    const kpIds = [...document.querySelectorAll(`[data-kp-exercise="${exerciseId}"]:checked`)].map((input) => Number(input.value));
    const weightInput = document.querySelector(`[data-kp-weight="${exerciseId}"]`)?.value.trim() || '';
    const body = { kpIds };
    if (weightInput !== '') {
      const weightRaw = Number(weightInput);
      const weights = {};
      for (const id of kpIds) weights[id] = weightRaw >= 1 && weightRaw <= 5 ? weightRaw : 0;
      body.weights = weights;
    }
    try {
      await api(`/api/teacher/exercises/${exerciseId}/knowledge`, { method: 'PATCH', body });
      toast('标签已保存（已有考点权重与评分项映射已保留）');
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'retry-grade') {
    try {
      const d = await api('/api/teacher/grading/retry', { method: 'POST', body: { attemptId: Number(el.dataset.attempt) } });
      if (d.unchanged) toast(d.reason || '评分已锁定，无需重跑');
      else toast(d.autoGraded?.done ? '重跑完成：已自动判定' : `重跑完成：仍待人工（${d.note || '规则可判部分已更新'}）`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'review-filter') { state.reviewFilter = el.dataset.filter; if (state.data.review && state.data.overview) renderReviewPanel(state.data.overview.courses, state.data.review); return; }

  if (action === 'quick-confirm') {
    try { await api('/api/teacher/review', { method: 'POST', body: { attemptId: Number(el.dataset.attempt), confirm: true } }); toast('已确认无误'); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'new-version') {
    try { const d = await api(`/api/teacher/packs/${encodeURIComponent(state.course)}/new-version`, { method: 'POST', body: {} }); toast(`已新建草稿 v${d.pack.version_no}`); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'signoff') {
    try {
      const d = await api(`/api/teacher/packs/${el.dataset.id}/signoff`, { method: 'POST', body: {} });
      const status = d.signoff || {};
      toast(`已签认 ${status.signed}/${status.total} 题`);
      state.lastValidation = null;
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'validate-pack') {
    const packId = Number(el.dataset.id);
    try {
      const d = await api(`/api/teacher/packs/${packId}/validate`, { method: 'POST', body: {} });
      state.lastValidation = { packId, result: d.validation };
      toast(d.validation.ok ? `质量门通过（警告 ${d.validation.warnings.length}）` : `质量门阻断：严重 ${d.validation.severe.length} 个`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'open-deploy') { openDeployHub(); return; }
  if (action === 'diff-pack') {
    const packId = Number(el.dataset.id);
    try {
      state.packDiff = await api(`/api/teacher/packs/${packId}/diff`);
      if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'close-pack-diff') {
    state.packDiff = null;
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    return;
  }
  if (action === 'diff-jump-edit') {
    const id = Number(el.dataset.id);
    if (!id) return;
    state.courseSub = 'exercises';
    state.editingExerciseId = id;
    await loadCourse();
    return;
  }
  if (action === 'run-all-samples') {
    try {
      const d = await api('/api/teacher/samples/run-all', { method: 'POST', body: { course: state.course } });
      toast(`批量运行完成：共 ${d.total} 条，一致 ${d.matched}，不一致 ${d.mismatched}${d.skipped ? `，跳过 ${d.skipped}` : ''}`, d.mismatched ? 'error' : '');
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'publish' || action === 'pause' || action === 'rollback') {
    if (action !== 'pause' && !window.confirm('确认执行该版本操作？')) return;
    try { await api(`/api/teacher/packs/${el.dataset.id}/${action}`, { method: 'POST', body: {} }); toast('操作完成'); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'run-sample') {
    try { const d = await api(`/api/teacher/samples/${el.dataset.id}/run`, { method: 'POST', body: {} }); toast(`核对结果：${d.result}`); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'confirm-sample') {
    try { await api(`/api/teacher/samples/${el.dataset.id}`, { method: 'PATCH', body: { reviewer: state.user.displayName } }); toast('已记为复核'); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'run-grouping') {
    try { const seed = document.getElementById('seed-input')?.value.trim() || ''; const d = await api('/api/assistant/grouping', { method: 'POST', body: { course: state.course, seed } }); toast(`已生成分组，种子 ${d.run.seed}`); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'lock-grouping') {
    try { await api(`/api/assistant/grouping/${el.dataset.id}/lock`, { method: 'POST', body: { confirmedByTeacher: true } }); toast('分组已锁定'); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'save-retest-form') {
    const code = document.getElementById('rf-code')?.value.trim() || '';
    const label = document.getElementById('rf-label')?.value.trim() || code;
    const exerciseCodes = [...document.querySelectorAll('[data-rf-ex]:checked')].map((inp) => inp.dataset.rfEx).filter(Boolean);
    if (!code) { toast('请填写等效卷号（如 A / B）', 'error'); return; }
    if (!exerciseCodes.length) { toast('请至少勾选 1 道复测题', 'error'); return; }
    try {
      await api('/api/teacher/retest-forms', { method: 'POST', body: { course: state.course, code, label, exerciseCodes, active: true } });
      toast(`已保存等效复测卷 ${code.toUpperCase()}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'delete-retest-form') {
    const id = Number(el.dataset.id);
    const code = el.dataset.code || `#${id}`;
    if (!window.confirm(`确认删除等效复测卷 ${code}？`)) return;
    try {
      await api(`/api/teacher/retest-forms/${id}`, { method: 'DELETE' });
      toast(`已删除等效复测卷 ${code}`);
      await loadCourse();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'batch-add-participants') {
    const text = document.getElementById('batch-participants-text')?.value || '';
    if (!text.trim()) { toast('请先粘贴至少一行受试者编号', 'error'); return; }
    try {
      const d = await api('/api/assistant/participants/batch', { method: 'POST', body: { course: state.course, text } });
      toast(`批量导入完成：新增 ${d.addedCount} 人${d.skippedCount ? `，跳过 ${d.skippedCount} 条` : ''}`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'add-participant') {
    const code = document.getElementById('new-code')?.value.trim();
    const stratum = document.getElementById('new-stratum')?.value.trim();
    if (!code) { toast('请填写匿名编号', 'error'); return; }
    try { const d = await api('/api/assistant/participants', { method: 'POST', body: { course: state.course, code, stratum } }); toast(`已新增 ${code}，激活码 ${d.participant.claimCode}`); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'save-session') {
    const id = el.dataset.id;
    const payload = {};
    for (const input of document.querySelectorAll(`[data-session="${id}"]`)) {
      const value = input.value.trim();
      if (input.dataset.field === 'missingReason') payload.missingReason = value;
      else payload[input.dataset.field] = value ? new Date(value).toISOString() : null;
    }
    try { await api(`/api/assistant/session/${id}`, { method: 'PATCH', body: payload }); toast('已保存'); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'backup') {
    try { const d = await api('/api/admin/backup', { method: 'POST', body: {} }); toast(`已备份：${d.backup.name}`); await loadTab(); }
    catch (error) { toast(error.message, 'error'); }
  }
});

root.addEventListener('change', async (event) => {
  if (event.target.id === 'staff-course-select') { state.course = event.target.value; await loadTab(); }
});

root.addEventListener('input', (event) => {
  if (event.target.id === 'staff-ex-q') {
    state.exQuery = event.target.value;
    const pos = event.target.selectionStart;
    if (state.data.course && state.data.overview) renderCoursePanel(state.data.overview.courses, state.data.course);
    const inp = document.getElementById('staff-ex-q');
    if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch { /* ignore */ } }
    return;
  }
  if (!['ex-edit-title', 'ex-edit-material', 'ex-edit-question', 'ex-edit-requirement', 'ex-edit-commentary'].includes(event.target.id)) return;
  const preview = document.getElementById('ex-live-preview');
  if (!preview) return;
  const title = document.getElementById('ex-edit-title')?.value || '';
  const material = document.getElementById('ex-edit-material')?.value || '';
  const question = document.getElementById('ex-edit-question')?.value || '';
  const commentary = document.getElementById('ex-edit-commentary')?.value || '';
  const unbalanced = hasUnbalancedDollar(`${material}\n${question}\n${commentary}`);
  preview.innerHTML = `
    <div class="row" style="justify-content:space-between;margin-bottom:8px">
      <span class="tiny muted">学生端实时排版预览（支持 $LaTeX$ 公式与代码块）</span>
      ${unbalanced ? '<span class="badge badge-warn">检测到未闭合的 $ 公式符</span>' : '<span class="badge badge-ok">公式语法闭合正常</span>'}
    </div>
    <div style="font-weight:620;margin-bottom:6px">${esc(title)}</div>
    <div class="material-box">${staffPreviewRichText(material)}</div>
    ${question ? `<p class="small" style="margin:8px 0 0">${staffPreviewRichText(question)}</p>` : ''}`;
});

root.addEventListener('submit', async (event) => {
  const form = event.target.closest('[data-review-form]');
  if (!form) return;
  event.preventDefault();
  const attemptId = Number(form.dataset.attempt);
  const currentItem = (state.data.review?.items || []).find((i) => i.attemptId === attemptId);
  const rubric = currentItem?.rubric || state.data.review?.rubric || [];
  const payload = { attemptId };
  for (const input of form.querySelectorAll('input[type="radio"]:checked')) payload[input.name] = Number(input.value);
  for (const r of rubric) {
    if (payload[r.key] === undefined) { toast(`请给出「${r.label}」的判断`, 'error'); return; }
  }
  payload.evidence = form.querySelector('input[name="evidence"]')?.value || '';
  try { await api('/api/teacher/review', { method: 'POST', body: payload }); toast('已保存人工判定'); await loadTab(); }
  catch (error) { toast(error.message, 'error'); }
});

root.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing && event.target?.id === 'ex-try-input') {
    event.preventDefault();
    document.querySelector('[data-action="try-exercise"]')?.click();
  }
});

boot();
