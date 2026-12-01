import { api, esc, toast, fmtTime } from './lib/core.js';

const root = document.getElementById('root');
const state = { user: null, system: null, error: '' };

function renderLogin() {
  root.innerHTML = `
  <div class="auth-stage">
    <div class="auth-panel">
      <div class="auth-brand">
        <span class="brand-gem staff" aria-hidden="true">AI</span>
        <div><strong>系统运维台</strong><span>AI 导师学习系统</span></div>
        <div class="spacer"></div>
        <a class="btn btn-sm btn-ghost" href="/">← 返回学生端</a>
      </div>
      <h1>系统运维登录</h1>
      <p class="auth-lead">仅用于查看 AI 调用账单、Maker-Checker 自动命题验算状态与数据库备份。日常教学全由 AI 老师自主完成。</p>
      ${state.error ? `<div class="notice notice-danger" style="margin-bottom:14px">${esc(state.error)}</div>` : ''}
      <form id="ops-login-form">
        <div class="field"><span>管理员账号</span><input id="ops-user" type="text" value="admin" required></div>
        <div class="field"><span>口令</span><input id="ops-pass" type="password" required></div>
        <button class="btn btn-primary btn-block" type="submit">登录运维台</button>
      </form>
    </div>
  </div>`;
}

function renderDashboard() {
  const s = state.system;
  if (!s) { root.innerHTML = '<div class="empty">正在加载系统指标…</div>'; return; }
  const ai = s.aiUsage?.totals || { calls: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
  const t = s.aiTeacher || { conceptGuides: 0, milestones: 0, generatedAccepted: 0, generatedRejected: 0, recentGenerated: [] };
  const totalGen = t.generatedAccepted + t.generatedRejected;
  const passRate = totalGen ? `${Math.round((t.generatedAccepted / totalGen) * 100)}%` : '—';

  root.innerHTML = `
  <div class="canvas" style="max-width:1100px;margin:0 auto;padding:28px 20px">
    <div class="page-header">
      <div>
        <h1>AI 教学系统 · 极简运维台</h1>
        <p>运行模式：${esc(s.mode)} · 模型：${s.model?.configured ? esc(s.model.model) : '离线规则兜底模式'} · 刷新于 ${fmtTime(s.now)}</p>
      </div>
      <div class="row">
        <button class="btn btn-sm" data-action="ops-refresh">刷新</button>
        <button class="btn btn-sm btn-primary" data-action="ops-backup">立即备份</button>
        <a class="btn btn-sm btn-ghost" href="/">学生端</a>
        <button class="btn btn-sm btn-ghost" data-action="ops-logout">退出</button>
      </div>
    </div>

    <div class="metric-grid" style="margin-bottom:16px">
      <div class="metric-card"><div class="label">7 天 AI 调用</div><div class="val">${ai.calls || 0}</div><div class="tiny muted">Token ${(ai.promptTokens || 0) + (ai.completionTokens || 0)} · 估算 ¥${(ai.cost || 0).toFixed(3)}</div></div>
      <div class="metric-card"><div class="label">AI 自动命题验算率</div><div class="val">${passRate}</div><div class="tiny muted">通过 ${t.generatedAccepted} / 拦截 ${t.generatedRejected}</div></div>
      <div class="metric-card"><div class="label">微讲义 / 自动复测里程碑</div><div class="val">${t.conceptGuides} / ${t.milestones}</div><div class="tiny muted">已缓存知识点讲义与排期</div></div>
      <div class="metric-card"><div class="label">课程 / 题库 / 学员</div><div class="val">${s.counts?.courses || 0} / ${s.counts?.exercises || 0}</div><div class="tiny muted">累计学习者 ${s.counts?.learners || 0} · 作答 ${s.counts?.attempts || 0}</div></div>
    </div>

    <div class="panel" style="margin-bottom:16px">
      <div class="panel-head"><h3>AI 用量按用途分布（近 7 天）</h3><span class="tiny muted">不含学生作答正文</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>用途</th><th>调用次数</th><th>输入 Token</th><th>输出 Token</th><th>平均延迟</th></tr></thead>
        <tbody>
          ${(s.aiUsage?.byPurpose || []).map((row) => `
            <tr>
              <td class="mono">${esc(row.purpose || '未标注')}</td>
              <td class="mono">${row.calls}</td>
              <td class="mono">${row.promptTokens}</td>
              <td class="mono">${row.completionTokens}</td>
              <td class="mono">${Math.round(row.avgLatencyMs || 0)} ms</td>
            </tr>`).join('') || '<tr><td colspan="5" class="empty">近 7 天暂无外部模型调用</td></tr>'}
        </tbody>
      </table></div>
    </div>

    <div class="panel" style="margin-bottom:16px">
      <div class="panel-head"><h3>Maker-Checker 自动命题验算日志</h3><span class="tiny muted">最近 10 条</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>时间</th><th>课程</th><th>结果</th><th>说明</th></tr></thead>
        <tbody>
          ${(t.recentGenerated || []).map((row) => `
            <tr>
              <td class="tiny mono muted">${fmtTime(row.created_at)}</td>
              <td class="mono">${esc(row.course_id)}</td>
              <td>${row.verdict === 'accepted' ? '<span class="badge badge-ok">验算通过</span>' : '<span class="badge badge-warn">已拦截</span>'}</td>
              <td class="small">${esc(row.reason)}</td>
            </tr>`).join('') || '<tr><td colspan="4" class="empty">尚无自动命题记录</td></tr>'}
        </tbody>
      </table></div>
    </div>

    <div class="panel">
      <div class="panel-head"><h3>最近数据库备份（含每日自动备份）</h3><a class="btn btn-sm" href="/api/admin/export">匿名导出 JSON</a></div>
      <div class="table-wrap"><table>
        <thead><tr><th>文件名</th><th>大小</th><th>时间</th></tr></thead>
        <tbody>
          ${(s.backups || []).map((b) => `
            <tr>
              <td class="mono small">${esc(b.name)}</td>
              <td class="mono tiny">${Math.round((b.size || 0) / 1024)} KB</td>
              <td class="tiny mono muted">${fmtTime(b.modifiedAt)}</td>
            </tr>`).join('') || '<tr><td colspan="3" class="empty">暂无备份</td></tr>'}
        </tbody>
      </table></div>
    </div>
  </div>`;
}

async function loadSystem() {
  state.system = await api('/api/admin/system');
  renderDashboard();
}

async function boot() {
  try {
    const me = await api('/api/auth/me');
    if (me.user?.role === 'admin') {
      state.user = me.user;
      await loadSystem();
      return;
    }
  } catch { /* not logged in */ }
  renderLogin();
}

root.addEventListener('submit', async (event) => {
  if (event.target.id !== 'ops-login-form') return;
  event.preventDefault();
  state.error = '';
  try {
    const username = document.getElementById('ops-user')?.value.trim() || '';
    const password = document.getElementById('ops-pass')?.value || '';
    const res = await api('/api/auth/login', { method: 'POST', body: { username, password } });
    if (res.user?.role !== 'admin') { state.error = '运维台仅限管理员账号登录'; renderLogin(); return; }
    state.user = res.user;
    await loadSystem();
  } catch (err) {
    state.error = err.message || '登录失败';
    renderLogin();
  }
});

root.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  if (action === 'ops-refresh') { await loadSystem(); toast('已刷新'); return; }
  if (action === 'ops-backup') {
    try { const d = await api('/api/admin/backup', { method: 'POST', body: {} }); toast(`已备份：${d.backup.name}`); await loadSystem(); }
    catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'ops-logout') {
    await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    state.user = null;
    state.system = null;
    renderLogin();
  }
});

boot();
