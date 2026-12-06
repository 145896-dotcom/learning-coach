// 教学控制台子面板渲染器：草稿题全字段编辑器、新增草稿题表单、课堂 5 分钟投屏讲评与 AI 变式题采纳
import { esc, fmtTime, pct, hasUnbalancedDollar, staffPreviewRichText } from './helpers.js';
import { qrSvgHtml } from '../lib/qr-svg.js';

export function renderDraftExerciseEditor({ pe, editing, isDraft }) {
  if (!editing) return '';
  const checker = editing.checker || {};
  const hints = editing.hints || {};
  const rubricItems = Array.isArray(editing.rubric?.items) ? editing.rubric.items : [];
  const l1 = typeof hints.level1 === 'string' ? hints.level1 : (hints.level1?.text || '');
  const l2 = typeof hints.level2 === 'string' ? hints.level2 : (hints.level2?.text || '');
  const dis = isDraft ? '' : 'disabled';

  let kindFields = '';
  if (editing.kind === 'choice') {
    const opts = Array.isArray(checker.options) && checker.options.length
      ? checker.options
      : [{ id: 'A', text: '' }, { id: 'B', text: '' }, { id: 'C', text: '' }, { id: 'D', text: '' }];
    kindFields = `
      <div class="field">
        <span>单选题选项与标准答案</span>
        <div class="stack" style="gap:8px">
          ${opts.map((o, idx) => `
            <div class="row tight">
              <span class="mono tiny muted" style="width:24px">${esc(o.id || String.fromCharCode(65 + idx))}</span>
              <input type="text" class="grow" data-ex-opt="${esc(o.id || String.fromCharCode(65 + idx))}" value="${esc(o.text || '')}" placeholder="选项内容" ${dis}>
            </div>`).join('')}
        </div>
        <div class="row tight" style="margin-top:8px">
          <span class="tiny muted">标准答案：</span>
          <select id="ex-edit-answer" style="width:auto;min-width:96px" ${dis}>
            ${opts.map((o) => `<option value="${esc(o.id)}" ${String(checker.answer || '') === String(o.id) ? 'selected' : ''}>${esc(o.id)}</option>`).join('')}
          </select>
        </div>
      </div>`;
  } else if (editing.kind === 'numeric') {
    kindFields = `
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <label class="field" style="flex:1;min-width:120px;margin:0"><span>标准数值 (expected)</span><input type="number" step="any" id="ex-edit-expected" value="${esc(checker.expected ?? '')}" ${dis}></label>
        <label class="field" style="flex:1;min-width:120px;margin:0"><span>容差 (tolerance)</span><input type="number" step="any" id="ex-edit-tolerance" value="${esc(checker.tolerance ?? 0.01)}" ${dis}></label>
        <label class="field" style="flex:1;min-width:120px;margin:0"><span>单位 (unit)</span><input type="text" id="ex-edit-unit" value="${esc(checker.unit || '')}" placeholder="如 m/s" ${dis}></label>
      </div>`;
  } else if (editing.kind === 'program') {
    const fields = Array.isArray(checker.fields) ? checker.fields.join(', ') : (checker.field || '');
    kindFields = `
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <label class="field" style="flex:1;min-width:180px;margin:0"><span>变量名（逗号分隔）</span><input type="text" id="ex-edit-fields" value="${esc(fields)}" placeholder="如 score, late_days" ${dis}></label>
        <label class="field" style="flex:1;min-width:180px;margin:0"><span>参考条件表达式</span><input type="text" id="ex-edit-prog-expected" class="mono" value="${esc(checker.expected || '')}" placeholder="如 score >= 60" ${dis}></label>
      </div>`;
  }

  return `
    <div class="panel" style="margin-bottom:16px;border-color:var(--accent)">
      <div class="panel-head">
        <h3>${isDraft ? '编辑草稿题' : '查看题目（只读）'} · <span class="mono">${esc(editing.code)}</span> <span class="badge badge-neutral">${esc(editing.kind)}</span></h3>
        <div class="row tight">
          ${isDraft && !editing.signed ? `<button class="btn btn-sm" data-action="signoff-one" data-pack="${pe.pack.id}" data-id="${editing.id}">签认此题</button>` : ''}
          <button class="btn btn-sm btn-ghost" data-action="close-ex-editor">关闭</button>
        </div>
      </div>
      ${!isDraft ? '<div class="notice notice-warn" style="margin-bottom:12px">当前版本不是草稿，无法直接修改；请点右上角「新建草稿」后再编辑。</div>' : ''}
      <div class="field"><span>标题</span><input type="text" id="ex-edit-title" value="${esc(editing.title)}" ${dis}></div>
      <div class="field"><span>材料 / 题面背景</span><textarea id="ex-edit-material" rows="3" ${dis}>${esc(editing.material)}</textarea></div>
      <div class="field"><span>问题</span><textarea id="ex-edit-question" rows="2" ${dis}>${esc(editing.question)}</textarea></div>
      <div class="field"><span>作答要求</span><input type="text" id="ex-edit-requirement" value="${esc(editing.requirement)}" ${dis}></div>
      ${kindFields}
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <label class="field" style="flex:1;min-width:220px;margin:0"><span>一级提示 (L1)</span><input type="text" id="ex-edit-hint1" value="${esc(l1)}" placeholder="温和提醒核心概念或限定词" ${dis}></label>
        <label class="field" style="flex:1;min-width:220px;margin:0"><span>二级提示 (L2)</span><input type="text" id="ex-edit-hint2" value="${esc(l2)}" placeholder="指出边界或拆解方向" ${dis}></label>
      </div>
      <div class="field"><span>评分标准项（逗号分隔，用于复测与掌握度归因）</span><input type="text" id="ex-edit-rubric" value="${esc(rubricItems.map((r) => r.label).join('，'))}" placeholder="如：核心判断准确，边界条件完整" ${dis}></div>
      <div class="field"><span>讲评 / 参考解析</span><textarea id="ex-edit-commentary" rows="3" ${dis}>${esc(editing.commentary)}</textarea></div>
      <div class="staff-preview-box" id="ex-live-preview">
        <div class="row" style="justify-content:space-between;margin-bottom:8px">
          <span class="tiny muted">学生端实时排版预览（支持 $LaTeX$ 公式与代码块）</span>
          ${hasUnbalancedDollar(`${editing.material}\n${editing.question}\n${editing.commentary}`) ? '<span class="badge badge-warn">检测到未闭合的 $ 公式符</span>' : '<span class="badge badge-ok">公式语法闭合正常</span>'}
        </div>
        <div style="font-weight:620;margin-bottom:6px">${esc(editing.title)}</div>
        <div class="material-box">${staffPreviewRichText(editing.material)}</div>
        ${editing.question ? `<p class="small" style="margin:8px 0 0">${staffPreviewRichText(editing.question)}</p>` : ''}
      </div>
      <div class="panel" style="margin-top:12px;padding:12px 14px;background:var(--surface-2)">
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
          <span class="tiny muted" style="font-weight:600">🧪 实时试判沙盒：</span>
          <input type="text" id="ex-try-input" class="grow mono" placeholder="${editing.kind === 'choice' ? '输入选项字母如 A' : editing.kind === 'numeric' ? '输入模拟数值与单位如 9.8 m/s^2' : editing.kind === 'program' ? '输入模拟条件如 score >= 60' : '输入模拟学生作答…'}">
          <button type="button" class="btn btn-sm" data-action="try-exercise" data-id="${editing.id}">立即试判</button>
        </div>
        <div id="ex-try-result" class="tiny muted" style="margin-top:8px">支持直接测试上方刚改完的容差、单位、选项或条件表达式（无需先保存）。</div>
      </div>
      ${isDraft ? `<div class="row" style="justify-content:flex-end;margin-top:12px">
        <button class="btn btn-primary" data-action="save-exercise" data-id="${editing.id}">保存修改</button>
      </div>` : ''}
    </div>`;
}

export function renderNewExerciseForm({ pe, show }) {
  if (!show || !pe?.pack || pe.pack.status !== 'draft') return '';
  return `
    <div class="panel" style="margin-bottom:16px;border-color:var(--ok)">
      <div class="panel-head">
        <h3>+ 新建草稿题（加入 v${pe.pack.versionNo}）</h3>
        <button class="btn btn-sm btn-ghost" data-action="toggle-new-ex">收起</button>
      </div>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <label class="field" style="flex:1;min-width:120px;margin:0"><span>题号（留空自动）</span><input type="text" id="new-ex-code" placeholder="如 T-099"></label>
        <label class="field" style="flex:1;min-width:120px;margin:0"><span>角色</span><select id="new-ex-role"><option value="training">训练题</option><option value="retest">48h 复测题</option></select></label>
        <label class="field" style="flex:1;min-width:120px;margin:0"><span>题型</span><select id="new-ex-kind"><option value="choice">单选题</option><option value="numeric">数值题</option><option value="program">程序条件题</option><option value="open">开放题</option><option value="english">英文写作</option></select></label>
      </div>
      <div class="field"><span>标题（必填）</span><input type="text" id="new-ex-title" placeholder="简洁明确的考点标题"></div>
      <div class="field"><span>材料 / 题面背景</span><textarea id="new-ex-material" rows="2" placeholder="支持 $LaTeX$ 与代码块"></textarea></div>
      <div class="field"><span>问题（必填）</span><textarea id="new-ex-question" rows="2" placeholder="具体提问"></textarea></div>
      <div class="field"><span>参考解析</span><textarea id="new-ex-commentary" rows="2" placeholder="订正后向学生展示的解析（建议 ≥ 20 字）"></textarea></div>
      <div class="row" style="justify-content:flex-end">
        <button class="btn btn-primary" data-action="create-exercise" data-pack="${pe.pack.id}">创建并编辑详情</button>
      </div>
    </div>`;
}

export function renderAiVariantsBox(variants) {
  if (!Array.isArray(variants) || !variants.length) return '';
  return `
    <div class="panel" style="margin-bottom:16px">
      <div class="panel-head">
        <h3>AI 自动生成变式题审阅（Maker-Checker 双盲验算通过）</h3>
        <span class="tiny muted">共 ${variants.length} 道 · 一键采纳转正并签认至草稿包</span>
      </div>
      <div class="issue-list">
        ${variants.slice(0, 10).map((v) => `
          <div class="issue-row" style="cursor:default;align-items:center">
            <div style="min-width:0;flex:1">
              <div class="row tight" style="flex-wrap:wrap">
                <span class="mono tiny muted">${esc(v.code)}</span>
                <strong class="small">${esc(v.title)}</strong>
                ${v.kpName ? `<span class="badge badge-info">${esc(v.kpName)}</span>` : ''}
                ${v.adoptedInDraft ? '<span class="badge badge-ok">已在草稿签认</span>' : ''}
              </div>
              <div class="tiny muted" style="margin-top:3px">${esc(v.question.slice(0, 90))}${v.question.length > 90 ? '…' : ''} · ${fmtTime(v.generatedAt)}</div>
            </div>
            <button class="btn btn-sm ${v.adoptedInDraft ? '' : 'btn-primary'}" data-action="adopt-ai-variant" data-id="${v.exerciseId}">${v.adoptedInDraft ? '重新签认' : '采纳转正'}</button>
          </div>`).join('')}
      </div>
    </div>`;
}

export function renderProjectorView({ courseName, courseCode, ins }) {
  const top3 = [...(ins.exercises || [])]
    .filter((ex) => ex.attempted > 0)
    .sort((a, b) => (b.firstDeny / Math.max(1, b.attempted)) - (a.firstDeny / Math.max(1, a.attempted)) || b.needsHelp - a.needsHelp)
    .slice(0, 3);
  const errs = ins.errorBreakdown || [];
  const maxErr = Math.max(1, ...errs.map((e) => e.count || 0));
  const lanUrl = Array.isArray(ins.lanUrls) && ins.lanUrls.length
    ? `${ins.lanUrls[0]}/#course/${encodeURIComponent(courseCode)}`
    : '';
  return `
    <div class="projector-stage">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px">
        <div>
          <span class="badge badge-info">课堂 5 分钟投屏讲评模式 · 已隐去全部学生编号</span>
          <h2 style="margin:6px 0 0;font-size:22px">${esc(courseName)} · 本周高频卡点复盘</h2>
        </div>
        <div class="row tight">
          <a class="btn btn-sm" href="/#course/${encodeURIComponent(courseCode)}" target="_blank" rel="noopener">🔬 打开学生端动态演示台 ↗</a>
          <button class="btn btn-sm btn-primary" data-action="toggle-projector">退出投屏视图</button>
        </div>
      </div>

      ${lanUrl ? `
      <div class="projector-card" style="margin-bottom:14px">
        <div class="row" style="justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
          <div>
            <span class="badge badge-ok">纯本地离线二维码 · 同局域网手机扫码直达本课</span>
            <div class="mono" style="font-size:16px;font-weight:650;margin:8px 0 6px">${esc(lanUrl)}</div>
            <button type="button" class="btn btn-xs" data-action="copy-lan-url" data-url="${esc(lanUrl)}">📋 一键复制课堂链接</button>
          </div>
          <div>${qrSvgHtml(lanUrl, { size: 120, label: '课堂局域网扫码链接' })}</div>
        </div>
      </div>` : ''}

      ${errs.length ? `
      <div class="projector-card" style="margin-bottom:14px">
        <h3 style="margin:0 0 10px">班级高频错因分布（匿名汇总）</h3>
        ${errs.map((e) => `
          <div class="ops-bar-row">
            <span class="small">${esc(e.label)}</span>
            <div class="ops-bar-track"><div class="ops-bar-fill" style="width:${Math.max(8, Math.round((e.count / maxErr) * 100))}%"></div></div>
            <span class="mono small">${e.count} 次</span>
          </div>`).join('')}
      </div>` : ''}

      <div class="stack">
        ${top3.length ? top3.map((ex, idx) => {
          const errRate = ex.attempted ? Math.round((ex.firstDeny / ex.attempted) * 100) : 0;
          return `
          <div class="projector-card">
            <div class="row" style="justify-content:space-between;margin-bottom:8px;flex-wrap:wrap;gap:8px">
              <div class="row tight">
                <span class="badge badge-danger">TOP ${idx + 1} 卡点</span>
                <strong style="font-size:16px">${esc(ex.code)} · ${esc(ex.title)}</strong>
              </div>
              <span class="mono small">首答错误率 <strong>${errRate}%</strong>（${ex.firstDeny}/${ex.attempted}）· 提示率 ${pct(ex.hintRate)}</span>
            </div>
            ${ex.material ? `<div class="material-box" style="margin-bottom:8px">${staffPreviewRichText(ex.material)}</div>` : ''}
            ${ex.question ? `<p style="margin:0;font-size:15px">${staffPreviewRichText(ex.question)}</p>` : ''}
          </div>`;
        }).join('') : '<div class="empty">当前课程尚无足够的匿名作答数据用于投屏讲评。</div>'}
      </div>
    </div>`;
}
