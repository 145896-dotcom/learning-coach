import { state, ICONS, esc, fmtTime } from '../lib/core.js';

function renderRing(pct, label, sub) {
  const safe = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const r = 30;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - safe / 100);
  return `
  <div class="ring-widget" aria-label="${esc(label)} ${safe}%">
    <div class="ring-wrap">
      <svg class="ring-svg" viewBox="0 0 76 76" aria-hidden="true">
        <circle class="ring-track" cx="38" cy="38" r="${r}"/>
        <circle class="ring-fill" cx="38" cy="38" r="${r}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" data-circumference="${c.toFixed(1)}" data-target-offset="${offset.toFixed(1)}"/>
      </svg>
      <span class="ring-val">${safe}%</span>
    </div>
    <div class="ring-cap">
      <strong style="color:var(--ink);display:block;font-weight:620">${esc(label)}</strong>
      <span>${esc(sub)}</span>
    </div>
  </div>`;
}

export function renderTodayView() {
  const dueReviews = state.reviewQueue?.due || [];
  const unreadNotifs = (state.notifications?.items || []).filter((n) => !n.readAt);
  const retest = state.retest;
  const report = state.weeklyReport;
  const retestAlerts = report?.retestAlerts || [];
  const openAlerts = retestAlerts.filter((a) => a.open);
  const recommend = state.masteryDetail?.recommend || null;
  const totalPracticed = state.progress.reduce((sum, c) => sum + c.items.filter((i) => i.first).length, 0);

  // 计算知识点掌握环形进度
  const masteryCourses = state.masteryOverview || [];
  const totalKps = masteryCourses.reduce((s, c) => s + (c.kpCount || 0), 0);
  const masteredKps = masteryCourses.reduce((s, c) => s + (c.masteredCount || 0), 0);
  const weeklyGoal = [5, 10, 20].includes(Number(state.weeklyGoal)) ? Number(state.weeklyGoal) : 10;
  const weeklyDone = report?.stats?.firstAttempts || 0;
  const ringPct = totalKps > 0 && masteredKps > 0 ? (masteredKps / totalKps) * 100 : Math.min(100, (weeklyDone / weeklyGoal) * 100);
  const ringLabel = totalKps > 0 && masteredKps > 0 ? '独立掌握' : '本周进度';
  const ringSub = totalKps > 0 && masteredKps > 0 ? `${masteredKps} / ${totalKps} 考点` : `${weeklyDone} / ${weeklyGoal} 题`;

  // 今日核心待办清单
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

  // 提炼「今日一件事」英雄聚焦任务
  const primaryTask = tasks[0] || {
    tag: '今日一件事',
    title: '挑一门课，专注完成 2 道新题',
    desc: '先看微讲义再独立作答，订正后解锁完整解析，满 48 小时自动开启留存复测。',
    actionHtml: '<button class="btn btn-primary" data-action="go-nav" data-nav="courses">探索全部课程 →</button>',
  };

  const activeCourses = state.courses
    .filter((c) => c.pack && c.pack.status === 'published' && c.trainingCount > 0)
    .slice(0, 4);
  const activity = state.activity || [];
  const streakDays = state.streakDays || 0;
  const heatStripHtml = activity.length ? `
    <div class="streak-bar" aria-label="近 14 天学习活跃记录">
      <div class="row tight">
        <span class="streak-badge">${ICONS.flame}<span>${streakDays ? `连续学习 ${streakDays} 天` : '今天开始新纪录'}</span></span>
        <span class="tiny muted">近 14 天练习活跃度</span>
      </div>
      <div class="heat-dots" role="list">
        ${activity.map((d) => {
          const lv = d.count >= 5 ? 3 : d.count >= 2 ? 2 : d.count >= 1 ? 1 : 0;
          return `<span class="heat-cell lv-${lv}" role="listitem" title="${esc(d.date)} · ${d.count} 次作答/订正"></span>`;
        }).join('')}
      </div>
    </div>` : '';

  return `
  <div class="page-header">
    <div>
      <h1>今日学习台</h1>
      <p>你好，${esc(state.learner?.code || '')} · 静心练习，稳步留存。</p>
    </div>
    <div class="row">
      <button class="btn btn-sm btn-primary" data-action="start-daily-mix" title="自动编排 3 道题（复习 + 薄弱点 + 新题）连续练习">🚀 今日 3 题智能连练</button>
      <button class="btn btn-sm" data-action="go-nav" data-nav="courses">全部课程 ${ICONS.arrowRight}</button>
      <button class="btn btn-sm btn-ghost" data-action="go-nav" data-nav="library">教材库</button>
    </div>
  </div>

  <section class="hero-focus-card" aria-label="今日聚焦任务">
    <canvas id="hero-wave-canvas" class="hero-wave-canvas" aria-hidden="true"></canvas>
    <div class="hero-focus-body">
      <div class="hero-focus-eyebrow">${ICONS.sparkles}<span>今日聚焦 · ${esc(primaryTask.tag)}</span></div>
      <h2 class="hero-focus-title">${esc(primaryTask.title)}</h2>
      <p class="hero-focus-desc">${esc(primaryTask.desc)}</p>
      <div class="hero-focus-actions">
        ${primaryTask.actionHtml}
        <button class="btn btn-sm btn-ghost" data-action="go-nav" data-nav="ask">问自己的一道题</button>
        <span class="row tight" style="margin-left:auto" role="group" aria-label="每周练习目标">
          <span class="tiny muted">周目标</span>
          ${[5, 10, 20].map((g) => `<button type="button" class="chip chip-btn ${weeklyGoal === g ? 'chip-shelf' : ''}" data-action="set-weekly-goal" data-goal="${g}">${g}题</button>`).join('')}
        </span>
      </div>
      ${heatStripHtml}
    </div>
    ${renderRing(ringPct, ringLabel, ringSub)}
  </section>

  ${report ? `
  <div class="panel mentor-banner" style="margin-bottom:18px">
    <div class="row" style="justify-content:space-between;align-items:flex-start;gap:12px">
      <div style="flex:1;min-width:0">
        <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap">
          <div class="row tight">
            <span class="badge badge-info">AI 导师诊断</span>
            <span class="tiny muted mono">近 7 天：首答 ${report.stats.firstAttempts} 题 · 订正 ${report.stats.corrections} 次 · 独立掌握 ${report.stats.totalMastered} 项</span>
          </div>
          <button type="button" class="btn btn-xs btn-ghost" data-action="copy-weekly-md">📋 复制周报 (MD)</button>
        </div>
        <p class="small" style="margin:0;color:var(--ink)">${esc(report.advice)}</p>
        ${(report.overconfidentMistakes || []).length ? `
        <div class="row tight" style="margin-top:8px;flex-wrap:wrap">
          <span class="badge badge-danger">高自信盲区（笃定却答错）</span>
          ${report.overconfidentMistakes.slice(0, 2).map((m) => `<button class="chip chip-btn" data-action="resume-attempt" data-id="${m.attemptId}">${esc(m.code)} · ${esc(m.title.slice(0, 18))}</button>`).join('')}
        </div>` : ''}
        ${(report.illusionWarnings || []).length ? `
        <div class="row tight" style="margin-top:10px;flex-wrap:wrap">
          <span class="badge badge-warn">假性掌握预警</span>
          ${report.illusionWarnings.slice(0, 2).map((w) => `<button class="chip chip-btn" data-action="open-guide" data-kp="${w.kpId}">${ICONS.bookOpen} ${esc(w.kpName)} · 微讲义</button>`).join('')}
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
      <div class="val ${dueReviews.length ? 'warn-text' : ''}" data-count="${dueReviews.length}">${dueReviews.length}</div>
      <div class="tiny muted">${dueReviews.length ? '点击处理错题复习' : '今日已清空'}</div>
    </button>
    <button class="metric-card metric-btn" ${openAlerts.length ? `data-action="open-retest-course" data-course="${esc(openAlerts[0].courseCode)}"` : 'data-action="go-nav" data-nav="retest"'}>
      <div class="label">48h 留存测验</div>
      <div class="val" style="font-size:19px">${openAlerts.length ? `${openAlerts.length} 科已开放` : (retestAlerts.length ? '倒计时中' : (retest?.available ? (retest.open ? '已开放' : (retest.existing ? '已提交' : '倒计时中')) : '待解锁'))}</div>
      <div class="tiny muted">${openAlerts.length ? `优先：${esc(openAlerts[0].courseName)}` : (retestAlerts[0]?.dueAt ? `${esc(retestAlerts[0].courseName)} · ${fmtTime(retestAlerts[0].dueAt)}` : (retest?.available && retest.dueAt ? fmtTime(retest.dueAt) : '完成 2 道训练题自动开启'))}</div>
      ${(() => {
        const targetDue = openAlerts.length ? null : (retestAlerts[0]?.dueAt || (retest?.available && !retest.open && !retest.existing ? retest.dueAt : null));
        if (!targetDue) return '';
        const delayH = Number(retest?.delayHours || 48);
        const leftMs = Math.max(0, new Date(targetDue).getTime() - Date.now());
        const totalMs = Math.max(1, delayH * 3600_000);
        const pct = Math.max(4, Math.min(100, Math.round(((totalMs - leftMs) / totalMs) * 100)));
        const elapsedH = Math.max(0, Math.min(delayH, Math.round((totalMs - leftMs) / 3600_000)));
        return `<div class="course-progress-bar" style="margin-top:6px" title="已沉淀 ${elapsedH}h / ${delayH}h"><i style="width:${pct}%"></i></div>`;
      })()}
    </button>
    <button class="metric-card metric-btn" data-action="go-nav" data-nav="notifications">
      <div class="label">未读提醒</div>
      <div class="val ${unreadNotifs.length ? 'warn-text' : ''}" data-count="${unreadNotifs.length}">${unreadNotifs.length}</div>
      <div class="tiny muted">${unreadNotifs.length ? '有待查收的复测提醒' : '暂无未读'}</div>
    </button>
    <button class="metric-card metric-btn" data-action="go-nav" data-nav="progress">
      <div class="label">累计练习题数</div>
      <div class="val" data-count="${totalPracticed}">${totalPracticed}</div>
      <div class="tiny muted">查看全部作答与订正</div>
    </button>
  </div>

  ${tasks.length > 1 ? `
  <div class="panel" style="margin-top:18px">
    <div class="panel-head">
      <h3>接下来值得做</h3>
      <span class="tiny muted">共 ${tasks.length} 项建议行动</span>
    </div>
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
    </div>
  </div>` : ''}

  ${unreadNotifs.length ? `
  <div class="panel" style="margin-top:18px">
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

  <div class="panel" style="margin-top:18px">
    <div class="panel-head">
      <h3>快速开始练习</h3>
      <button class="btn btn-sm btn-ghost" data-action="go-nav" data-nav="courses">查看全部 ${state.courses.length} 门课</button>
    </div>
    <div class="bento-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
      ${activeCourses.map((c) => {
        const done = c.attemptedCount || 0;
        const pct = c.trainingCount ? Math.min(100, Math.round((done / c.trainingCount) * 100)) : 0;
        return `
        <button class="bento-card" data-action="pick-course" data-code="${esc(c.code)}">
          <div class="bento-top">
            <span class="badge badge-info">${esc(c.pack.label || `v${c.pack.versionNo}`)}</span>
            <span class="mono tiny muted">${done}/${c.trainingCount} 题</span>
          </div>
          <h3 style="margin-top:8px">${esc(c.name)}</h3>
          <p class="tiny muted">${esc(c.summary || '')}</p>
          <div class="course-progress-bar"><i style="width:${pct}%"></i></div>
        </button>`;
      }).join('')}
    </div>
  </div>`;
}
