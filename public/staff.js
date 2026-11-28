const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const whoEl = document.getElementById('who');
const bannerEl = document.getElementById('banner');

const state = {
  user: null,
  tab: 'overview',
  course: null,
  data: {},
  loginError: '',
  loginUsername: '',
  pending: false,
};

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
  try { data = await res.json(); } catch { /* 非 JSON */ }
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

let toastTimer = null;
function toast(message, kind = '') {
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

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function pct(rate) {
  return rate == null ? '—' : `${(rate * 100).toFixed(1)}%`;
}

function stateBadge(row) {
  const map = {
    pass: ['badge-ok', '达标'],
    fail: ['badge-danger', '未达标'],
    missing: ['badge-warn', '缺测'],
    pending: ['badge-neutral', '待结案'],
    excluded: ['badge-neutral', '未分配'],
  };
  const [cls, label] = map[row.state] || ['badge-neutral', row.state];
  return `<span class="badge ${cls}">${label}</span>`;
}

const TABS = {
  teacher: [
    { key: 'overview', label: '概览' },
    { key: 'course', label: '课程与题包' },
    { key: 'review', label: '复核' },
  ],
  assistant: [
    { key: 'pilot', label: '试点登记' },
  ],
  admin: [
    { key: 'overview', label: '概览' },
    { key: 'course', label: '课程与题包' },
    { key: 'review', label: '复核' },
    { key: 'pilot', label: '试点登记' },
    { key: 'system', label: '系统' },
  ],
};

function tabsFor(user) {
  return TABS[user.role] || [];
}

/* ---------------- 启动 ---------------- */

async function boot() {
  try {
    const meta = await api('/api/public/meta');
    state.mode = meta.mode;
    state.demo = Boolean(meta.demo);
  } catch {
    state.mode = 'unknown';
    state.demo = false;
  }
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
    afterLogin();
  } catch {
    renderLogin();
  }
}

function afterLogin() {
  whoEl.hidden = false;
  whoEl.textContent = `${state.user.displayName}`;
  const tabs = tabsFor(state.user);
  if (!tabs.some((t) => t.key === state.tab)) state.tab = tabs[0]?.key || 'overview';
  renderShell();
  loadTab();
}

function roleLabel(role) {
  return { teacher: '任课教师', assistant: '助教', admin: '管理员' }[role] || role;
}

function renderLogin() {
  whoEl.hidden = true;
  app.innerHTML = `
    <div class="login-shell">
      <div class="card">
        <h1 style="font-size:20px">教师与助教登录</h1>
        <p class="small muted" style="margin-top:6px">账号与口令来自服务端环境变量；初始口令在首次 <span class="mono">npm run seed</span> 后打印，并写入 data/demo-credentials.txt。</p>
        <div class="divider"></div>
        <form id="login-form">
          <label class="field"><span>账号</span><input type="text" id="username" autocomplete="username" required value="${esc(state.loginUsername)}"></label>
          <label class="field"><span>口令</span><input type="password" id="password" autocomplete="current-password" required></label>
          ${state.loginError ? `<p class="notice notice-danger" style="margin-bottom:12px">${esc(state.loginError)}</p>` : ''}
          <button class="btn btn-primary btn-block" type="submit">登录</button>
        </form>
        <div class="divider"></div>
        ${state.demo ? `
        <p class="tiny muted">可用账号：<span class="mono">admin</span> · <span class="mono">teacher.english</span> · <span class="mono">teacher.programming</span> · <span class="mono">assistant</span>。
        口令见项目目录 <span class="mono">data/demo-credentials.txt</span>，每次重建数据会沿用其中已记录的口令。</p>`
        : '<p class="tiny muted">试点模式：不公示账号与口令位置，请向管理员索取。</p>'}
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
      state.loginError = `${error.message}（账号保留在输入框里，请核对 data/demo-credentials.txt 中的口令，注意首尾空格）`;
      renderLogin();
      const passwordInput = document.getElementById('password');
      if (passwordInput) passwordInput.focus();
    }
  });
}

function renderShell() {
  const tabs = tabsFor(state.user);
  app.innerHTML = `
    <div class="tabs">
      ${tabs.map((t) => `<button class="tab ${state.tab === t.key ? 'active' : ''}" data-tab="${t.key}">${t.label}</button>`).join('')}
      <div class="spacer" style="flex:1"></div>
      <button class="tab" data-action="logout" style="color:var(--muted)">退出</button>
    </div>
    <div id="panel"><div class="empty">正在加载…</div></div>`;
  renderBanner();
}

function renderBanner() {
  if (!state.demo) { bannerEl.innerHTML = ''; return; }
  bannerEl.innerHTML = `
    <div class="banner"><div class="wrap">
      <strong>演示模式</strong>
      <span>这里的课程、名单、评分与统计均为开发验证用的演示数据，不代表真实试点结果。</span>
    </div></div>`;
}

function panel(html) {
  const el = document.getElementById('panel');
  if (el) el.innerHTML = html;
}

/* ---------------- 数据加载 ---------------- */

async function loadTab() {
  panel('<div class="empty">正在加载…</div>');
  try {
    if (state.tab === 'overview') await loadOverview();
    else if (state.tab === 'course') await loadCourse();
    else if (state.tab === 'review') await loadReview();
    else if (state.tab === 'pilot') await loadPilot();
    else if (state.tab === 'system') await loadSystem();
  } catch (error) {
    panel(`<div class="card"><p class="notice notice-danger">${esc(error.message)}</p></div>`);
  }
}

async function loadOverview() {
  const data = await api('/api/teacher/overview');
  state.data.overview = data;
  if (!state.course && data.courses[0]) state.course = data.courses[0].course.code;
  panel(data.courses.map(renderCourseSummary).join(''));
}

function renderCourseSummary(course) {
  const g = course.groups;
  const diff = course.diffPoints;
  const diffText = diff == null ? '—' : `${diff > 0 ? '+' : ''}${diff.toFixed(1)} 个百分点`;
  const diffBadge = diff == null
    ? '<span class="badge badge-neutral">待全部结案</span>'
    : diff >= course.gapTarget
      ? '<span class="badge badge-ok">达到参考线</span>'
      : '<span class="badge badge-warn">未到参考线</span>';
  return `
  <div class="card">
    <div class="card-head">
      <div>
        <h2>${esc(course.course.name)}</h2>
        <p class="card-sub">
          ${course.course.status === 'live' ? '<span class="badge badge-info">已上线</span>' : '<span class="badge badge-neutral">待审核</span>'}
          ${course.packVersion ? `题包 v${course.packVersion.versionNo}（${esc(course.packVersion.label)}）` : '尚无题包'}
        </p>
      </div>
      <button class="btn btn-sm" data-action="open-course" data-code="${esc(course.course.code)}">查看课程</button>
    </div>
    <div class="stat-grid">
      <div class="stat"><div class="label">陪练组达标率</div><div class="value">${pct(g.coach.rate)}<small> · ${g.coach.pass}/${g.coach.assigned}</small></div></div>
      <div class="stat"><div class="label">讲评组达标率</div><div class="value">${pct(g.commentary.rate)}<small> · ${g.commentary.pass}/${g.commentary.assigned}</small></div></div>
      <div class="stat"><div class="label">差值（百分点）</div><div class="value">${diff == null ? '—' : (diff > 0 ? '+' : '') + diff.toFixed(1)}<small> · 参考线 ${course.gapTarget}</small></div></div>
      <div class="stat"><div class="label">缺测 / 待结案</div><div class="value">${g.coach.missing + g.commentary.missing}<small> / ${g.coach.pending + g.commentary.pending}</small></div></div>
      <div class="stat"><div class="label">质量样例（自动核对）</div><div class="value">${course.samples.done}<small> / ${course.samples.total}</small></div></div>
    </div>
    <div class="row" style="margin-top:12px">
      ${diffBadge}
      <span class="tiny muted">达标率 = 首次无提示达标人数 ÷ 实际分配人数；缺测计入分母。差值只用于讨论是否扩大样本。</span>
    </div>
  </div>`;
}

async function loadCourse() {
  const overview = state.data.overview || (await api('/api/teacher/overview').then((d) => { state.data.overview = d; return d; }));
  const courses = overview.courses;
  if (!state.course && courses[0]) state.course = courses[0].course.code;
  const course = courses.find((c) => c.course.code === state.course);
  const detail = await api(`/api/teacher/course/${encodeURIComponent(state.course)}`);
  state.data.course = detail;
  panel(`
    ${courseSelector(courses)}
    <div class="card">
      <div class="card-head">
        <div>
          <h2>${esc(detail.stats.course.name)}</h2>
          <p class="card-sub">题包版本、发布状态与质量样例</p>
        </div>
        <button class="btn btn-sm" data-action="new-version">新建草稿版本</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>版本</th><th>状态</th><th>签认</th><th>发布时间</th><th>说明</th><th>操作</th></tr></thead>
          <tbody>
            ${detail.packs.map((p) => `
              <tr>
                <td class="mono">v${p.version_no}</td>
                <td>${packStatusBadge(p.status)}</td>
                <td class="small">${p.signed_off_by ? esc(p.signed_off_by) : '<span class="muted">待签认</span>'}</td>
                <td class="small">${fmtTime(p.published_at)}</td>
                <td class="small muted">${esc(p.note || '')}</td>
                <td class="nowrap">
                  ${p.status !== 'published' && !p.signed_off_by ? `<button class="btn btn-sm" data-action="signoff" data-id="${p.id}">签认</button>` : ''}
                  ${p.status === 'draft' ? `<button class="btn btn-sm btn-primary" data-action="publish" data-id="${p.id}">发布</button>` : ''}
                  ${p.status === 'published' ? `<button class="btn btn-sm" data-action="pause" data-id="${p.id}">暂停</button>` : ''}
                  ${p.status !== 'published' ? `<button class="btn btn-sm" data-action="rollback" data-id="${p.id}">回滚到此版</button>` : ''}
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>受试者与复测状态</h2><span class="card-sub">共 ${detail.participants.length} 个预留编号</span></div>
      <div class="table-wrap">
        <table class="table-nowrap">
          <thead><tr><th>匿名编号</th><th>组别</th><th>分层</th><th>分配</th><th>练习结束</th><th>应测时点</th><th>状态</th></tr></thead>
          <tbody>
            ${detail.participants.map((p) => `
              <tr>
                <td class="mono">${esc(p.code)}</td>
                <td>${p.group === 'coach' ? '陪练组' : p.group === 'commentary' ? '讲评组' : '<span class="muted">未分组</span>'}</td>
                <td>${esc(p.stratum || '—')}</td>
                <td>${p.allocation === 'assigned' ? '已分配' : p.allocation === 'withdrawn' ? '退出' : '未分配'}</td>
                <td class="small">${fmtTime(p.trainingEndAt)}</td>
                <td class="small">${fmtTime(p.dueAt)}</td>
                <td>${stateBadge(p)}</td>
              </tr>`).join('') || '<tr><td colspan="7" class="empty">还没有受试者</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>质量样例</h2><span class="card-sub">每科 20 份，8 正确 / 8 典型错误 / 4 信息不足</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>编号</th><th>类型</th><th>预期</th><th>实际</th><th>核对结果</th><th>复核人</th><th>操作</th></tr></thead>
          <tbody>
            ${detail.samples.map((s) => `
              <tr>
                <td class="mono">${esc(s.code)}</td>
                <td>${sampleTypeLabel(s.expected_type)}</td>
                <td>${esc(s.expected_verdict || '—')}</td>
                <td>${esc(s.actual_verdict || '—')}</td>
                <td>${sampleResultBadge(s.result)}</td>
                <td class="small">${s.reviewer ? esc(s.reviewer) : '<span class="muted">待教师复核</span>'}</td>
                <td class="nowrap">
                  <button class="btn btn-sm" data-action="run-sample" data-id="${s.id}">重新检查</button>
                  <button class="btn btn-sm" data-action="confirm-sample" data-id="${s.id}">记为已复核</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`);
}

function courseSelector(courses) {
  if (courses.length <= 1) return '';
  return `
    <div class="row" style="margin-bottom:14px">
      ${courses.map((c) => `<button class="chip ${state.course === c.course.code ? 'active' : ''}" data-action="switch-course" data-code="${esc(c.course.code)}">${esc(c.course.name)}</button>`).join('')}
    </div>`;
}

function packStatusBadge(status) {
  const map = { published: ['badge-ok', '已发布'], draft: ['badge-neutral', '草稿'], paused: ['badge-warn', '已暂停'], archived: ['badge-neutral', '历史版本'] };
  const [cls, label] = map[status] || ['badge-neutral', status];
  return `<span class="badge ${cls}">${label}</span>`;
}

function sampleTypeLabel(type) {
  return { correct: '正确', typical_error: '典型错误', insufficient: '信息不足' }[type] || type;
}

function sampleResultBadge(result) {
  if (!result || result === '待补录') return '<span class="badge badge-neutral">待补录</span>';
  if (result === '一致') return '<span class="badge badge-ok">一致</span>';
  if (result === '错误接受') return '<span class="badge badge-danger">错误接受</span>';
  if (result === '错误否定') return '<span class="badge badge-danger">错误否定</span>';
  if (result === '类型待核') return '<span class="badge badge-warn">类型待核</span>';
  return '<span class="badge badge-warn">追问不符</span>';
}

async function loadReview() {
  const courseCode = state.course || state.user.courseCode || 'english';
  const data = await api(`/api/teacher/review?course=${encodeURIComponent(courseCode)}`);
  state.data.review = data;
  const needs = data.items.filter((i) => i.needsReview);
  const rest = data.items.filter((i) => !i.needsReview);
  panel(`
    <div class="card">
      <div class="card-head">
        <div>
          <h2>自动判分与抽检 · ${esc(data.course.name)}</h2>
          <p class="card-sub">复测作答由系统按评分标准自动判定；随机抽 10% 请老师复核，抽检结果用来校准判分，不必每份都看。</p>
        </div>
      </div>
      <div class="stat-grid">
        <div class="stat"><div class="label">复测总数</div><div class="value">${data.stats.total}</div></div>
        <div class="stat"><div class="label">自动判定</div><div class="value">${data.stats.auto}</div></div>
        <div class="stat"><div class="label">待人工</div><div class="value">${data.stats.pending}</div></div>
        <div class="stat"><div class="label">抽检 / 已复核</div><div class="value">${data.stats.spotCheck}<small> / ${data.stats.reviewed}</small></div></div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>需要人工处理</h2><span class="card-sub">${needs.length} 条</span></div>
      ${needs.length ? `<div class="stack">${needs.map((item) => renderReviewItem(item, data.rubric)).join('')}</div>` : '<div class="empty">没有需要人工处理的记录</div>'}
    </div>
    <div class="card">
      <div class="card-head"><h2>已自动判定</h2><span class="card-sub">${rest.length} 条</span></div>
      ${rest.length ? `<div class="stack">${rest.slice(0, 40).map((item) => renderReviewItem(item, data.rubric)).join('')}</div>` : '<div class="empty">还没有自动判定的记录</div>'}
    </div>`);
}

function sourceBadge(source) {
  if (source === 'ai') return '<span class="badge badge-info">AI 判定</span>';
  if (source === 'mixed') return '<span class="badge badge-info">规则 + AI</span>';
  if (source === 'human') return '<span class="badge badge-ok">人工判定</span>';
  return '<span class="badge badge-warn">待人工</span>';
}

function verdictBadge2(verdict) {
  if (verdict === 'pass') return '<span class="badge badge-ok">达标</span>';
  if (verdict === 'fail') return '<span class="badge badge-danger">未达标</span>';
  return '<span class="badge badge-neutral">待判定</span>';
}

function renderReviewItem(item, rubric) {
  const pending = item.verdict === 'pending';
  const locked = Boolean(item.reviewedAt);
  return `
  <div class="card" style="box-shadow:none">
    <div class="card-head">
      <div style="min-width:0">
        <span class="mono tiny muted">${esc(item.blindCode)} · ${fmtTime(item.submittedAt)}</span>
        <div class="material mono" style="margin-top:8px">${esc(item.body)}</div>
        ${item.explanation ? `<p class="small muted" style="margin-top:8px">临界值解释：${esc(item.explanation)}</p>` : ''}
      </div>
      <div class="nowrap">
        ${sourceBadge(item.source)}
        ${item.spotCheck ? '<span class="badge badge-warn">抽检</span>' : ''}
        ${item.reviewedAt ? '<span class="badge badge-ok">已复核</span>' : ''}
        ${verdictBadge2(item.verdict)}
      </div>
    </div>
    ${item.note ? `<p class="tiny muted" style="margin-bottom:10px">依据：${esc(item.note)}</p>` : ''}
    <details ${pending ? 'open' : ''}>
      <summary>${pending ? '给出判定' : '查看/修改判定'}</summary>
      <form data-review-form data-attempt="${item.attemptId}" style="margin-top:12px">
        ${rubric.map((r) => `
          <div class="row" style="margin-bottom:10px">
            <span style="width:130px;font-size:13px;color:var(--ink-2)">${esc(r.label)}</span>
            <label class="row tight"><input type="radio" name="${r.key}" value="1" ${item[r.key] === 1 ? 'checked' : ''}> 通过</label>
            <label class="row tight"><input type="radio" name="${r.key}" value="0" ${item[r.key] === 0 ? 'checked' : ''}> 未通过</label>
          </div>`).join('')}
        <label class="field"><span>复核意见</span><input type="text" name="evidence" value="${esc(item.evidence || '')}" placeholder="例如：数据引用正确，结论范围没有超出调查"></label>
        <div class="row">
          ${!pending && !locked ? '<button class="btn btn-sm btn-primary" type="submit" data-mode="confirm">确认判定无误</button>' : ''}
          <button class="btn btn-sm" type="submit" data-mode="override">保存人工判定</button>
        </div>
      </form>
    </details>
  </div>`;
}

async function loadPilot() {
  const overview = await api('/api/assistant/overview');
  const courses = overview.courses;
  if (!state.course || !courses.some((c) => c.code === state.course)) state.course = courses[0]?.code || 'english';
  const detail = await api(`/api/assistant/participants?course=${encodeURIComponent(state.course)}`);
  state.data.pilot = { overview, detail };
  const rows = detail.participants;
  panel(`
    <div class="row" style="margin-bottom:14px">
      ${courses.map((c) => `<button class="chip ${state.course === c.code ? 'active' : ''}" data-course="${esc(c.code)}">${esc(c.name)}</button>`).join('')}
    </div>
    <div class="card">
      <div class="card-head">
        <div>
          <h2>分层随机分组</h2>
          <p class="card-sub">层内随机、组间平衡；记录随机种子，老师确认后才锁定。</p>
        </div>
      </div>
      <div class="row">
        <input type="text" id="seed-input" placeholder="随机种子（留空自动生成）" style="max-width:240px">
        <button class="btn" data-action="run-grouping">生成分组</button>
        ${detail.grouping && !detail.grouping.locked ? `<button class="btn btn-primary" data-action="lock-grouping" data-id="${detail.grouping.id}">确认并锁定</button>` : ''}
        ${detail.grouping?.locked ? '<span class="badge badge-ok">已锁定</span>' : ''}
      </div>
      ${detail.grouping ? `<p class="small muted" style="margin-top:10px">当前记录：种子 <span class="mono">${esc(detail.grouping.seed)}</span>（${fmtTime(detail.grouping.createdAt)}）${detail.grouping.totals ? ` · 陪练 ${detail.grouping.totals.coach} / 讲评 ${detail.grouping.totals.commentary}` : ''}</p>` : '<p class="small muted" style="margin-top:10px">还没有生成过分组。</p>'}
    </div>

    <div class="card">
      <div class="card-head"><h2>受试者登记</h2><span class="card-sub">共 ${rows.length} 个编号</span></div>
      <div class="row" style="margin-bottom:12px">
        <input type="text" id="new-code" placeholder="新的匿名编号，例如 P-T13" style="max-width:200px">
        <input type="text" id="new-stratum" placeholder="前测分层 A/B" style="max-width:140px">
        <button class="btn btn-sm" data-action="add-participant">新增编号</button>
      </div>
      <div class="table-wrap">
        <table class="table-nowrap">
          <thead><tr><th>编号</th><th>激活码</th><th>组别</th><th>分层</th><th>分配</th><th>练习结束</th><th>应测时点</th><th>实际复测</th><th>缺测原因</th><th>操作</th></tr></thead>
          <tbody>
            ${rows.map((p) => `
              <tr>
                <td class="mono">${esc(p.code)}</td>
                <td class="mono tiny">${p.claimCode ? esc(p.claimCode) : '<span class="muted">—</span>'}</td>
                <td>${p.group === 'coach' ? '陪练组' : p.group === 'commentary' ? '讲评组' : '<span class="muted">未分组</span>'}</td>
                <td>${esc(p.stratum || '—')}</td>
                <td>${p.allocation === 'assigned' ? '已分配' : p.allocation === 'withdrawn' ? '退出' : '未分配'}</td>
                <td><input type="datetime-local" value="${toLocalInput(p.trainingEndAt)}" data-session="${p.participantId}" data-field="trainingEndAt" style="min-width:180px"></td>
                <td class="small">${fmtTime(p.dueAt)}</td>
                <td><input type="datetime-local" value="${toLocalInput(p.retestAt)}" data-session="${p.participantId}" data-field="retestAt" style="min-width:180px"></td>
                <td><input type="text" value="${esc(p.missingReason)}" data-session="${p.participantId}" data-field="missingReason" placeholder="如缺测，写原因" style="min-width:160px"></td>
                <td class="nowrap">
                  <button class="btn btn-sm" data-action="save-session" data-id="${p.participantId}">保存</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`);
}

async function loadSystem() {
  const [system, audit] = await Promise.all([api('/api/admin/system'), api('/api/admin/audit?limit=30')]);
  state.data.system = system;
  panel(`
    <div class="card">
      <div class="card-head"><h2>运行状态</h2><button class="btn btn-sm btn-primary" data-action="backup">立即备份</button></div>
      <div class="stat-grid">
        <div class="stat"><div class="label">运行模式</div><div class="value" style="font-size:18px">${system.mode === 'demo' ? '演示' : '试点'}</div></div>
        <div class="stat"><div class="label">初始化时间</div><div class="value" style="font-size:14px">${fmtTime(system.seededAt)}</div></div>
        <div class="stat"><div class="label">复测门槛</div><div class="value">${system.retestDelayHours}<small> 小时</small></div></div>
        <div class="stat"><div class="label">扩样参考线</div><div class="value">${system.passGapPoints}<small> 百分点</small></div></div>
        <div class="stat"><div class="label">模型接口</div><div class="value" style="font-size:15px">${system.model.configured ? esc(system.model.model) : '未配置（判分转人工）'}</div></div>
        <div class="stat"><div class="label">自动判定 / 人工</div><div class="value">${system.grading.auto}<small> / ${system.grading.human}</small></div></div>
        <div class="stat"><div class="label">待人工 / 抽检</div><div class="value">${system.grading.pending}<small> / ${system.grading.spotCheck}（已复核 ${system.grading.reviewed}）</small></div></div>
      </div>
      <p class="small muted" style="margin-top:12px">数据库：<span class="mono">${esc(system.dbFile)}</span></p>
      <div class="table-wrap" style="margin-top:12px">
        <table>
          <thead><tr><th>表</th><th>行数</th></tr></thead>
          <tbody>${Object.entries(system.counts).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${v}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>最近操作</h2><a class="btn btn-sm" href="/api/admin/export">匿名导出 JSON</a></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th></tr></thead>
          <tbody>${audit.audits.map((a) => `<tr><td class="small">${fmtTime(a.at)}</td><td>${esc(a.actorName)}</td><td class="mono small">${esc(a.action)}</td><td class="small">${esc(a.target)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`);
}

/* ---------------- 事件 ---------------- */

app.addEventListener('click', async (event) => {
  const tabEl = event.target.closest('[data-tab]');
  if (tabEl) {
    state.tab = tabEl.dataset.tab;
    renderShell();
    await loadTab();
    return;
  }
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) {
    const chip = event.target.closest('[data-course]');
    if (chip) {
      state.course = chip.dataset.course;
      await loadTab();
    }
    return;
  }
  const action = actionEl.dataset.action;

  if (action === 'logout') {
    await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    state.user = null;
    renderLogin();
    return;
  }
  if (action === 'open-course') {
    state.course = actionEl.dataset.code;
    state.tab = 'course';
    renderShell();
    await loadTab();
    return;
  }
  if (action === 'switch-course') {
    state.course = actionEl.dataset.code;
    await loadTab();
    return;
  }
  if (action === 'new-version') {
    try {
      const data = await api(`/api/teacher/packs/${encodeURIComponent(state.course)}/new-version`, { method: 'POST', body: {} });
      toast(`已新建草稿 v${data.pack.version_no}`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'signoff') {
    try {
      await api(`/api/teacher/packs/${actionEl.dataset.id}/signoff`, { method: 'POST', body: {} });
      toast('已签认');
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'publish' || action === 'pause' || action === 'rollback') {
    if (action !== 'pause' && !window.confirm('发布后该版本不可修改，历史记录将指向这一版。确认发布？')) return;
    try {
      await api(`/api/teacher/packs/${actionEl.dataset.id}/${action}`, { method: 'POST', body: {} });
      toast('操作完成');
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'run-sample') {
    try {
      const data = await api(`/api/teacher/samples/${actionEl.dataset.id}/run`, { method: 'POST', body: {} });
      toast(`核对结果：${data.result}`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'confirm-sample') {
    try {
      await api(`/api/teacher/samples/${actionEl.dataset.id}`, { method: 'PATCH', body: { reviewer: state.user.displayName } });
      toast('已记为复核');
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'run-grouping') {
    try {
      const seed = document.getElementById('seed-input')?.value.trim() || '';
      const data = await api('/api/assistant/grouping', { method: 'POST', body: { course: state.course, seed } });
      toast(`已生成分组，种子 ${data.run.seed}`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'lock-grouping') {
    try {
      await api(`/api/assistant/grouping/${actionEl.dataset.id}/lock`, { method: 'POST', body: { confirmedByTeacher: true } });
      toast('分组已锁定');
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'add-participant') {
    const code = document.getElementById('new-code')?.value.trim();
    const stratum = document.getElementById('new-stratum')?.value.trim();
    if (!code) { toast('请填写匿名编号', 'error'); return; }
    try {
      const data = await api('/api/assistant/participants', { method: 'POST', body: { course: state.course, code, stratum } });
      toast(`已新增 ${code}，激活码 ${data.participant.claimCode}`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'save-session') {
    const id = actionEl.dataset.id;
    const payload = {};
    for (const input of document.querySelectorAll(`[data-session="${id}"]`)) {
      const value = input.value.trim();
      payload[input.dataset.field] = value ? new Date(value).toISOString() : null;
      if (input.dataset.field === 'missingReason') payload[input.dataset.field] = value;
    }
    try {
      await api(`/api/assistant/session/${id}`, { method: 'PATCH', body: payload });
      toast('已保存');
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
  if (action === 'backup') {
    try {
      const data = await api('/api/admin/backup', { method: 'POST', body: {} });
      toast(`已备份：${data.backup.name}`);
      await loadTab();
    } catch (error) { toast(error.message, 'error'); }
    return;
  }
});

app.addEventListener('submit', async (event) => {
  const reviewForm = event.target.closest('[data-review-form]');
  if (!reviewForm) return;
  event.preventDefault();
  const attemptId = Number(reviewForm.dataset.attempt);
  const mode = event.submitter?.dataset.mode || 'override';
  const rubric = state.data.review?.rubric || [];
  const payload = { attemptId };

  if (mode === 'confirm') {
    payload.confirm = true;
    payload.note = reviewForm.querySelector('input[name="evidence"]')?.value || '';
  } else {
    for (const input of reviewForm.querySelectorAll('input[type="radio"]:checked')) {
      payload[input.name] = Number(input.value);
    }
    for (const r of rubric) {
      if (payload[r.key] === undefined) {
        toast(`请先给出「${r.label}」的判断`, 'error');
        return;
      }
    }
    payload.evidence = reviewForm.querySelector('input[name="evidence"]')?.value || '';
  }

  try {
    await api('/api/teacher/review', { method: 'POST', body: payload });
    toast(mode === 'confirm' ? '已确认判定无误' : '已保存人工判定');
    await loadTab();
  } catch (error) { toast(error.message, 'error'); }
});

boot();
