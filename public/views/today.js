import { state, esc, fmtTime } from '../lib/core.js';

export function renderTodayView() {
  const dueReviews = state.reviewQueue?.due || [];
  const unreadNotifs = (state.notifications?.items || []).filter((n) => !n.readAt);
  const retest = state.retest;
  const report = state.weeklyReport;
  const retestAlerts = report?.retestAlerts || [];
  const openAlerts = retestAlerts.filter((a) => a.open);
  const recommend = state.masteryDetail?.recommend || null;
  const totalPracticed = state.progress.reduce((sum, c) => sum + c.items.filter((i) => i.first).length, 0);

  // 今日核心待办计数：跨全部课程开放中的 48h 复测 + 到期复习 + 推荐下一题
  const tasks = [];
  if (openAlerts.length > 0) {
    for (const alert of openAlerts.slice(0, 3)) {
      tasks.push({
        tag: alert.inLateWindow ? '迟测窗口' : '48h 复测',
        badge: alert.inLateWindow ? 'badge-warn' : 'badge-ok',
        title: `《${alert.courseName}》独立留存测验已开放`,
        desc: alert.inLateWindow
          ? `迟测窗口截止 ${fmtTime(alert.lateUntil)}`
          : `按时提交截止 ${fmtTime(alert.onTimeUntil || alert.dueAt)}`,
        actionHtml: `<button class="btn btn-sm btn-primary" data-action="open-retest-course" data-course="${esc(alert.courseCode)}">进入复测</button>`,
      });
    }
  } else if (retest?.available && retest.open) {
    tasks.push({
      tag: retest.inLateWindow ? '迟测窗口' : '48h 复测',
      badge: retest.inLateWindow ? 'badge-warn' : 'badge-ok',
      title: '独立复测已开放（无提示新题）',
      desc: retest.inLateWindow
        ? `迟测窗口截止 ${fmtTime(retest.lateUntil)}`
        : `按时提交截止 ${fmtTime(retest.onTimeUntil || retest.dueAt)}`,
      actionHtml: '<button class="btn btn-sm btn-primary" data-action="go-nav" data-nav="retest">进入复测</button>',
    });
  }
  for (const item of dueReviews.slice(0, 3)) {
    tasks.push({
      tag: item.courseName,
      badge: 'badge-warn',
      title: `复习：${item.kpName}`,
      desc: `来自错题 ${item.sourceCode || ''} · 已复习 ${item.reps} 次`,
      actionHtml: `<button class="btn btn-sm btn-primary" data-action="start-review" data-id="${item.id}">${item.resumable ? '继续复习' : '开始复习'}</button>`,
    });
  }
  if (recommend) {
    tasks.push({
      tag: '推荐下一题',
      badge: 'badge-info',
      title: `${recommend.code} · ${recommend.title}`,
      desc: `${recommend.kpName} · ${recommend.reason}`,
      actionHtml: `<button class="btn btn-sm btn-primary" data-action="mastery-start" data-id="${recommend.exerciseId}">开始练习</button>`,
    });
  }

  // 最近活跃课程或优先课程
  const activeCourses = state.courses
    .filter((c) => c.pack && c.pack.status === 'published' && c.trainingCount > 0)
    .slice(0, 4);

  return `
  <div class="page-header">
    <div>
      <h1>AI 导师学习台</h1>
      <p>你好，${esc(state.learner?.code || '')}。AI 老师全程陪练：先看微讲义再尝试，订正后解锁解析，满 48 小时自动测留存。</p>
    </div>
    <div class="row">
      <button class="btn btn-sm" data-action="go-nav" data-nav="courses">全部课程 →</button>
      <button class="btn btn-sm" data-action="go-nav" data-nav="library">教材库</button>
    </div>
  </div>

  ${report ? `
  <div class="panel mentor-banner" style="margin-bottom:16px">
    <div class="row" style="justify-content:space-between;align-items:flex-start;gap:12px">
      <div style="flex:1;min-width:0">
        <div class="row tight" style="margin-bottom:6px">
          <span class="badge badge-info">AI 导师诊断</span>
          <span class="tiny muted">近 7 天：首答 ${report.stats.firstAttempts} 题 · 订正 ${report.stats.corrections} 次 · 独立掌握 ${report.stats.totalMastered} 项</span>
        </div>
        <p class="small" style="margin:0;color:var(--ink)">${esc(report.advice)}</p>
        ${(report.illusionWarnings || []).length ? `
        <div class="row tight" style="margin-top:10px;flex-wrap:wrap">
          <span class="badge badge-warn">假性掌握预警</span>
          ${report.illusionWarnings.slice(0, 2).map((w) => `<button class="chip chip-btn" data-action="open-guide" data-kp="${w.kpId}">📖 ${esc(w.kpName)} · 看微讲义</button>`).join('')}
        </div>` : ''}
        ${(report.errorBreakdown || []).length ? `
        <div class="row tight" style="margin-top:8px;flex-wrap:wrap">
          <span class="badge badge-neutral">近 30 天高频错因</span>
          ${report.errorBreakdown.map((e) => `<span class="chip">${esc(e.label)} · ${e.count} 次</span>`).join('')}
        </div>` : ''}
      </div>
    </div>
  </div>` : ''}

  <div class="metric-grid today-metrics">
    <button class="metric-card metric-btn" data-action="go-nav" data-nav="review">
      <div class="label">今日到期复习</div>
      <div class="val ${dueReviews.length ? 'warn-text' : ''}">${dueReviews.length}</div>
      <div class="tiny muted">${dueReviews.length ? '点击处理错题复习' : '今日已清空'}</div>
    </button>
    <button class="metric-card metric-btn" ${openAlerts.length ? `data-action="open-retest-course" data-course="${esc(openAlerts[0].courseCode)}"` : 'data-action="go-nav" data-nav="retest"'}>
      <div class="label">48h 留存测验</div>
      <div class="val" style="font-size:18px">${openAlerts.length ? `${openAlerts.length} 科已开放` : (retestAlerts.length ? '倒计时中' : (retest?.available ? (retest.open ? '已开放' : (retest.existing ? '已提交' : '倒计时中')) : '待解锁'))}</div>
      <div class="tiny muted">${openAlerts.length ? `优先：${esc(openAlerts[0].courseName)}` : (retestAlerts[0]?.dueAt ? `${esc(retestAlerts[0].courseName)} · ${fmtTime(retestAlerts[0].dueAt)}` : (retest?.available && retest.dueAt ? fmtTime(retest.dueAt) : '完成 2 道训练题自动开启'))}</div>
    </button>
    <button class="metric-card metric-btn" data-action="go-nav" data-nav="notifications">
      <div class="label">未读提醒</div>
      <div class="val ${unreadNotifs.length ? 'warn-text' : ''}">${unreadNotifs.length}</div>
      <div class="tiny muted">${unreadNotifs.length ? '有待查收的复测提醒' : '暂无未读'}</div>
    </button>
    <button class="metric-card metric-btn" data-action="go-nav" data-nav="progress">
      <div class="label">累计练习题数</div>
      <div class="val">${totalPracticed}</div>
      <div class="tiny muted">查看全部作答与订正</div>
    </button>
  </div>

  <div class="panel" style="margin-top:16px">
    <div class="panel-head">
      <h3>现在最值得做</h3>
      <span class="tiny muted">${tasks.length ? `共 ${tasks.length} 项建议行动` : '今天没有强制待办'}</span>
    </div>
    ${tasks.length ? `
    <div class="issue-list">
      ${tasks.map((t) => `
        <div class="issue-row" style="cursor:default;align-items:center">
          <div style="min-width:0;flex:1">
            <div class="row tight">
              <span class="badge ${t.badge}">${esc(t.tag)}</span>
              <strong>${esc(t.title)}</strong>
            </div>
            <div class="tiny muted" style="margin-top:3px">${esc(t.desc)}</div>
          </div>
          <div class="nowrap">${t.actionHtml}</div>
        </div>`).join('')}
    </div>` : `
    <div class="empty">
      今天没有到期复习或待办复测，可以挑一门课做 1–2 道新题。
      <div style="margin-top:12px"><button class="btn btn-sm btn-primary" data-action="go-nav" data-nav="courses">去探索课程</button></div>
    </div>`}
  </div>

  ${unreadNotifs.length ? `
  <div class="panel" style="margin-top:16px">
    <div class="panel-head">
      <h3>最新提醒</h3>
      <button class="btn btn-sm btn-ghost" data-action="go-nav" data-nav="notifications">查看全部</button>
    </div>
    <div class="issue-list">
      ${unreadNotifs.slice(0, 2).map((n) => `
        <div class="issue-row" style="cursor:default">
          <div style="min-width:0;flex:1">
            <strong>${esc(n.title)}</strong>
            <div class="tiny muted" style="margin-top:2px">${esc(n.body)}</div>
          </div>
          <button class="btn btn-sm" data-action="read-notification" data-id="${n.id}">标为已读</button>
        </div>`).join('')}
    </div>
  </div>` : ''}

  <div class="panel" style="margin-top:16px">
    <div class="panel-head">
      <h3>快速开始练习</h3>
      <button class="btn btn-sm btn-ghost" data-action="go-nav" data-nav="courses">查看全部 ${state.courses.length} 门课</button>
    </div>
    <div class="bento-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
      ${activeCourses.map((c) => `
        <button class="bento-card" data-action="pick-course" data-code="${esc(c.code)}">
          <div class="bento-top">
            <span class="badge badge-info">${esc(c.pack.label || `v${c.pack.versionNo}`)}</span>
            <span class="mono tiny muted">${c.trainingCount} 题</span>
          </div>
          <h3 style="margin-top:8px">${esc(c.name)}</h3>
          <p class="tiny muted">${esc(c.summary || '')}</p>
        </button>`).join('')}
    </div>
  </div>`;
}
