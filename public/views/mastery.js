import { state, esc, kindLabel, emptyStateHtml, skeletonHtml, richText } from '../lib/core.js';

export function renderProgressView() {
  const tagFilter = state.progressTagFilter || 'all';
  const errCounts = state.progressErrorCounts || {};
  const tagMeta = [
    ['all', '全部记录'],
    ['mistakes', '错题与待巩固'],
    ['overconfident', '笃定却答错'],
    ['scope_missed', '审题漏限定词'],
    ['concept_confused', '概念公式记混'],
    ['boundary_missed', '临界值漏检'],
    ['calc_typo', '计算或拼写笔误'],
  ];
  const tagLabels = {
    scope_missed: '审题漏限定词',
    concept_confused: '概念公式记混',
    boundary_missed: '临界值漏检',
    calc_typo: '计算或拼写笔误',
  };
  const allWithData = state.progress.filter((c) => c.items.length > 0);
  const courseFilter = state.progressCourseFilter || 'all';
  const filteredCourses = allWithData
    .filter((c) => courseFilter === 'all' || c.code === courseFilter)
    .map((c) => ({
      ...c,
      items: c.items.filter((item) => {
        if (tagFilter === 'all') return true;
        if (tagFilter === 'mistakes') return Boolean(item.errorTag) || item.first?.verdict === 'deny' || item.corrections > 0;
        if (tagFilter === 'overconfident') return item.first?.confidence === 'sure' && item.first?.verdict === 'deny';
        return item.errorTag === tagFilter;
      }),
    })).filter((c) => c.items.length > 0);

  const fc = state.flashcards;
  const flashcardHtml = (() => {
    if (!fc || !Array.isArray(fc.queue) || !fc.queue.length) return '';
    const cur = fc.queue[0];
    const done = fc.passed || 0;
    const total = fc.total || fc.queue.length;
    return `
    <div class="panel" style="margin-bottom:16px;border-color:var(--accent)">
      <div class="panel-head">
        <div class="row tight">
          <span class="badge badge-info">🗂️ 考前翻转闪卡</span>
          <span class="tiny mono muted">已稳 ${done} / ${total} · 本轮剩余 ${fc.queue.length} 张</span>
        </div>
        <button type="button" class="btn btn-xs btn-ghost" data-action="close-flashcards">退出闪卡</button>
      </div>
      <div style="padding:14px 4px">
        <div class="row tight" style="margin-bottom:8px;flex-wrap:wrap">
          <span class="badge badge-neutral">${esc(cur.courseName)}</span>
          <span class="mono tiny muted">${esc(cur.code)}</span>
          ${cur.errorLabel ? `<span class="badge badge-warn">${esc(cur.errorLabel)}</span>` : ''}
          ${cur.overconfident ? '<span class="badge badge-danger">笃定却答错</span>' : ''}
        </div>
        <h3 style="margin:0 0 10px;font-size:17px">${esc(cur.title)}</h3>
        ${cur.question || cur.material ? `<div class="material-box" style="margin-bottom:12px;font-size:13.5px">${cur.material ? `<div class="tiny muted" style="margin-bottom:4px">${richText(cur.material)}</div>` : ''}${cur.question ? `<div>${richText(cur.question)}</div>` : ''}</div>` : ''}
        ${fc.flipped ? `
          <div class="material-box" style="border-left-color:var(--ok);margin-bottom:12px">
            ${cur.personalNote ? `<div class="small" style="margin-bottom:6px"><strong>📌 我的考前备忘：</strong>${esc(cur.personalNote)}</div>` : ''}
            ${cur.lastCorrection ? `<div class="small"><strong>✓ 订正小结：</strong>${esc(cur.lastCorrection)}</div>` : ''}
            ${!cur.personalNote && !cur.lastCorrection ? '<div class="small muted">这道题尚未写订正小结或备忘，建议点下方回看原题并补一句避坑提醒。</div>' : ''}
          </div>
          <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
            ${cur.attemptId ? `<button type="button" class="btn btn-sm btn-ghost" data-action="resume-attempt" data-id="${cur.attemptId}">回看原题与解析 →</button>` : `<button type="button" class="btn btn-sm btn-ghost" data-action="open-exercise" data-id="${cur.exerciseId}">去练习此题 →</button>`}
            <div class="row tight">
              <button type="button" class="btn btn-sm" data-action="flashcard-again">还不够稳，稍后再刷</button>
              <button type="button" class="btn btn-sm btn-primary" data-action="flashcard-pass">✓ 已掌握，下一张</button>
            </div>
          </div>` : `
          <div class="notice notice-info" style="margin-bottom:12px">先在脑海里回忆这道题的易错坑点与核心解法，再翻转核对。</div>
          <div class="row" style="justify-content:flex-end">
            <button type="button" class="btn btn-primary" data-action="flashcard-flip">翻转查看备忘与小结（空格）</button>
          </div>`}
      </div>
    </div>`;
  })();

  return `
  <div class="page-header">
    <div><h1>我的进度与考前避坑单</h1><p>查看所有课程的首次作答、订正记录与独立复测状态；按高频错因筛选即可一键打印考前 15 分钟避坑单、开启翻转闪卡或导出 Markdown 笔记。</p></div>
    ${allWithData.length ? `<div class="row tight" style="flex-wrap:wrap">
      <select id="progress-course-filter" aria-label="按课程筛选避坑单与闪卡" style="width:auto;min-width:150px">
        <option value="all" ${courseFilter === 'all' ? 'selected' : ''}>全部课程（${allWithData.length} 科）</option>
        ${allWithData.map((c) => `<option value="${esc(c.code)}" ${courseFilter === c.code ? 'selected' : ''}>${esc(c.name)}（${c.items.length}）</option>`).join('')}
      </select>
      ${tagFilter !== 'all' && filteredCourses.length ? '<button type="button" class="btn btn-sm btn-primary" data-action="drill-error-tag">🎯 针对当前错因专项连练</button>' : ''}
      <button class="btn btn-sm ${tagFilter !== 'all' && filteredCourses.length ? '' : 'btn-primary'}" data-action="start-flashcards">🗂️ 翻转闪卡自测</button>
      <button class="btn btn-sm" data-action="export-progress-md">导出 Markdown</button>
      <button class="btn btn-sm" data-action="print-study-sheet">打印 / PDF</button>
    </div>` : ''}
  </div>
  ${flashcardHtml}
  ${allWithData.length ? `
  <div class="cat-pills" style="margin-bottom:14px" role="tablist" aria-label="按错因筛选避坑单">
    ${tagMeta.map(([key, label]) => {
      const cnt = key === 'all' || key === 'mistakes' ? '' : key === 'overconfident' ? (state.overconfidentCount || 0) : (errCounts[key] || 0);
      return `<button type="button" class="cat-pill ${tagFilter === key ? 'active' : ''}" data-action="filter-progress-tag" data-tag="${key}">${label}${cnt ? `<span class="n">${cnt}</span>` : ''}</button>`;
    }).join('')}
  </div>` : ''}
  ${filteredCourses.length ? filteredCourses.map((c) => `
    <div class="panel">
      <div class="panel-head"><h3>${esc(c.name)}</h3><span class="mono tiny muted">${c.items.length} 道</span></div>
      <div class="issue-list">
        ${c.items.map((item) => {
          if (!item.first && item.retest) {
            return `
          <button class="issue-row" data-action="open-retest-course" data-course="${esc(c.code)}">
            <span class="issue-code">${esc(item.code)}</span>
            <span class="issue-title">${esc(item.title)}</span>
            <span class="badge badge-neutral">${esc(kindLabel(item.kind))}</span>
            <span class="badge badge-info">48h 独立复测</span>
          </button>`;
          }
          if (!item.first && !item.retest && item.personalNote) {
            return `
          <button class="issue-row" data-action="open-exercise" data-id="${item.exerciseId}">
            <span class="issue-code">${esc(item.code)}</span>
            <span class="issue-title">${esc(item.title)}<span class="tiny" style="display:block;margin-top:2px;color:var(--accent-bright)">📌 备忘：${esc(item.personalNote)}</span></span>
            <span class="badge badge-neutral">${esc(kindLabel(item.kind))}</span>
            <span class="badge badge-info">仅备忘 · 去练习</span>
          </button>`;
          }
          const firstBadge = item.corrections > 0
            ? `<span class="badge badge-ok">已订正 ${item.corrections}</span>`
            : item.first?.verdict === 'accept'
              ? '<span class="badge badge-ok">首答通过</span>'
              : item.first?.verdict === 'deny'
                ? '<span class="badge badge-warn">待订正</span>'
                : '<span class="badge badge-info">陪练中</span>';
          const errBadge = item.errorTag && tagLabels[item.errorTag]
            ? `<span class="badge badge-warn">${esc(tagLabels[item.errorTag])}</span>`
            : '';
          return `
          <button class="issue-row" data-action="resume-attempt" data-id="${item.first?.id || ''}">
            <span class="issue-code">${esc(item.code)}</span>
            <span class="issue-title">${esc(item.title)}${item.personalNote ? `<span class="tiny" style="display:block;margin-top:2px;color:var(--accent-bright)">📌 备忘：${esc(item.personalNote)}</span>` : ''}${tagFilter !== 'all' && item.lastCorrection ? `<span class="tiny muted" style="display:block;margin-top:2px">订正小结：${esc(item.lastCorrection)}</span>` : ''}</span>
            <span class="badge badge-neutral">${esc(kindLabel(item.kind))}</span>
            ${errBadge}
            ${firstBadge}
            ${item.retest ? '<span class="badge badge-info">已复测</span>' : ''}
          </button>`;
        }).join('')}
      </div>
    </div>`).join('') : `
    <div class="panel">${emptyStateHtml(allWithData.length ? '当前错因筛选下暂无题目' : '还没有提交任何练习', allWithData.length ? '切换上方错因标签或点「全部记录」查看全部练习。' : '挑一门课完成 1–2 道题，这里会自动记录首答、订正与复测轨迹。', allWithData.length ? '<button class="btn btn-sm" data-action="filter-progress-tag" data-tag="all">查看全部记录</button>' : '<button class="btn btn-sm btn-primary" data-action="go-nav" data-nav="courses">去探索课程</button>')}</div>`}`;
}

export function renderMasteryView() {
  const detail = state.masteryDetail;
  const overview = state.masteryOverview || [];
  const current = overview.find((c) => c.code === state.masteryCourse) || null;
  const selectHtml = `
    <select id="mastery-course-select" aria-label="选择掌握度课程" style="width:auto;min-width:220px">
      ${overview.filter((c) => c.configured || c.evidenceCount > 0).map((c) => `<option value="${esc(c.code)}" ${state.masteryCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('') || '<option value="">暂无已配置知识点的课程</option>'}
    </select>`;

  let body = '';
  if (!detail) {
    body = `<div class="panel">${skeletonHtml(3)}</div>`;
  } else if (!detail.available) {
    body = `<div class="panel"><div class="empty">${esc(detail.reason || '这门课的知识点还没整理。')}</div></div>`;
  } else {
    const stateLabel = { insufficient: ['badge-neutral', '证据不足'], learning: ['badge-warn', '待巩固'], mastered: ['badge-ok', '已掌握'] };
    const recommendId = detail.recommend?.exerciseId || '';
    body = `
    <div class="panel" style="margin-bottom:16px">
      <div class="row" style="justify-content:space-between;align-items:flex-start">
        <div>
          <div class="tiny muted">本课程知识点</div>
          <div class="mono" style="font-size:20px;font-weight:700">${detail.masteredCount} / ${detail.kpCount}<span class="tiny muted" style="font-weight:400;margin-left:6px">已独立掌握</span></div>
        </div>
        <div class="tiny muted" style="max-width:520px">独立复测统计按时完成且判分已锁定的记录。练习进度根据首答和订正计算。</div>
      </div>

      <div class="heatmap-head">
        <span class="tiny muted">知识点状态热力图（点击格子直达该知识点未做题）</span>
        <span class="heatmap-legend tiny muted">
          <span class="hm-dot hm-insufficient"></span>证据不足
          <span class="hm-dot hm-learning"></span>待巩固
          <span class="hm-dot hm-mastered"></span>已掌握
        </span>
      </div>
      <div class="heatmap-grid">
        ${detail.kps.map((kp) => {
          const st = kp.independent.state || 'insufficient';
          const [, label] = stateLabel[st] || ['badge-neutral', '证据不足'];
          const pctStr = kp.independent.scorePct == null ? '—' : `${kp.independent.scorePct}%`;
          const targetId = kp.nextExerciseId || '';
          return `
          <button class="hm-tile hm-${st}" ${targetId ? `data-action="mastery-start" data-id="${targetId}"` : 'disabled'} title="${esc(kp.name)} · ${label}（独立 ${kp.independent.evidenceCount} 条 / 支架 ${kp.scaffold.evidenceCount} 条）${targetId ? '' : ' · 本知识点暂无未做题'}">
            <span class="hm-name">${esc(kp.name)}</span>
            <span class="hm-meta mono">${pctStr} · ${kp.independent.evidenceCount}/${detail.independentMinEvidence || 3}${targetId ? '' : ' · 已练完'}</span>
          </button>`;
        }).join('')}
      </div>
    </div>

    <div class="panel">
      <div class="kp-list">
        ${detail.kps.map((kp) => {
          const [badgeCls, badgeLabel] = stateLabel[kp.independent.state] || ['badge-neutral', '证据不足'];
          const remaining = Math.max(0, (detail.independentMinEvidence || 3) - kp.independent.evidenceCount);
          const independent = kp.independent.latest;
          const practice = kp.scaffold.latest;
          const practiceLabel = practice?.stage === 'correction' ? '最近一次订正' : '最近一次练习';
          return `
          <div class="kp-row">
            <div class="kp-head">
              <strong>${esc(kp.name)}</strong>
              <span class="badge ${badgeCls}">${badgeLabel}</span>
            </div>
            <div class="kp-bars">
              <span class="tiny muted">独立复测</span>
              <div class="kp-track"><div class="kp-fill" style="width:${kp.independent.scorePct == null ? 0 : Math.max(3, kp.independent.scorePct)}%"></div></div>
              <span class="tiny mono muted">${kp.independent.evidenceCount} 条 · ${kp.independent.scorePct == null ? '—' : `${kp.independent.scorePct}%`}</span>
              <span class="tiny muted">练习与订正</span>
              <div class="kp-track"><div class="kp-fill scaffold" style="width:${kp.scaffold.scorePct == null ? 0 : Math.max(3, kp.scaffold.scorePct)}%"></div></div>
              <span class="tiny mono muted">${kp.scaffold.evidenceCount} 条 · ${kp.scaffold.scorePct == null ? '—' : `${kp.scaffold.scorePct}%`}</span>
            </div>
            ${independent || practice ? `<div class="small">
              ${practice ? `${practiceLabel}${practice.score === 1 ? '达到本知识点要求' : '还需巩固'}。` : ''}
              ${independent ? `最近一次独立复测${independent.score === 1 ? '达到本知识点要求' : '还需巩固'}。` : '暂无独立复测证据。'}
            </div>` : ''}
            ${kp.independent.state === 'insufficient' && remaining > 0 ? `<div class="tiny muted">还差 ${remaining} 条独立复测证据才显示是否掌握。</div>` : ''}
            ${kp.nextExerciseId && independent?.score === 0 ? `<button class="btn btn-xs" data-action="mastery-start" data-id="${kp.nextExerciseId}">再练一道同知识点题</button>` : ''}
          </div>`;
        }).join('')}
      </div>
    </div>
    ${detail.recommend ? `
    <div class="panel" style="margin-top:16px">
      <div class="panel-head"><h3>推荐下一题</h3><span class="badge badge-info">${esc(detail.recommend.kpName)}</span></div>
      <div class="row" style="justify-content:space-between">
        <div>
          <div class="small"><span class="mono tiny muted">${esc(detail.recommend.code)}</span> ${esc(detail.recommend.title)}</div>
          <div class="tiny muted">${esc(detail.recommend.reason)}</div>
        </div>
        <button class="btn btn-primary" data-action="mastery-start" data-id="${detail.recommend.exerciseId}">开始这道题</button>
      </div>
    </div>` : ''}`;
  }

  return `
  <div class="page-header">
    <div><h1>掌握度</h1><p>${current ? `${esc(current.name)}：${current.evidenceCount} 条学习证据` : '按知识点看“独立掌握”与“在支架下进步”两条轨。'}</p></div>
    ${selectHtml}
  </div>
  ${body}`;
}
