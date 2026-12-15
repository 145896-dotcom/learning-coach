import { api, esc, toast, fmtTime } from './lib/http-client.js';
import { ICONS } from './lib/icons.js';
import { themeToggleButton } from './lib/theme.js';
import { qrSvgHtml } from './lib/qr-svg.js';
import { deployButtonHtml, openDeployHub, initDeployHubAutoOpen } from './lib/deploy-hub.js';

const root = document.getElementById('root');
const state = { user: null, system: null, audits: [], auditQuery: '', error: '', publicDemo: false };

function renderSparkline(values) {
  const pts = values.length ? values : [0, 0, 0, 0, 0, 0, 0];
  const max = Math.max(1, ...pts);
  const w = 260;
  const h = 50;
  const step = pts.length > 1 ? w / (pts.length - 1) : w;
  const coords = pts.map((v, i) => [Math.round(i * step), Math.round(h - 6 - (v / max) * (h - 14))]);
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
  const area = `${line} L${coords[coords.length - 1][0]} ${h} L0 ${h} Z`;
  return `
  <svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="opsSparkFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path d="${area}" fill="url(#opsSparkFill)"/>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    ${coords.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.5" fill="var(--accent)"/>`).join('')}
  </svg>`;
}

function renderLogin() {
  root.innerHTML = `
  <div class="auth-stage">
    <div class="auth-topbar">
      <div class="row tight">
        <span class="brand-gem" aria-hidden="true">${ICONS.cpu}</span>
        <strong style="font-size:14.5px">系统运维台</strong>
      </div>
      <div class="row tight">
        ${deployButtonHtml({ hidden: state.publicDemo })}
        ${themeToggleButton()}
        <a class="btn btn-sm btn-ghost" href="/staff.html">教学端</a>
        <a class="btn btn-sm btn-ghost" href="/">返回学生端</a>
      </div>
    </div>

    <div class="auth-hero">
      <div class="auth-eyebrow">Paper &amp; Ink · Operations</div>
      <h1>AI 教学系统运维台</h1>
      <p>查看 7 天 AI 调用账单、Maker-Checker 自动命题验算状态与数据库备份。</p>
    </div>

    <div class="auth-panel">
      ${state.error ? `<div class="notice notice-danger" style="margin-bottom:14px">${esc(state.error)}</div>` : ''}
      <form id="ops-login-form">
        <div class="field"><span>管理员账号</span><input id="ops-user" type="text" value="admin" required></div>
        <div class="field"><span>口令</span><input id="ops-pass" type="password" required placeholder="输入管理员口令"></div>
        <button class="btn btn-primary btn-block" type="submit">登录运维台 →</button>
      </form>
    </div>
  </div>`;
}

function renderDashboard() {
  const s = state.system;
  if (!s) { root.innerHTML = '<div class="empty">正在加载系统指标…</div>'; return; }
  const ai = s.aiUsage?.totals || { calls: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
  const byPurpose = s.aiUsage?.byPurpose || [];
  const t = s.aiTeacher || { conceptGuides: 0, milestones: 0, generatedAccepted: 0, generatedRejected: 0, recentGenerated: [] };
  const totalGen = t.generatedAccepted + t.generatedRejected;
  const passNum = totalGen ? Math.round((t.generatedAccepted / totalGen) * 100) : null;
  const passRate = passNum != null ? `${passNum}%` : '—';
  const maxCalls = Math.max(1, ...byPurpose.map((r) => r.calls || 0));
  const sparkData = byPurpose.length ? byPurpose.map((r) => r.calls || 0) : [0, 0, 0, 0];

  root.innerHTML = `
  <div class="canvas" style="max-width:1120px;margin:0 auto">
    <div class="page-header">
      <div>
        <h1>AI 教学系统 · 系统运维台</h1>
        <p>运行模式：${esc(s.mode)} · 模型：${s.model?.configured ? esc(s.model.model) : '离线规则兜底模式'} · 刷新于 ${fmtTime(s.now)}</p>
      </div>
      <div class="row tight">
        ${deployButtonHtml({ hidden: state.publicDemo })}
        ${themeToggleButton()}
        <button class="btn btn-sm" data-action="ops-refresh">${ICONS.refresh} 刷新</button>
        <button class="btn btn-sm" data-action="ops-test-notify">提醒通道自检</button>
        <button class="btn btn-sm btn-primary" data-action="ops-backup">${ICONS.database} 立即备份</button>
        <a class="btn btn-sm btn-ghost" href="/staff.html">教学端</a>
        <a class="btn btn-sm btn-ghost" href="/">学生端</a>
        <button class="btn btn-sm btn-ghost" data-action="ops-logout">${ICONS.logout} 退出</button>
      </div>
    </div>

    <div class="metric-grid" style="margin-bottom:18px">
      <div class="metric-card">
        <div class="label">7 天 AI 调用</div>
        <div class="val">${ai.calls || 0}</div>
        <div class="tiny muted mono">Token ${(ai.promptTokens || 0) + (ai.completionTokens || 0)} · 估算 ¥${(ai.cost || 0).toFixed(3)}</div>
      </div>
      <div class="metric-card">
        <div class="label">Maker-Checker 验算率</div>
        <div class="val">${passRate}</div>
        <div class="tiny muted">通过 ${t.generatedAccepted} / 拦截 ${t.generatedRejected}</div>
      </div>
      <div class="metric-card">
        <div class="label">微讲义 / 复测里程碑</div>
        <div class="val">${t.conceptGuides} / ${t.milestones}</div>
        <div class="tiny muted">已缓存知识点讲义与自动排期</div>
      </div>
      <div class="metric-card">
        <div class="label">课程 / 题库 / 学员</div>
        <div class="val">${s.counts?.courses || 0} / ${s.counts?.exercises || 0}</div>
        <div class="tiny muted">累计学习者 ${s.counts?.learners || 0} · 作答 ${s.counts?.attempts || 0}</div>
      </div>
    </div>

    <div class="ops-chart-grid">
      <div class="panel">
        <div class="panel-head">
          <h3>用途分布趋势</h3>
          <span class="tiny muted mono">${byPurpose.length} 类用途</span>
        </div>
        ${renderSparkline(sparkData)}
        <div style="margin-top:14px">
          ${byPurpose.length ? byPurpose.slice(0, 5).map((row) => `
            <div class="ops-bar-row">
              <span class="mono tiny" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(row.purpose || '未标注')}</span>
              <div class="ops-bar-track"><div class="ops-bar-fill" style="width:${Math.max(6, Math.round(((row.calls || 0) / maxCalls) * 100))}%"></div></div>
              <span class="mono tiny muted" style="text-align:right">${row.calls} 次</span>
            </div>`).join('') : '<div class="tiny muted">近 7 天暂无外部模型调用记录</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>自动命题质量与覆盖</h3>
          <span class="badge ${passNum == null ? 'badge-neutral' : (passNum >= 80 ? 'badge-ok' : 'badge-warn')}">${passRate}</span>
        </div>
        <div class="ops-bar-row">
          <span class="tiny muted">验算通过率</span>
          <div class="ops-bar-track"><div class="ops-bar-fill" style="width:${passNum || 0}%;background:var(--ok)"></div></div>
          <span class="mono tiny">${passRate}</span>
        </div>
        <div class="ops-bar-row">
          <span class="tiny muted">已通过题数</span>
          <div class="ops-bar-track"><div class="ops-bar-fill" style="width:${totalGen ? Math.round((t.generatedAccepted / totalGen) * 100) : 0}%"></div></div>
          <span class="mono tiny">${t.generatedAccepted}</span>
        </div>
        <div class="ops-bar-row">
          <span class="tiny muted">拦截修正数</span>
          <div class="ops-bar-track"><div class="ops-bar-fill" style="width:${totalGen ? Math.round((t.generatedRejected / totalGen) * 100) : 0}%;background:var(--warn)"></div></div>
          <span class="mono tiny">${t.generatedRejected}</span>
        </div>
        <p class="tiny muted" style="margin-top:14px">所有自动生成的变式题均经过独立求解校验器双盲验算，未通过项不会发布到题库。</p>
      </div>
    </div>

    <div class="panel" style="margin-bottom:18px">
      <div class="panel-head"><h3>AI 用量明细（近 7 天）</h3><span class="tiny muted">不含学生作答正文</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>用途</th><th>调用次数</th><th>输入 Token</th><th>输出 Token</th><th>平均延迟</th></tr></thead>
        <tbody>
          ${byPurpose.map((row) => `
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

    <div class="panel" style="margin-bottom:18px">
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

    ${(s.lanUrls || []).length ? `
    <div class="panel" style="margin-bottom:18px">
      <div class="panel-head">
        <h3>局域网课堂扫码接入（纯本地离线 SVG 二维码）</h3>
        <span class="tiny muted">配合 start-lan.cmd 开放同网段师生扫码访问</span>
      </div>
      <div class="row" style="gap:18px;align-items:center;flex-wrap:wrap">
        <div>${qrSvgHtml(s.lanUrls[0], { size: 116, label: '局域网访问二维码' })}</div>
        <div class="stack" style="gap:8px;flex:1;min-width:220px">
          ${s.lanUrls.map((u) => `
            <div class="row tight" style="justify-content:space-between;background:var(--surface-2);padding:8px 12px;border-radius:8px">
              <span class="mono small">${esc(u)}</span>
              <button type="button" class="btn btn-xs" data-action="ops-copy-text" data-text="${esc(u)}">复制链接</button>
            </div>`).join('')}
        </div>
      </div>
    </div>` : ''}

    <div class="panel" style="margin-bottom:18px">
      <div class="panel-head">
        <h3>最近数据库备份（含每日自动备份与完整性校验）</h3>
        <div class="row tight">
          <button class="btn btn-sm" data-action="ops-verify-backups">一键复检全部备份</button>
          <a class="btn btn-sm" href="/api/admin/export">${ICONS.download} 匿名导出 JSON</a>
          <button class="btn btn-sm" data-action="ops-export-full">${ICONS.download} 完整导出（写审计）</button>
        </div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>文件名</th><th>大小</th><th>完整性校验</th><th>说明</th><th>时间</th><th>操作</th></tr></thead>
        <tbody>
          ${(s.backups || []).map((b) => `
            <tr>
              <td class="mono small">${esc(b.name)}</td>
              <td class="mono tiny">${Math.round((b.size || 0) / 1024)} KB</td>
              <td>${b.integrityOk ? '<span class="badge badge-ok">PRAGMA 已校验</span>' : `<span class="badge badge-danger" title="${esc(b.integrityMessage || '')}">校验异常</span>`}</td>
              <td class="tiny muted">${esc(b.integrityMessage || 'ok')}</td>
              <td class="tiny mono muted">${fmtTime(b.modifiedAt)}</td>
              <td class="nowrap">
                <a class="btn btn-xs" href="/api/admin/backups/${encodeURIComponent(b.name)}/download">下载 .db</a>
                <button type="button" class="btn btn-xs btn-ghost" data-action="ops-copy-text" data-text="${esc(`npm run restore -- "data/backups/${b.name}"`)}" title="复制离线恢复命令">复制恢复命令</button>
              </td>
            </tr>`).join('') || '<tr><td colspan="6" class="empty">暂无备份</td></tr>'}
        </tbody>
      </table></div>
    </div>

    ${(() => {
      const ret = s.retentionPreview || { days: s.dataRetentionDays || 90, cutoff: '', expiredCount: 0 };
      return `
    <div class="panel" style="margin-bottom:18px">
      <div class="panel-head">
        <h3>PIPL 数据保留期合规巡检（只读预览）</h3>
        <div class="row tight">
          <button type="button" class="btn btn-sm" data-action="ops-check-retention">立即巡检</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="ops-copy-text" data-text="node src/scripts/purge-expired.mjs --dry-run">复制 CLI 干跑命令</button>
        </div>
      </div>
      <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div class="small">
          当前配置保留期：<strong class="mono">${ret.days} 天</strong>
          ${ret.cutoff ? ` · 超期截止时间：<span class="mono tiny muted">${fmtTime(ret.cutoff)}</span>` : ''}
        </div>
        <span class="badge ${ret.expiredCount > 0 ? 'badge-warn' : 'badge-ok'}">${ret.expiredCount > 0 ? `发现 ${ret.expiredCount} 个超期闲置编号待清理` : '当前无超期闲置编号'}</span>
      </div>
    </div>`;
    })()}

    <div class="panel">
      <div class="panel-head">
        <h3>系统审计日志（最近 80 条）</h3>
        <input id="ops-audit-q" type="search" placeholder="筛选 action / actor / target…" value="${esc(state.auditQuery)}" style="max-width:240px">
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>目标</th><th>摘要</th></tr></thead>
        <tbody id="ops-audit-body">
          ${renderAuditRows()}
        </tbody>
      </table></div>
    </div>
  </div>`;
}

function renderAuditRows() {
  const q = (state.auditQuery || '').trim().toLowerCase();
  const rows = (state.audits || []).filter((r) => {
    const detailStr = typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail || {});
    return !q || `${r.action || ''} ${r.actorKind || ''} ${r.actorName || ''} ${r.target || ''} ${detailStr}`.toLowerCase().includes(q);
  });
  return rows.map((r) => {
    const detailStr = typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail || {});
    return `
    <tr>
      <td class="tiny mono muted">${fmtTime(r.at)}</td>
      <td class="mono tiny">${esc(`${r.actorKind || ''}:${r.actorName || ''}`)}</td>
      <td class="mono small">${esc(r.action || '')}</td>
      <td class="mono tiny">${esc(r.target || '')}</td>
      <td class="tiny muted">${esc(detailStr === '{}' ? '—' : detailStr.slice(0, 90))}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">暂无匹配审计日志</td></tr>';
}

async function loadSystem() {
  const [sys, auditRes] = await Promise.all([
    api('/api/admin/system'),
    api('/api/admin/audit?limit=80').catch(() => ({ audits: [] })),
  ]);
  state.system = sys;
  state.audits = auditRes.audits || auditRes.logs || auditRes.items || [];
  renderDashboard();
}

async function boot() {
  try {
    const meta = await api('/api/public/meta');
    state.publicDemo = Boolean(meta.publicDemo);
  } catch { state.publicDemo = false; }
  try {
    const me = await api('/api/auth/me');
    if (me.user?.role === 'admin') {
      state.user = me.user;
      await loadSystem();
      initDeployHubAutoOpen({ disabled: state.publicDemo });
      return;
    }
  } catch { /* not logged in */ }
  renderLogin();
  initDeployHubAutoOpen({ disabled: state.publicDemo });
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
  if (action === 'open-deploy') { openDeployHub(); return; }
  if (action === 'ops-refresh') { await loadSystem(); toast('已刷新'); return; }
  if (action === 'ops-test-notify') {
    try {
      const res = await api('/api/teacher/notifications/test', { method: 'POST', body: {} });
      const results = Array.isArray(res.results) ? res.results : [];
      const allOk = res.ok !== undefined ? Boolean(res.ok) : (results.length ? results.every((r) => r.ok) : Boolean(res.channels?.inapp));
      const summary = results.map((r) => `${r.channel}: ${r.ok ? '可用' : (r.message || '失败')}`).join(' · ');
      toast(allOk ? `提醒通道正常：${summary || '站内提醒可用'}` : `提醒通道异常：${summary || '检测未通过'}`, allOk ? 'ok' : 'error');
    } catch (err) { toast(err.message || '自检失败', 'error'); }
    return;
  }
  if (action === 'ops-export-full') {
    const reason = window.prompt('完整导出将写入审计日志。请输入导出用途说明（至少 4 个字）：');
    if (!reason || reason.trim().length < 4) { toast('已取消完整导出'); return; }
    window.open(`/api/admin/export?full=1&reason=${encodeURIComponent(reason.trim())}`, '_blank', 'noopener');
    setTimeout(() => { loadSystem().catch(() => {}); }, 800);
    return;
  }
  if (action === 'ops-copy-text') {
    const text = el.dataset.text || '';
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => toast('已复制到剪贴板')).catch(() => toast(text));
    return;
  }
  if (action === 'ops-check-retention') {
    try {
      const res = await api('/api/admin/retention-preview');
      if (state.system) {
        state.system.retentionPreview = { days: res.days, cutoff: res.cutoff, expiredCount: res.expiredCount };
      }
      renderDashboard();
      toast(res.expiredCount > 0
        ? `保留期（${res.days} 天）巡检完成：发现 ${res.expiredCount} 个超期闲置编号`
        : `保留期（${res.days} 天）巡检完成：当前无超期闲置编号`, res.expiredCount > 0 ? '' : 'ok');
    } catch (err) { toast(err.message || '巡检失败', 'error'); }
    return;
  }
  if (action === 'ops-verify-backups') {
    try {
      const res = await api('/api/admin/backups/verify', { method: 'POST', body: {} });
      toast(res.failedCount === 0
        ? `全部 ${res.total} 份备份 SQLite 完整性校验通过`
        : `校验完成：${res.okCount} 份通过，${res.failedCount} 份异常`, res.failedCount === 0 ? 'ok' : 'error');
      await loadSystem();
    } catch (err) { toast(err.message || '复检失败', 'error'); }
    return;
  }
  if (action === 'ops-backup') {
    try { const d = await api('/api/admin/backup', { method: 'POST', body: {} }); toast(`已备份：${d.backup.name}`); await loadSystem(); }
    catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'ops-logout') {
    await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    state.user = null;
    state.system = null;
    state.audits = [];
    renderLogin();
  }
});

root.addEventListener('input', (event) => {
  if (event.target.id === 'ops-audit-q') {
    state.auditQuery = event.target.value;
    const body = document.getElementById('ops-audit-body');
    if (body) body.innerHTML = renderAuditRows();
  }
});

boot();
