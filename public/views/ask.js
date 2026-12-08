import { state, esc, richText, fmtTime, getDraft } from '../lib/core.js';
import { renderLabLauncherBtn, renderInlineLabDrawer } from '../lib/interactive-lab.js';

export function renderAskView() {
  const items = state.customQuestions || [];
  const active = items.find((i) => i.id === state.activeCustomId) || null;

  return `
  <div class="page-header">
    <div>
      <h1>问自己的一道题</h1>
      <p>把课本或作业里卡住的题粘贴进来，并写下你的初步思路；AI 老师不会直接给答案，而是一步步追问带你把题做出来。</p>
    </div>
    ${active ? `<div class="row tight">
      <button class="btn btn-sm" data-action="ask-export-md" data-id="${active.id}">导出 Markdown</button>
      <button class="btn btn-sm btn-ghost" data-action="ask-delete" data-id="${active.id}">删除此题</button>
      <button class="btn btn-sm" data-action="ask-new">+ 提一道新题</button>
    </div>` : ''}
  </div>

  ${active ? `
  <div class="attempt-studio">
    <div class="attempt-col-left">
      <div class="panel">
        <div class="panel-head">
          <h3>原题与你的初步尝试</h3>
          <div class="row tight">
            ${renderLabLauncherBtn(active.courseId || '')}
            ${active.resolved ? '<span class="badge badge-ok">已独立解决</span>' : '<span class="badge badge-info">陪练中</span>'}
          </div>
        </div>
        <div class="material-box">${richText(active.prompt)}</div>
        ${renderInlineLabDrawer(active.courseId || '')}
        <div class="tiny muted" style="margin:12px 0 6px">你的初步尝试</div>
        <div class="material-box" style="border-left-color:var(--border-strong)">${richText(active.firstTry)}</div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>写下你最终想通的解答</h3>
          <span class="tiny muted">${active.kpName ? `已关联考点：${esc(active.kpName)}` : '完成后归档并可加入复习'}</span>
        </div>
        ${active.resolved ? `
          <div class="material-box" style="border-left-color:var(--ok)">${richText(active.correction)}</div>
        ` : (() => {
          const courseKps = active.courseId ? (state.askCourseKps?.[active.courseId] || []) : [];
          return `
          <div class="field">
            <textarea id="ask-correction" rows="3" placeholder="想通以后，把你自己的完整解法或订正写在这里…（Ctrl+Enter 归档 · 本机自动暂存）">${esc(getDraft(`ask-corr:${active.id}`))}</textarea>
          </div>
          ${courseKps.length ? `
          <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px">
            <select id="ask-resolve-kp" aria-label="关联知识点" style="max-width:260px">
              <option value="">关联课程知识点（可选）</option>
              ${courseKps.map((k) => `<option value="${k.id}" ${active.kpId === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
            </select>
            <label class="row tight small">
              <input type="checkbox" id="ask-add-review" checked>
              <span>归档后加入间隔复习队列</span>
            </label>
          </div>` : ''}
          <div class="row" style="justify-content:flex-end">
            <button class="btn btn-primary" data-action="ask-resolve" data-id="${active.id}">标记为已想通</button>
          </div>`;
        })()}
      </div>
    </div>

    <div class="attempt-col-right">
      <div class="panel">
        <div class="panel-head"><h3>AI 老师苏格拉底引导</h3><span class="tiny muted">共 ${active.turns.length} 轮</span></div>
        <div class="timeline">
          ${active.turns.map((t) => `
            <div class="turn-card">
              ${t.studentText ? `<div class="tiny muted" style="margin-bottom:6px">你的回复：${esc(t.studentText)}</div>` : ''}
              ${t.observation ? `<div class="small" style="color:var(--ink-2)">${richText(t.observation)}</div>` : ''}
              ${t.question ? `<div class="turn-q">${richText(t.question)}</div>` : ''}
              <div class="tiny muted" style="margin-top:6px">${fmtTime(t.createdAt)} · ${t.source === 'model' ? 'AI 老师' : '规则引导'}</div>
            </div>`).join('')}
        </div>
      </div>

      ${!active.resolved ? `
      <div class="panel">
        <div class="panel-head"><h3>继续回复 AI 老师</h3></div>
        <div class="field">
          <textarea id="ask-reply" rows="3" placeholder="回答上面的这一个问题，写下你往前推进的一步…（Ctrl+Enter 发送 · 本机自动暂存）">${esc(getDraft(`ask-reply:${active.id}`))}</textarea>
        </div>
        <div class="row" style="justify-content:flex-end">
          <button class="btn btn-primary" data-action="ask-send" data-id="${active.id}">发送想法</button>
        </div>
      </div>` : ''}
    </div>
  </div>` : `
  <div class="panel" style="margin-bottom:16px">
    <div class="panel-head"><h3>提交一道自带题目</h3><span class="tiny muted">先写思路，再开启引导</span></div>
    <div class="field">
      <span>所属课程（可选）</span>
      ${(() => {
        const savedCourse = getDraft('ask:course') || '';
        return `<select id="ask-course">
        <option value="" ${!savedCourse ? 'selected' : ''}>通用 / 其他课程</option>
        ${(state.courses || []).map((c) => `<option value="${esc(c.code)}" ${savedCourse === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      </select>`;
      })()}
    </div>
    <div class="field">
      <span>题目内容 <span class="hint">支持粘贴文字、代码或 LaTeX 公式（如 $\\lim_{x\\to 0}$）· 本机自动暂存</span></span>
      <textarea id="ask-prompt" rows="4" placeholder="把让你卡住的题目完整粘贴在这里…">${esc(getDraft('ask:prompt'))}</textarea>
    </div>
    <div class="field">
      <span>你的初步尝试或卡点 <span class="hint">必填：至少写一句你目前想到的方向或卡在哪一步</span></span>
      <textarea id="ask-first-try" rows="3" placeholder="例如：我列出了方程，但不知道这一步边界条件怎么代入…">${esc(getDraft('ask:firstTry'))}</textarea>
    </div>
    ${!state.learner?.consentShare ? `
    <div class="notice notice-info" style="margin-bottom:14px">
      <label class="row" style="align-items:flex-start;gap:8px;flex-wrap:nowrap">
        <input type="checkbox" id="ask-consent-share" style="margin-top:4px;flex:none" ${state.consentDraft ? 'checked' : ''}>
        <span>同意保存这道自带题与引导记录（可随时在「隐私与同意」页导出或删除）。</span>
      </label>
    </div>` : ''}
    <div class="row" style="justify-content:flex-end">
      <button class="btn btn-primary" data-action="ask-create">请 AI 老师引导我</button>
    </div>
  </div>`}

  ${items.length ? `
  <div class="panel" style="margin-top:16px">
    <div class="panel-head"><h3>我的提问记录</h3><span class="tiny muted">共 ${items.length} 题</span></div>
    <div class="issue-list">
      ${items.map((item) => `
        <button class="issue-row" data-action="ask-open" data-id="${item.id}">
          <span class="issue-title">${esc(item.prompt.slice(0, 60))}${item.prompt.length > 60 ? '…' : ''}</span>
          <span class="tiny muted">${item.turns.length} 轮</span>
          ${item.resolved ? '<span class="badge badge-ok">已解决</span>' : '<span class="badge badge-warn">进行中</span>'}
        </button>`).join('')}
    </div>
  </div>` : ''}`;
}
