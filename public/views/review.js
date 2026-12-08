import { state, esc, richText, fmtTime, emptyStateHtml, skeletonHtml } from '../lib/core.js';

function renderExistingRetestItems(items) {
  if (!items || !items.length) return '';
  return `
    <div class="stack" style="margin-top:14px">
      ${items.map((item) => {
        const badge = item.verdict === 'pass'
          ? '<span class="badge badge-ok pulse-ok">已达标</span>'
          : item.verdict === 'fail'
            ? '<span class="badge badge-danger">未达标</span>'
            : '<span class="badge badge-neutral">待评阅</span>';
        const criteriaHtml = Array.isArray(item.criteria) && item.criteria.length ? `
          <div class="rubric-grid">
            ${item.criteria.map((c) => `
              <div class="rubric-pill ${c.passed === true ? 'is-pass' : c.passed === false ? 'is-fail' : ''}">
                <span class="rubric-mark">${c.passed === true ? '✓' : c.passed === false ? '✕' : '·'}</span>
                <span>${esc(c.label)}</span>
              </div>`).join('')}
          </div>` : '';
        const evidenceHtml = item.evidence ? `
          <div class="evidence-quote">
            <span class="tiny muted">评分依据 / 原文引用：</span>
            <span class="small">${esc(item.evidence)}</span>
          </div>` : '';
        return `
        <div class="retest-record-card">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <div class="row tight">
              <span class="mono tiny muted">${esc(item.code || `#${item.id}`)}</span>
              <strong class="small">${esc(item.title || '独立复测题')}</strong>
              ${badge}
              ${item.late ? '<span class="badge badge-warn">迟测</span>' : ''}
            </div>
            <span class="tiny muted">${fmtTime(item.createdAt)}</span>
          </div>
          <div class="code-box">${esc(item.body)}</div>
          ${criteriaHtml}
          ${evidenceHtml}
          <div class="row" style="justify-content:flex-end;margin-top:10px">
            ${item.appealed
              ? '<span class="badge badge-info">已申请 AI 复议</span>'
              : item.verdict === 'fail'
                ? `<button class="btn btn-sm btn-ghost" data-action="appeal-retest" data-id="${item.id}">对判分有疑问？申请 AI 复议</button>`
                : ''}
          </div>
        </div>`;
      }).join('')}
    </div>`;
}

export function renderRetestView() {
  const r = state.retest;
  const selectHtml = `
    <select id="retest-course-select" aria-label="选择复测课程" style="width:auto;min-width:220px">
      ${state.courses.map((c) => `<option value="${esc(c.code)}" ${state.retestCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>`;

  const existingItems = Array.isArray(r?.existingItems) && r.existingItems.length
    ? r.existingItems
    : (r?.existing ? [{ id: r.existing.id, code: '', title: '独立复测', body: r.existing.body, createdAt: r.existing.createdAt, late: r.existing.late, verdict: r.existing.verdict || 'pending', appealed: false }] : []);

  let cardBody = '';
  if (!r) {
    cardBody = skeletonHtml(2);
  } else if (!r.available) {
    cardBody = `<div class="notice notice-info">${esc(r.reason)}</div>`;
  } else if (!r.open && existingItems.length) {
    cardBody = `
      <div class="notice notice-ok"><strong>已提交并锁定（共 ${existingItems.length} 题）</strong> · ${esc(r.reason || '本轮复测已锁定')}</div>
      ${r.nextRollingAt ? `<div class="tiny muted" style="margin-top:8px">下一轮开放时间 ${fmtTime(r.nextRollingAt)}</div>` : ''}
      ${renderExistingRetestItems(existingItems)}`;
  } else if (!r.open) {
    const delayH = Number(r.delayHours || 48);
    const leftMs = r.dueAt ? Math.max(0, new Date(r.dueAt).getTime() - Date.now()) : 0;
    const totalMs = Math.max(1, delayH * 3600_000);
    const pct = r.dueAt ? Math.max(4, Math.min(100, Math.round(((totalMs - leftMs) / totalMs) * 100))) : 0;
    const elapsedH = r.dueAt ? Math.max(0, Math.min(delayH, Math.round((totalMs - leftMs) / 3600_000))) : 0;
    cardBody = `
      <div class="notice notice-warn">
        <strong>${esc(r.reason)}</strong> · 应测时刻：${fmtTime(r.dueAt)}
        ${r.lateUntil ? `<br><span class="tiny muted">迟测窗口截止：${fmtTime(r.lateUntil)}</span>` : ''}
        ${r.dueAt && leftMs > 0 ? `<div style="margin-top:8px"><div class="tiny muted" style="margin-bottom:4px">记忆留存冷却进度：已沉淀 ${elapsedH}h / ${delayH}h（${pct}%）</div><div class="course-progress-bar"><i style="width:${pct}%"></i></div></div>` : ''}
      </div>`;
  } else {
    const items = Array.isArray(r.exercises) && r.exercises.length > 0 ? r.exercises : (r.exercise ? [r.exercise] : []);
    const isMulti = items.length > 1;
    const g = r.grading || {};
    const needsConsent = !state.learner?.consentShare;
    const gradingNotice = needsConsent ? '' : (g.usesModel
      ? '<div class="notice notice-info" style="margin-bottom:12px">你已同意把作答交给外部模型：本次复测会由 AI 按评分标准判分，规则能判的项仍由规则先判。</div>'
      : (g.consentModel
        ? '<div class="notice notice-warn" style="margin-bottom:12px">你已同意使用外部模型，但服务端当前未配置模型：本次复测只自动判客观项，其余由老师人工复核。</div>'
        : '<div class="notice notice-warn" style="margin-bottom:12px">你未同意把复测作答交给外部模型：本次只自动判客观项，其余由老师人工复核，不会产生外部请求。</div>'));
    const consentBlock = needsConsent ? `
      <div class="notice notice-info" style="margin-bottom:12px">
        <label class="row" style="align-items:flex-start;gap:8px;flex-wrap:nowrap">
          <input type="checkbox" id="retest-consent-share" style="margin-top:4px;flex:none">
          <span>同意保存本次 48 小时独立留存测验记录（不可覆盖，用于计算独立掌握度）。</span>
        </label>
        <label class="row" style="align-items:flex-start;gap:8px;margin-top:8px;flex-wrap:nowrap">
          <input type="checkbox" id="retest-consent-model" style="margin-top:4px;flex:none">
          <span>可选：允许使用我的 AI 模型参与开放题判分；不勾选则只做本地客观规则判定。</span>
        </label>
        <div class="tiny muted" style="margin-top:8px">同意文本版本 ${esc(state.consentTextVersion || '')} · 可在「隐私与同意」页撤回</div>
      </div>` : '';
    const lateNotice = r.inLateWindow
      ? `<div class="notice notice-warn" style="margin-bottom:12px"><strong>已超过应测时刻</strong>：现在提交会标注为“迟测”，判定与评分规则不变；迟测窗口截止 ${fmtTime(r.lateUntil)}。</div>`
      : '';
    const renderOneRetestItem = (ex, idx) => {
      const isChoice = Array.isArray(ex.options) && ex.options.length > 0;
      const radioName = isMulti ? `retest-choice-${ex.id}` : 'retest-choice';
      const bodyId = isMulti ? `retest-body-${ex.id}` : 'retest-body';
      const expId = isMulti ? `retest-exp-${ex.id}` : 'retest-explanation';
      return `
      <div class="retest-item-card" data-retest-ex-id="${ex.id}" data-retest-choice="${isChoice ? '1' : '0'}" style="${idx > 0 ? 'margin-top:20px;padding-top:18px;border-top:1px solid var(--border)' : ''}">
        ${isMulti ? `<div class="tiny mono muted" style="margin-bottom:8px">第 ${idx + 1} / ${items.length} 题 · ${esc(ex.code)}</div>` : ''}
        <div class="material-box">${richText(ex.material || '')}</div>
        <p style="margin:14px 0">${richText(ex.question || '')}</p>
        ${isChoice ? `
        <div class="field">
          <span>选择一个选项 <span class="hint">不提供任何提示</span></span>
          <div class="stack">
            ${ex.options.map((o) => `
              <label class="choice-row">
                <input type="radio" name="${radioName}" value="${esc(o.id)}">
                <span class="choice-key">${esc(o.id)}</span>
                <span>${richText(o.text)}</span>
              </label>`).join('')}
          </div>
        </div>` : `
        <div class="field">
          <textarea id="${bodyId}" aria-label="复测作答" rows="4" placeholder="${ex.kind === 'numeric' ? '独立写出最终数值与单位…' : ex.kind === 'program' ? '写出你认为正确的判断条件…' : '独立写下你的复测作答…'}"></textarea>
        </div>`}
        ${state.retestCourse === 'programming' && ex.kind === 'program' ? `
        <div class="field">
          <span>临界值解释 <span class="hint">用一句话说明边界为什么这样写</span></span>
          <textarea id="${expId}" aria-label="临界值解释" rows="2" placeholder="例如：不超过 3 包含 3 本身，所以用 <= 3。"></textarea>
        </div>` : ''}
      </div>`;
    };
    cardBody = `
      <div class="row" style="margin-bottom:12px">
        <span class="badge badge-ok">已开放 · 无提示新题</span>
        ${r.form ? `<span class="badge badge-info">等效卷 ${esc(r.form.code)} · 共 ${items.length} 题</span>` : ''}
      </div>
      ${lateNotice}
      ${consentBlock}
      ${gradingNotice}
      ${items.map(renderOneRetestItem).join('')}
      <button class="btn btn-primary" data-action="submit-retest">${isMulti ? `提交整套复测卷（${items.length} 题）` : '提交复测'}</button>`;
  }

  return `
  <div class="page-header">
    <div><h1>48 小时独立复测</h1><p>练习结束满 48 小时由服务端解锁，支持滚动微复测累计独立掌握证据。</p></div>
    <div class="row tight" style="flex-wrap:wrap">
      ${existingItems.length ? '<button type="button" class="btn btn-sm" data-action="copy-retest-md">📋 复制复测成绩单 (MD)</button>' : ''}
      ${selectHtml}
    </div>
  </div>
  <div class="panel">${cardBody}</div>
  ${r?.open && existingItems.length ? `
  <div class="panel" style="margin-top:16px">
    <div class="panel-head"><h3>历史已锁定复测记录</h3><span class="tiny muted">共 ${existingItems.length} 题</span></div>
    ${renderExistingRetestItems(existingItems)}
  </div>` : ''}`;
}

export function renderFavoritesView() {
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
    </div>` : emptyStateHtml('还没有收藏任何自查问题', '做题时遇到好用的追问可以一键收藏，或在这里写下你的通用检查清单。')}
  </div>`;
}

export function renderReviewView() {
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
  const forecast = Array.isArray(q.forecast14d) ? q.forecast14d : [];
  const forecastTotal = forecast.reduce((s, d) => s + (d.count || 0), 0);
  const forecastMax = Math.max(1, ...forecast.map((d) => d.count || 0));
  const forecastHtml = forecast.length && forecastTotal > 0 ? `
  <div class="panel" style="margin-bottom:14px">
    <div class="panel-head">
      <h3>未来 14 天记忆负荷预测</h3>
      <span class="tiny muted">共 ${forecastTotal} 项待消化 · 便于错峰安排</span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:6px;align-items:end;height:86px;padding-top:14px">
      ${forecast.map((d, idx) => {
        const h = d.count ? Math.max(14, Math.round((d.count / forecastMax) * 54)) : 4;
        const barColor = idx === 0 && d.count ? 'var(--warn)' : d.count ? 'var(--accent)' : 'var(--border)';
        return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px" title="${esc(d.date)} · ${d.count} 项复习">
          <span class="tiny mono ${d.count ? '' : 'muted'}" style="font-size:10.5px">${d.count || ''}</span>
          <div style="width:100%;max-width:22px;height:${h}px;border-radius:4px 4px 2px 2px;background:${barColor}"></div>
          <span class="tiny muted" style="font-size:10px;white-space:nowrap">${esc(d.label)}</span>
        </div>`;
      }).join('')}
    </div>
  </div>` : '';
  return `
  <div class="page-header">
    <div><h1>复习</h1><p>错题按知识点聚合，到期后换一道没做过的同知识点题；答对自动拉长间隔，再错回到 1 天。</p></div>
    <div class="row">
      <span class="badge ${q.counts.due ? 'badge-warn' : 'badge-ok'}">今日到期 ${q.counts.due}</span>
      <span class="badge badge-neutral">近期 ${q.counts.upcoming}</span>
      <span class="badge badge-neutral">暂停 ${q.counts.paused}</span>
    </div>
  </div>
  ${forecastHtml}
  <div class="panel">
    <div class="panel-head"><h3>今日复习</h3><span class="tiny muted">答完一题后会自动安排下一次</span></div>
    ${q.due.length ? q.due.map((item) => card(item, `<button class="btn btn-sm btn-primary" data-action="start-review" data-id="${item.id}">${item.resumable ? '继续复习' : '开始复习'}</button>`)).join('') : emptyStateHtml('今天没有到期复习', '答错的题会在次日按遗忘曲线自动进入这里。', '<button class="btn btn-sm" data-action="go-nav" data-nav="courses">去探索课程</button>')}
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
    <div class="panel-head"><h3>题池已刷完 · 可由 AI 老师出变式题</h3></div>
    ${q.blocked.map((item) => card(item, `<button class="btn btn-sm btn-primary" data-action="gen-variant" data-course="${esc(item.courseId)}" data-kp="${item.kpId}">AI 出 1 道验算变式题</button>`)).join('')}
  </div>` : ''}`;
}

export function renderNotificationsView() {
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
      </div>`).join('') : emptyStateHtml('还没有提醒', '48h 复测到时间或进入迟测窗口时会在这里提醒你。', '<button class="btn btn-sm" data-action="go-nav" data-nav="today">返回今日任务</button>')}
  </div>`;
}

export function renderPrivacyView() {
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
      <div><div class="small"><strong>导出我的数据</strong></div><div class="tiny muted">匿名编号、作答、订正、已锁定判分、掌握度、复习与提醒记录（JSON）。</div></div>
      <a class="btn" href="/api/student/export" target="_blank" rel="noopener">下载 JSON</a>
    </div>
    <div class="row" style="justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <div><div class="small"><strong>导入恢复学习包（跨设备迁移）</strong></div><div class="tiny muted">选择之前导出的 JSON，恢复自查收藏、自带题、书架、读书笔记与随题备忘贴（为守住评估口径，不导入复测成绩）。</div></div>
      <div class="row tight">
        <input type="file" id="import-pack-file" accept=".json,application/json" style="max-width:210px">
        <button class="btn btn-sm" data-action="import-study-pack">导入恢复</button>
      </div>
    </div>
    <div class="row" style="justify-content:space-between">
      <div><div class="small"><strong>删除我的数据</strong></div><div class="tiny muted">永久删除你的通行码与全部作答/掌握度/复习/个人 AI API 配置记录。不可恢复。</div></div>
      <button class="btn btn-danger" data-action="delete-data">删除我的数据</button>
    </div>
  </div>
  <div class="panel">
    <div class="panel-head">
      <h3>通行码保护口令（防他人盗刷你的 AI API）</h3>
      <span class="badge ${state.learner?.hasPin ? 'badge-ok' : 'badge-warn'}">${state.learner?.hasPin ? '已开启口令保护' : '未设置口令'}</span>
    </div>
    <p class="tiny muted" style="margin:0 0 12px">如果你保存了自己的付费 AI API Key，强烈建议设置 4–20 位保护口令；跨设备输入你的通行码时必须核对口令才能进入。</p>
    <div class="row">
      ${state.learner?.hasPin ? '<input id="current-pin-input" type="password" placeholder="当前口令（必填）" autocomplete="current-password" style="max-width:180px">' : ''}
      <input id="pin-input" type="password" class="grow" placeholder="${state.learner?.hasPin ? '输入新口令（4–20 位）' : '输入 4–20 位保护口令'}" autocomplete="new-password">
      <button class="btn btn-primary" data-action="save-pin">${state.learner?.hasPin ? '更新口令' : '开启保护'}</button>
      ${state.learner?.hasPin ? '<button class="btn btn-sm btn-ghost" data-action="clear-pin">关闭保护</button>' : ''}
    </div>
    <div class="divider"></div>
    <div class="row" style="justify-content:space-between">
      <div>
        <div class="small"><strong>通行码恢复卡</strong></div>
        <div class="tiny muted">换电脑或清浏览器缓存后，凭通行码（及保护口令）即可恢复全部学习记录与个人 AI 配置。</div>
      </div>
      <button class="btn btn-sm" data-action="copy-recovery-card">复制通行码恢复卡</button>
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
