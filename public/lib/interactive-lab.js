// 多学科「点击即演」交互式动态原理沙盒引擎（v10）
// 覆盖 8 大引擎 × 17 门课程：纯 Canvas/SVG 离线 60fps 渲染，严守防泄密边界
import { state, esc, isLabAllowed, isInteractiveFormula } from './core.js';
import { isReducedMotion } from './motion.js';

export { isLabAllowed, isInteractiveFormula };

export const LAB_ENGINES = {
  calculus: {
    title: '高等数学 · 微积分动态实验室',
    modes: [
      { id: 'limit', label: '左右极限逼近', p1: '参数 b', p2: '常数 a' },
      { id: 'derivative', label: '导数动态切线', p1: '切点 x₀', p2: '增量 Δx' },
      { id: 'integral', label: '黎曼定积分', p1: '分割数 n', p2: '积分上限' },
    ],
  },
  physics: {
    title: '物理与工科电磁 · 动态仿真台',
    modes: [
      { id: 'oscillator', label: '弹簧振子能量', p1: '劲度 k', p2: '振幅 A' },
      { id: 'collision', label: '双球碰撞守恒', p1: '质量比 m₁/m₂', p2: '恢复系数 e' },
      { id: 'transformer', label: '电磁变压波形', p1: '匝数比 N₁/N₂', p2: '频率 f' },
    ],
  },
  linalg: {
    title: '线性代数 · 空间变换与秩沙盒',
    modes: [
      { id: 'transform', label: '满秩线性变换 (r=2)', p1: '旋转 / 剪切', p2: '缩放因子' },
      { id: 'collapse', label: '降秩坍缩直线 (r=1)', p1: '方向角 θ', p2: '投影进度' },
    ],
  },
  probability: {
    title: '概率统计 · 样本空间裁剪实验室',
    modes: [
      { id: 'conditional', label: '条件概率 P(A|B)', p1: 'P(B) 占比', p2: '条件聚焦度' },
      { id: 'sampling', label: '不放回概率树', p1: '红球比例', p2: '样本总数' },
    ],
  },
  cs408: {
    title: '计算机 408 · 代码与系统状态机',
    modes: [
      { id: 'stepper', label: '循环边界与短路', p1: '边界符 </≤', p2: '短路开关' },
      { id: 'ds', label: '栈与二叉树遍历', p1: '遍历方式', p2: '演示节奏' },
      { id: 'os', label: '进程五状态调度', p1: '时间片 q', p2: 'I/O 阻塞率' },
      { id: 'network', label: '分组交换流水线', p1: '分组切片数', p2: '链路速率' },
      { id: 'cpu', label: '冯·诺依曼指令周期', p1: '主频节奏', p2: '流水阶段' },
    ],
  },
  chemistry: {
    title: '大学化学 · 微观分子碰撞与平衡箱',
    modes: [
      { id: 'equilibrium', label: '活化碰撞与平衡', p1: '温度 T (K)', p2: '反应物浓度 c' },
    ],
  },
  language: {
    title: '语言与逻辑 · 句法活用与欧拉图',
    modes: [
      { id: 'japanese', label: '日语活用与助词弧', p1: '动词类别', p2: '活用形态' },
      { id: 'logic', label: '限定词光谱与欧拉圈', p1: '限定强度', p2: '命题圆心距' },
    ],
  },
  humanities: {
    title: '人文通识 · 证据张力与历史时空轴',
    modes: [
      { id: 'evidence', label: '史料—推论证据标尺', p1: '旁证补充度', p2: '推论外延' },
      { id: 'timeline', label: '近现代时空分水岭', p1: '历史阶段', p2: '视野缩放' },
    ],
  },
};

export function inferLabSpec({ raw = '', kind = '', courseCode = '' } = {}) {
  const r = String(raw || '');
  const c = String(courseCode || state.course || '').toLowerCase();

  if (kind === 'japanese' || c === 'japanese') {
    return { engine: 'language', mode: 'japanese' };
  }
  if (kind === 'code') {
    if (c === 'data-structures') return { engine: 'cs408', mode: 'ds' };
    if (c === 'operating-systems') return { engine: 'cs408', mode: 'os' };
    if (c === 'computer-networks') return { engine: 'cs408', mode: 'network' };
    if (c === 'computer-organization') return { engine: 'cs408', mode: 'cpu' };
    return { engine: 'cs408', mode: 'stepper' };
  }

  // 公式内容优先识别
  if (/\\int|定积分|黎曼/.test(r)) return { engine: 'calculus', mode: 'integral' };
  if (/\\lim|\\to|分段|cases|e\^/.test(r)) return { engine: 'calculus', mode: 'limit' };
  if (/f'\(|\\frac\{d|导数|切线|x²|x\^2/.test(r)) return { engine: 'calculus', mode: 'derivative' };
  if (/F\s*=\s*-?k\s*x|E_k|弹簧|简谐/.test(r)) return { engine: 'physics', mode: 'oscillator' };
  if (/\\Delta\s*t|碰撞|mv/.test(r)) return { engine: 'physics', mode: 'collision' };
  if (/匝|电压|变压器|400V|\\omega/.test(r)) return { engine: 'physics', mode: 'transformer' };
  if (/\[\[|\\times|r\(|\\det|bmatrix|pmatrix|矩阵/.test(r)) {
    return { engine: 'linalg', mode: /\[\[1,\s*2\],\s*\[2,\s*4\]\]|r\(/.test(r) ? 'collapse' : 'transform' };
  }
  if (/P\(|E\(|D\(|概率|贝叶斯/.test(r)) return { engine: 'probability', mode: 'conditional' };
  if (/&&|\|\||score|stock|late_days|for\s*\(/.test(r)) return { engine: 'cs408', mode: 'stepper' };

  // 按课程兜底映射
  const courseMap = {
    calculus: { engine: 'calculus', mode: 'limit' },
    physics: { engine: 'physics', mode: 'oscillator' },
    'engineering-physics': { engine: 'physics', mode: 'transformer' },
    'linear-algebra': { engine: 'linalg', mode: 'transform' },
    probability: { engine: 'probability', mode: 'conditional' },
    programming: { engine: 'cs408', mode: 'stepper' },
    'data-structures': { engine: 'cs408', mode: 'ds' },
    'operating-systems': { engine: 'cs408', mode: 'os' },
    'computer-networks': { engine: 'cs408', mode: 'network' },
    'computer-organization': { engine: 'cs408', mode: 'cpu' },
    chemistry: { engine: 'chemistry', mode: 'equilibrium' },
    japanese: { engine: 'language', mode: 'japanese' },
    english: { engine: 'language', mode: 'logic' },
    'academic-writing': { engine: 'language', mode: 'logic' },
    reading: { engine: 'humanities', mode: 'evidence' },
    history: { engine: 'humanities', mode: 'timeline' },
    military: { engine: 'humanities', mode: 'timeline' },
  };
  return courseMap[c] || { engine: 'calculus', mode: 'limit' };
}

export function presetParamsFromExercise(ex, spec) {
  const mat = `${ex?.material || ''} ${ex?.question || ''}`;
  let p1 = 50;
  let p2 = 50;
  if (spec.engine === 'physics' && spec.mode === 'collision') {
    const masses = [...mat.matchAll(/(\d+(?:\.\d+)?)\s*\\?,?\s*(?:\\mathrm\{)?kg/gi)].map((m) => Number(m[1]));
    if (masses.length >= 2 && masses[1] > 0) {
      const ratio = Math.max(0.5, Math.min(4, masses[0] / masses[1]));
      p1 = Math.round(((ratio - 0.5) / 3.5) * 100);
    }
    if (/完全非弹性|粘在一起/.test(mat)) p2 = 0;
    else if (/完全弹性/.test(mat)) p2 = 100;
  } else if (spec.engine === 'physics' && spec.mode === 'transformer') {
    const m = mat.match(/匝数之比[^\d]*(\d+(?:\.\d+)?)/);
    if (m) p1 = Math.max(0, Math.min(100, Math.round(((Math.min(4, Number(m[1]) / 10) - 0.4) / 3.6) * 100)));
  } else if (spec.engine === 'cs408' && spec.mode === 'stepper') {
    if (/<=|>=/.test(mat)) p1 = 75;
    else if (/[<>]/.test(mat)) p1 = 25;
    if (/x\s*=\s*0/.test(mat)) p2 = 80;
  } else if (spec.engine === 'probability') {
    const pm = mat.match(/(?:概率|P\s*\([^)]*\)\s*=)\s*(0?\.\d+|\d+%)/i);
    if (pm) {
      const val = pm[1].endsWith('%') ? Number(pm[1].slice(0, -1)) : Math.round(Number(pm[1]) * 100);
      if (Number.isFinite(val)) p1 = Math.max(5, Math.min(95, val));
    }
  } else if (spec.engine === 'calculus') {
    const xm = mat.match(/x\s*(?:=|\\to|→)\s*(-?\d+(?:\.\d+)?)/i);
    if (xm) {
      const xVal = Number(xm[1]);
      if (Number.isFinite(xVal)) p1 = Math.max(10, Math.min(90, Math.round(50 + xVal * 10)));
    }
  } else if (spec.engine === 'chemistry') {
    if (/升温|加热|吸热/.test(mat)) p1 = 78;
    else if (/降温|放热/.test(mat)) p1 = 24;
    if (/加压|增大压强/.test(mat)) p2 = 80;
  }
  return { p1, p2 };
}

function isAnswerRevealed() {
  if (state.nav === 'courses' && state.subview === 'exercise') return false;
  if (state.nav === 'courses' && state.subview === 'attempt' && !state.reference) return false;
  return true;
}

export function openLabFromTrigger({ kind = '', raw = '', courseCode = '' } = {}) {
  if (!isLabAllowed(state)) return false;
  const spec = inferLabSpec({ kind, raw, courseCode });
  const preset = presetParamsFromExercise(state.exercise, spec);
  state.lab = {
    open: true,
    engine: spec.engine,
    mode: spec.mode,
    raw: String(raw || '').slice(0, 180),
    playing: true,
    step: 0,
    p1: preset.p1,
    p2: preset.p2,
  };
  return true;
}

export function renderLabLauncherBtn(courseCode = '') {
  if (!isLabAllowed(state)) return '';
  const open = Boolean(state.lab?.open);
  return `<button type="button" class="btn btn-sm btn-ghost lab-launch-btn ${open ? 'is-open' : ''}" data-action="toggle-lab" data-course="${esc(courseCode || state.course || '')}" title="展开当前学科的参数化动态原理沙盒">🔬 ${open ? '收起动态演示' : '动态原理演示'}</button>`;
}

function activeModeMeta() {
  const eng = LAB_ENGINES[state.lab?.engine] || LAB_ENGINES.calculus;
  const mode = eng.modes.find((m) => m.id === state.lab?.mode) || eng.modes[0];
  return { eng, mode };
}

export function renderInlineLabDrawer(courseCode = '') {
  if (!state.lab?.open || !isLabAllowed(state)) return '';
  if (!state.lab.engine) {
    const spec = inferLabSpec({ courseCode });
    state.lab.engine = spec.engine;
    state.lab.mode = spec.mode;
  }
  const { eng, mode } = activeModeMeta();
  const hasRawTex = Boolean(state.lab.raw && !state.lab.raw.includes('\n'));
  const hasScratch = state.nav === 'courses' && (state.subview === 'exercise' || state.subview === 'attempt');

  return `
  <section class="lab-drawer" id="interactive-lab-drawer" aria-label="交互式动态原理沙盒">
    <div class="lab-head">
      <div class="lab-head-main">
        <strong class="lab-title">${esc(eng.title)}</strong>
        <span class="badge badge-info">原理沙盒 · 不代算本题答案</span>
        ${hasRawTex ? `<code class="lab-raw-pill">${esc(state.lab.raw.slice(0, 48))}${state.lab.raw.length > 48 ? '…' : ''}</code>` : ''}
      </div>
      <div class="lab-head-actions">
        ${hasScratch ? '<button type="button" class="lab-btn" data-action="lab-note-to-scratch" title="将当前参数与实验观察记录到演算草稿纸">📝 记入草稿</button>' : ''}
        ${hasRawTex && hasScratch ? '<button type="button" class="lab-btn" data-action="lab-copy-tex" title="将此公式复制到下方演算草稿纸">填入公式</button>' : ''}
        <button type="button" class="lab-btn" data-action="close-lab" aria-label="收起动态演示">✕ 收起</button>
      </div>
    </div>

    <div class="lab-modes" role="tablist" aria-label="演示模式切换">
      ${eng.modes.map((m) => `
        <button type="button" class="lab-mode-pill ${m.id === mode.id ? 'active' : ''}" data-action="lab-mode" data-engine="${esc(state.lab.engine)}" data-mode="${esc(m.id)}">${esc(m.label)}</button>`).join('')}
    </div>

    <div class="lab-canvas-wrap">
      <canvas id="lab-canvas" width="680" height="248" aria-label="${esc(eng.title)}动态画布"></canvas>
    </div>

    <div class="lab-controls">
      <div class="lab-transport">
        <button type="button" class="lab-btn" data-action="lab-play">${state.lab.playing ? '⏸ 暂停' : '▶ 播放'}</button>
        <button type="button" class="lab-btn" data-action="lab-step">⏭ 单步</button>
        <button type="button" class="lab-btn" data-action="lab-reset">↺ 重置</button>
      </div>
      <div class="lab-sliders">
        <label class="lab-slider-field">
          <span>${esc(mode.p1)}：<strong id="lab-p1-val" class="mono">${state.lab.p1}</strong></span>
          <input type="range" id="lab-p1" class="lab-slider" min="0" max="100" value="${state.lab.p1}">
        </label>
        <label class="lab-slider-field">
          <span>${esc(mode.p2)}：<strong id="lab-p2-val" class="mono">${state.lab.p2}</strong></span>
          <input type="range" id="lab-p2" class="lab-slider" min="0" max="100" value="${state.lab.p2}">
        </label>
      </div>
    </div>
    <div class="lab-caption tiny muted" id="lab-caption">拖动滑块或点击单步，观察参数变化对过程与规律的影响。</div>
  </section>`;
}

/* ==================== 60fps Canvas 渲染引擎 ==================== */

let labRaf = 0;
let labTime = 0;
let chemParticles = null;
let labThemeCleanup = null;

export function stopLabCanvas() {
  if (labRaf) {
    cancelAnimationFrame(labRaf);
    labRaf = 0;
  }
  if (labThemeCleanup) {
    labThemeCleanup();
    labThemeCleanup = null;
  }
}

function getThemePalette() {
  const isDark = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';
  return {
    isDark,
    bg: isDark ? '#181a20' : '#f8f9fb',
    grid: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(17,19,24,0.07)',
    axis: isDark ? 'rgba(255,255,255,0.28)' : 'rgba(17,19,24,0.28)',
    ink: isDark ? '#edeef2' : '#111318',
    muted: isDark ? '#989ca8' : '#5c6070',
    accent: isDark ? '#8486f5' : '#5b5bd6',
    accentSoft: isDark ? 'rgba(132,134,245,0.20)' : 'rgba(91,91,214,0.14)',
    ok: isDark ? '#3dd68c' : '#18794e',
    okSoft: isDark ? 'rgba(61,214,140,0.20)' : 'rgba(24,121,78,0.14)',
    warn: isDark ? '#f5a524' : '#ad5700',
    warnSoft: isDark ? 'rgba(245,165,36,0.22)' : 'rgba(173,87,0,0.14)',
    danger: isDark ? '#f26a6f' : '#c62a2f',
    dangerSoft: isDark ? 'rgba(242,106,111,0.22)' : 'rgba(198,42,47,0.14)',
  };
}

function setCaption(text) {
  const el = typeof document !== 'undefined' ? document.getElementById('lab-caption') : null;
  if (el && el.textContent !== text) el.textContent = text;
}

function drawGrid(ctx, w, h, ox, oy, sx, sy, c) {
  ctx.strokeStyle = c.grid;
  ctx.lineWidth = 1;
  for (let x = ox % sx; x < w; x += sx) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = oy % sy; y < h; y += sy) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  ctx.strokeStyle = c.axis;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(w, oy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ox, 0); ctx.lineTo(ox, h); ctx.stroke();
}

function drawCalculus(ctx, w, h, t, p1, p2, mode, c) {
  const ox = w * 0.42;
  const oy = h * 0.68;
  const sx = 56;
  const sy = 44;
  drawGrid(ctx, w, h, ox, oy, sx, sy, c);

  if (mode === 'limit') {
    const b = 0.4 + (p1 / 100) * 2.2;
    const a = 0.4 + (p2 / 100) * 2.2;
    const fLeft = (x) => (Math.abs(x) < 1e-4 ? b : (Math.exp(b * x) - 1) / x);
    const fRight = (x) => a + 0.35 * b * x * x;

    // 左支 x < 0
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let px = 12; px < ox - 2; px += 2) {
      const x = (px - ox) / sx;
      const y = oy - fLeft(x) * sy;
      if (px === 12) ctx.moveTo(px, y); else ctx.lineTo(px, y);
    }
    ctx.stroke();

    // 右支 x >= 0
    ctx.strokeStyle = c.ok;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let px = ox; px < w - 12; px += 2) {
      const x = (px - ox) / sx;
      const y = oy - fRight(x) * sy;
      if (px === ox) ctx.moveTo(px, y); else ctx.lineTo(px, y);
    }
    ctx.stroke();

    // 左右逼近双动点
    const prog = (t * 0.45) % 1;
    const dx = Math.max(0.04, 1.8 * ((1 - prog) ** 1.8));
    const lx = -dx;
    const rx = dx;
    const ly = fLeft(lx);
    const ry = fRight(rx);

    ctx.fillStyle = c.accent;
    ctx.beginPath(); ctx.arc(ox + lx * sx, oy - ly * sy, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c.warn;
    ctx.beginPath(); ctx.arc(ox + rx * sx, oy - ry * sy, 5.5, 0, Math.PI * 2); ctx.fill();

    // 端点圆圈（连续 vs 跳跃间断）
    const continuous = Math.abs(a - b) < 0.12;
    ctx.beginPath(); ctx.arc(ox, oy - b * sy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = continuous ? c.ok : c.bg; ctx.fill();
    ctx.strokeStyle = c.accent; ctx.lineWidth = 2; ctx.stroke();

    ctx.beginPath(); ctx.arc(ox, oy - a * sy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = c.ok; ctx.fill();

    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`x→0⁻: f(x) ≈ ${ly.toFixed(2)} (趋近 b=${b.toFixed(2)})`, 14, 22);
    ctx.fillText(`x→0⁺: f(x) ≈ ${ry.toFixed(2)} (趋近 a=${a.toFixed(2)})`, 14, 40);
    ctx.fillStyle = continuous ? c.ok : c.warn;
    ctx.fillText(continuous ? '✓ a ≈ b：左右极限相等，函数在 x=0 连续' : '⚡ a ≠ b：存在跳跃间断，试调滑块令 a = b', 14, 58);
    setCaption('蓝点从 x→0⁻ 沿 (e^(bx)-1)/x 逼近，橙点从 x→0⁺ 沿 a+0.35bx² 逼近；调节 a 与 b 观察连续条件。');
    return;
  }

  if (mode === 'derivative') {
    const x0 = -1.6 + (p1 / 100) * 3.2;
    const hVal = 0.06 + (p2 / 100) * 1.4 * (0.55 + 0.45 * Math.cos(t * 1.2));
    const f = (x) => 0.45 * x * x - 0.2 * x;
    const df = (x) => 0.9 * x - 0.2;

    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let px = 12; px < w - 12; px += 2) {
      const x = (px - ox) / sx;
      const y = oy - f(x) * sy;
      if (px === 12) ctx.moveTo(px, y); else ctx.lineTo(px, y);
    }
    ctx.stroke();

    const y0 = f(x0);
    const x1 = x0 + hVal;
    const y1 = f(x1);
    const secantSlope = (y1 - y0) / hVal;
    const tanSlope = df(x0);

    // 割线
    ctx.strokeStyle = c.warn;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ox + (x0 - 1.5) * sx, oy - (y0 - 1.5 * secantSlope) * sy);
    ctx.lineTo(ox + (x0 + 2.2) * sx, oy - (y0 + 2.2 * secantSlope) * sy);
    ctx.stroke();
    ctx.setLineDash([]);

    // 切线
    ctx.strokeStyle = c.ok;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ox + (x0 - 1.8) * sx, oy - (y0 - 1.8 * tanSlope) * sy);
    ctx.lineTo(ox + (x0 + 1.8) * sx, oy - (y0 + 1.8 * tanSlope) * sy);
    ctx.stroke();

    // 增量直角三角形
    ctx.strokeStyle = c.muted;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ox + x0 * sx, oy - y0 * sy);
    ctx.lineTo(ox + x1 * sx, oy - y0 * sy);
    ctx.lineTo(ox + x1 * sx, oy - y1 * sy);
    ctx.stroke();

    ctx.fillStyle = c.ok;
    ctx.beginPath(); ctx.arc(ox + x0 * sx, oy - y0 * sy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c.warn;
    ctx.beginPath(); ctx.arc(ox + x1 * sx, oy - y1 * sy, 4.5, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`x₀ = ${x0.toFixed(2)}  Δx = ${hVal.toFixed(2)}`, 14, 22);
    ctx.fillStyle = c.warn;
    ctx.fillText(`割线差商 Δy/Δx = ${secantSlope.toFixed(2)}`, 14, 40);
    ctx.fillStyle = c.ok;
    ctx.fillText(`导数切线 f'(x₀) = ${tanSlope.toFixed(2)}`, 14, 58);
    setCaption('观察 Δx → 0 时橙色割线如何向绿色切线收拢：导数即差商的极限斜率。');
    return;
  }

  // integral: 黎曼定积分矩形面积逼近
  const n = Math.max(4, Math.round(4 + (p1 / 100) * 44));
  const bLim = 0.8 + (p2 / 100) * 2.4;
  const f = (x) => 0.35 * x * x + 0.6;
  const exact = (0.35 / 3) * (bLim ** 3) + 0.6 * bLim;
  const dx = bLim / n;
  let sum = 0;

  for (let i = 0; i < n; i += 1) {
    const xm = (i + 0.5) * dx;
    const hVal = f(xm);
    sum += hVal * dx;
    const rx = ox + i * dx * sx;
    const rw = dx * sx;
    const rh = hVal * sy;
    ctx.fillStyle = c.accentSoft;
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 1;
    ctx.fillRect(rx, oy - rh, Math.max(1, rw - 1), rh);
    ctx.strokeRect(rx, oy - rh, Math.max(1, rw - 1), rh);
  }

  ctx.strokeStyle = c.ok;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (let px = ox - 40; px < w - 16; px += 2) {
    const x = (px - ox) / sx;
    const y = oy - f(x) * sy;
    if (px === ox - 40) ctx.moveTo(px, y); else ctx.lineTo(px, y);
  }
  ctx.stroke();

  ctx.fillStyle = c.ink;
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(`分割数 n = ${n} · 区间 [0, ${bLim.toFixed(2)}]`, 14, 22);
  ctx.fillText(`黎曼中点和 ≈ ${sum.toFixed(3)} · 精确积分 = ${exact.toFixed(3)}`, 14, 40);
  setCaption('调大分割数 n，观察细窄矩形面积和逐步逼近绿色曲线下的精确积分面积。');
}

function drawPhysics(ctx, w, h, t, p1, p2, mode, c) {
  if (mode === 'oscillator') {
    const k = 1 + (p1 / 100) * 8;
    const A = 28 + (p2 / 100) * 78;
    const omega = Math.sqrt(k);
    const x = A * Math.cos(omega * t * 1.4);
    const v = -A * omega * Math.sin(omega * t * 1.4);
    const eqX = w * 0.28;
    const massX = eqX + x;
    const trackY = h * 0.32;

    // 墙面与平衡位置虚线
    ctx.strokeStyle = c.axis;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(26, trackY - 26); ctx.lineTo(26, trackY + 26); ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(eqX, 18); ctx.lineTo(eqX, h * 0.56); ctx.stroke();
    ctx.setLineDash([]);

    // 弹簧折线
    ctx.strokeStyle = c.muted;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const coils = 10;
    const span = massX - 18 - 26;
    ctx.moveTo(26, trackY);
    for (let i = 1; i < coils; i += 1) {
      const px = 26 + (span * i) / coils;
      const py = trackY + (i % 2 === 0 ? -10 : 10);
      ctx.lineTo(px, py);
    }
    ctx.lineTo(massX - 18, trackY);
    ctx.stroke();

    // 质点滑块
    ctx.fillStyle = c.accent;
    ctx.beginPath();
    ctx.roundRect(massX - 18, trackY - 16, 36, 32, 7);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.fillText('m', massX - 5, trackY + 4);

    // 受力矢量 F=-kx（红）与速度矢量 v（绿）
    const fLen = (-x / Math.max(A, 1)) * 48;
    ctx.strokeStyle = c.danger;
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(massX, trackY - 24); ctx.lineTo(massX + fLen, trackY - 24); ctx.stroke();
    const vLen = (v / Math.max(A * omega, 1)) * 48;
    ctx.strokeStyle = c.ok;
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(massX, trackY + 26); ctx.lineTo(massX + vLen, trackY + 26); ctx.stroke();

    // 右侧：动能 Ek 与势能 Ep 滚动波形
    const gx = w * 0.54;
    const gw = w * 0.42;
    const gy = h * 0.84;
    const gh = h * 0.54;
    ctx.strokeStyle = c.border;
    ctx.strokeRect(gx, gy - gh, gw, gh);

    const plotEnergy = (isKinetic, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= 80; i += 1) {
        const dt = (i / 80) * 4.5;
        const ph = omega * (t * 1.4 - (4.5 - dt));
        const ratio = isKinetic ? (Math.sin(ph) ** 2) : (Math.cos(ph) ** 2);
        const px = gx + (i / 80) * gw;
        const py = gy - ratio * (gh - 12) - 6;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    };
    plotEnergy(true, c.ok);
    plotEnergy(false, c.warn);

    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`F = -kx  |  x = ${(x / 40).toFixed(2)}`, 16, h - 38);
    ctx.fillStyle = c.ok; ctx.fillText('— 动能 Ek（过 x=0 最大）', gx, 22);
    ctx.fillStyle = c.warn; ctx.fillText('— 势能 Ep（端点最大）', gx + 150, 22);
    setCaption('红箭头为回复力 F=-kx，绿箭头为速度 v；质点经平衡位置 x=0 时弹性势能全部转化为动能。');
    return;
  }

  if (mode === 'collision') {
    const m1 = 0.5 + (p1 / 100) * 3.5;
    const m2 = 1.0;
    const e = p2 / 100;
    const v1i = 2.4;
    const v2i = 0;
    const v1f = ((m1 - e * m2) * v1i) / (m1 + m2);
    const v2f = ((1 + e) * m1 * v1i) / (m1 + m2);

    const cycle = (t * 0.55) % 2.4;
    const hitT = 1.0;
    const xHit = w * 0.44;
    const x1 = cycle < hitT ? xHit - 24 - (hitT - cycle) * 110 : xHit - 24 + (cycle - hitT) * v1f * 46;
    const x2 = cycle < hitT ? xHit + 24 : xHit + 24 + (cycle - hitT) * v2f * 46;
    const cy = h * 0.42;

    ctx.strokeStyle = c.axis;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(20, cy + 28); ctx.lineTo(w - 20, cy + 28); ctx.stroke();

    const r1 = 15 + m1 * 3;
    const r2 = 18;
    ctx.fillStyle = c.accent;
    ctx.beginPath(); ctx.arc(Math.max(30, Math.min(w - 40, x1)), cy, r1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c.ok;
    ctx.beginPath(); ctx.arc(Math.max(40, Math.min(w - 30, x2)), cy, r2, 0, Math.PI * 2); ctx.fill();

    // 动量与机械能对比条
    const keBefore = 0.5 * m1 * v1i * v1i;
    const keAfter = 0.5 * m1 * v1f * v1f + 0.5 * m2 * v2f * v2f;
    const keRatio = Math.max(0, Math.min(1, keAfter / keBefore));
    const barX = 24;
    const barY = h - 56;
    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`质量比 m₁/m₂=${m1.toFixed(1)} · 恢复系数 e=${e.toFixed(2)} (${e < 0.08 ? '完全非弹性粘合' : e > 0.92 ? '完全弹性' : '一般碰撞'})`, barX, 24);
    ctx.fillStyle = c.accentSoft; ctx.fillRect(barX, barY, 220, 12);
    ctx.fillStyle = c.accent; ctx.fillRect(barX, barY, 220, 12);
    ctx.fillStyle = c.ink; ctx.fillText('总动量 p：恒定守恒 100%', barX + 230, barY + 10);

    ctx.fillStyle = c.warnSoft; ctx.fillRect(barX, barY + 22, 220, 12);
    ctx.fillStyle = c.warn; ctx.fillRect(barX, barY + 22, 220 * keRatio, 12);
    ctx.fillStyle = c.ink;
    const keLabel = isAnswerRevealed()
      ? `碰后机械能留存 ${(keRatio * 100).toFixed(0)}%（损失 ${((1 - keRatio) * 100).toFixed(0)}%）`
      : '碰后机械能留存 ?%（订正解锁参考答案后揭晓精确数值）';
    ctx.fillText(keLabel, barX + 230, barY + 32);
    setCaption('已按题面参数预载初始态势；拖动恢复系数 e（0=完全非弹性粘合，1=完全弹性），观察动量始终守恒而机械能损耗随 e 变化。');
    return;
  }

  // transformer: 理想变压器交流波形
  const ratio = 0.4 + (p1 / 100) * 3.6; // N1/N2
  const freq = 1 + (p2 / 100) * 2.5;
  const midY = h * 0.54;
  drawGrid(ctx, w, h, 40, midY, 48, 36, c);

  const drawWave = (amp, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let x = 20; x < w - 20; x += 3) {
      const y = midY - Math.sin((x - 20) * 0.025 * freq - t * 3.2) * amp;
      if (x === 20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  const a1 = 68;
  const a2 = Math.min(82, a1 / ratio);
  drawWave(a1, c.accent);
  drawWave(a2, c.ok);
  ctx.fillStyle = c.ink;
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(`匝数比 N₁/N₂ = ${ratio.toFixed(2)}  →  U₁/U₂ = N₁/N₂`, 16, 22);
  ctx.fillStyle = c.accent; ctx.fillText('— 一次侧电压 u₁(t)', 16, 40);
  ctx.fillStyle = c.ok; ctx.fillText(`— 二次侧电压 u₂(t)（幅值 ${(1 / ratio).toFixed(2)}×）`, 160, 40);
  setCaption('调节匝数比 N₁/N₂，直观对比理想变压器一、二次侧正弦电压幅值缩放与同频磁通耦合。');
}

function drawLinalg(ctx, w, h, t, p1, p2, mode, c) {
  const ox = w * 0.5;
  const oy = h * 0.52;
  const scale = 34;
  const anim = 0.5 - 0.5 * Math.cos(t * 1.15);

  let a; let b; let cc; let d;
  if (mode === 'collapse') {
    const theta = (p1 / 100) * Math.PI * 0.8 + 0.15;
    const prog = (p2 / 100) * 0.5 + anim * 0.5;
    const ux = Math.cos(theta);
    const uy = Math.sin(theta);
    // 线性插值 I -> 秩 1 投影矩阵 u u^T
    a = 1 + (ux * ux * 1.6 - 1) * prog;
    b = (ux * uy * 1.6) * prog;
    cc = (ux * uy * 1.6) * prog;
    d = 1 + (uy * uy * 1.6 - 1) * prog;
  } else {
    const shear = ((p1 - 50) / 50) * 1.1;
    const s = 0.7 + (p2 / 100) * 0.8;
    a = 1 + (s - 1) * anim;
    b = shear * anim;
    cc = -0.35 * shear * anim;
    d = 1 + (0.95 * s - 1) * anim;
  }

  const mapPt = (x, y) => [ox + (a * x + b * y) * scale, oy - (cc * x + d * y) * scale];

  // 原参考淡网格
  drawGrid(ctx, w, h, ox, oy, scale, scale, c);

  // 变换后网格线
  ctx.strokeStyle = c.accentSoft;
  ctx.lineWidth = 1.2;
  for (let i = -4; i <= 4; i += 1) {
    const [x1, y1] = mapPt(i, -4);
    const [x2, y2] = mapPt(i, 4);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    const [x3, y3] = mapPt(-4, i);
    const [x4, y4] = mapPt(4, i);
    ctx.beginPath(); ctx.moveTo(x3, y3); ctx.lineTo(x4, y4); ctx.stroke();
  }

  // 单位正方形像（面积 = |det|）
  const p00 = mapPt(0, 0);
  const p10 = mapPt(1, 0);
  const p11 = mapPt(1, 1);
  const p01 = mapPt(0, 1);
  ctx.fillStyle = c.warnSoft;
  ctx.beginPath();
  ctx.moveTo(...p00); ctx.lineTo(...p10); ctx.lineTo(...p11); ctx.lineTo(...p01);
  ctx.closePath(); ctx.fill();

  // 基向量 i_hat（绿）与 j_hat（红）
  ctx.strokeStyle = c.ok; ctx.lineWidth = 2.8;
  ctx.beginPath(); ctx.moveTo(...p00); ctx.lineTo(...p10); ctx.stroke();
  ctx.strokeStyle = c.danger; ctx.lineWidth = 2.8;
  ctx.beginPath(); ctx.moveTo(...p00); ctx.lineTo(...p01); ctx.stroke();

  const det = a * d - b * cc;
  ctx.fillStyle = c.ink;
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(`M = [[${a.toFixed(2)}, ${b.toFixed(2)}], [${cc.toFixed(2)}, ${d.toFixed(2)}]]`, 14, 22);
  ctx.fillStyle = Math.abs(det) < 0.12 ? c.danger : c.ok;
  ctx.fillText(`det(M) = ${det.toFixed(2)} · 秩 r ≈ ${Math.abs(det) < 0.12 ? '1（空间降维坍缩）' : '2（满秩张成平面）'}`, 14, 40);
  setCaption('绿色与红色箭头分别是基向量 î、ĵ 经矩阵变换后的落点；当两列线性相关时，整个平面坍缩为一条直线（det=0）。');
}

function drawProbability(ctx, w, h, t, p1, p2, mode, c) {
  if (mode === 'conditional') {
    const pB = 0.2 + (p1 / 100) * 0.65;
    const focus = p2 / 100; // 0 = 全样本空间 Ω, 1 = 裁剪聚焦到 B
    const pAgivenB = 0.62;
    const pAgivenNotB = 0.28;

    const padX = 48;
    const padY = 48;
    const boxW = w - padX * 2;
    const boxH = h - padY - 34;

    const bWidth = boxW * (pB + (1 - pB) * focus);
    const notBWidth = boxW - bWidth;

    // 区域 B
    ctx.fillStyle = c.accentSoft;
    ctx.fillRect(padX, padY, bWidth, boxH);
    // 区域 A ∩ B
    ctx.fillStyle = c.okSoft;
    ctx.fillRect(padX, padY + boxH * (1 - pAgivenB), bWidth, boxH * pAgivenB);
    ctx.strokeStyle = c.ok;
    ctx.lineWidth = 2;
    ctx.strokeRect(padX, padY + boxH * (1 - pAgivenB), bWidth, boxH * pAgivenB);

    // 区域 B̅（随聚焦渐隐）
    if (notBWidth > 2) {
      ctx.globalAlpha = Math.max(0.12, 1 - focus * 0.88);
      ctx.fillStyle = c.grid;
      ctx.fillRect(padX + bWidth, padY, notBWidth, boxH);
      ctx.fillStyle = c.warnSoft;
      ctx.fillRect(padX + bWidth, padY + boxH * (1 - pAgivenNotB), notBWidth, boxH * pAgivenNotB);
      ctx.globalAlpha = 1;
    }

    ctx.strokeStyle = c.axis;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(padX, padY, boxW, boxH);

    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`P(B) = ${pB.toFixed(2)} · P(AB) = ${(pB * pAgivenB).toFixed(2)} · P(A|B) = P(AB)/P(B) = ${pAgivenB.toFixed(2)}`, 16, 22);
    ctx.fillStyle = c.ok;
    ctx.fillText(`A ∩ B`, padX + 10, padY + boxH - 12);
    if (notBWidth > 54) {
      ctx.fillStyle = c.muted;
      ctx.fillText(`B̅ 区域`, padX + bWidth + 8, padY + 20);
    }
    setCaption('向右拖动「条件聚焦度」滑块，将全样本空间 Ω 裁剪放大为已知事件 B，直观理解条件概率即面积归一化。');
    return;
  }

  // sampling: 不放回摸球概率树
  const total = Math.max(4, Math.round(4 + (p2 / 100) * 6));
  const red = Math.max(1, Math.min(total - 1, Math.round((p1 / 100) * total)));
  const white = total - red;
  const pR1 = red / total;
  const pR2givenR1 = (red - 1) / (total - 1);

  const rootX = 76;
  const midX = w * 0.44;
  const endX = w * 0.8;
  const cy = h * 0.54;

  const drawBranch = (x1, y1, x2, y2, label, color, active) => {
    ctx.strokeStyle = active ? color : c.axis;
    ctx.lineWidth = active ? 2.6 : 1.5;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.fillStyle = active ? color : c.muted;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(label, (x1 + x2) * 0.5 - 22, (y1 + y2) * 0.5 - 6);
  };

  drawBranch(rootX, cy, midX, cy - 54, `红 ${red}/${total}`, c.danger, true);
  drawBranch(rootX, cy, midX, cy + 54, `白 ${white}/${total}`, c.muted, false);
  drawBranch(midX, cy - 54, endX, cy - 82, `再红 ${red - 1}/${total - 1}`, c.ok, true);
  drawBranch(midX, cy - 54, endX, cy - 26, `转白 ${white}/${total - 1}`, c.muted, false);

  for (const [x, y, col] of [[rootX, cy, c.accent], [midX, cy - 54, c.danger], [midX, cy + 54, c.muted], [endX, cy - 82, c.ok], [endX, cy - 26, c.muted]]) {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = c.ink;
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(`袋中 ${red} 红 ${white} 白（共 ${total} 球）不放回：P(第二次红 | 第一次红) = ${pR2givenR1.toFixed(2)}`, 16, 22);
  ctx.fillText(`连续两红 P(R₁R₂) = ${(pR1 * pR2givenR1).toFixed(3)}`, 16, 40);
  setCaption('不放回抽样会改变第二次抽样的分母与分子（样本总量减 1），调节红球数与总数观察分支权重变化。');
}

function drawCs408(ctx, w, h, t, p1, p2, mode, stepCount, c) {
  if (mode === 'stepper') {
    const inclusive = p1 >= 50;
    const shortCircuit = p2 >= 50;
    const arr = [10, 20, 30, 40, 50];
    const limit = inclusive ? 5 : 4;
    const idx = (Math.floor(t * 1.4) + stepCount) % (limit + 2);
    const outOfBounds = idx >= arr.length;

    const startX = 48;
    const cellW = 72;
    const cy = 96;
    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`循环边界演示：for (i = 0; i ${inclusive ? '<=' : '<'} ${inclusive ? 5 : 5}; i++)  |  当前 i = ${idx}`, 16, 24);

    for (let i = 0; i < 6; i += 1) {
      const x = startX + i * (cellW + 8);
      const isOobCell = i === 5;
      const isCur = i === idx;
      ctx.fillStyle = isCur ? (isOobCell ? c.dangerSoft : c.accentSoft) : (isOobCell ? c.grid : c.bg);
      ctx.strokeStyle = isCur ? (isOobCell ? c.danger : c.accent) : c.axis;
      ctx.lineWidth = isCur ? 2.4 : 1.2;
      ctx.beginPath(); ctx.roundRect(x, cy, cellW, 42, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = isOobCell ? c.danger : c.ink;
      ctx.fillText(isOobCell ? '越界!' : `a[${i}]=${arr[i]}`, x + 10, cy + 25);
    }

    // 下方：短路求值开关电路图
    const sy = 192;
    ctx.fillStyle = c.ink;
    ctx.fillText(`短路求值：(x != 0) && (10 / x > 1)   设 x = ${shortCircuit ? '0（左侧为假，短路截断！）' : '2（左侧为真，继续右算）'}`, 16, sy - 22);
    ctx.strokeStyle = shortCircuit ? c.danger : c.ok;
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(26, sy); ctx.lineTo(180, sy); ctx.stroke();
    // 开关
    ctx.beginPath();
    ctx.moveTo(180, sy);
    ctx.lineTo(240, shortCircuit ? sy - 18 : sy);
    ctx.stroke();
    ctx.strokeStyle = shortCircuit ? c.muted : c.ok;
    ctx.setLineDash(shortCircuit ? [4, 4] : []);
    ctx.beginPath(); ctx.moveTo(240, sy); ctx.lineTo(420, sy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = shortCircuit ? c.ok : c.accent;
    ctx.fillText(shortCircuit ? '✓ 跳过 10/0，不崩溃' : '→ 计算 10/2 > 1 为真', 432, sy + 4);
    setCaption(outOfBounds ? '注意：使用 <= 导致指针触及 a[5] 越界区域！切换滑块对比 < 与 <= 及 && 短路保护。' : '观察指针 i 逐格推进，以及左侧条件为假时 && 短路如何断开电路避免除零。');
    return;
  }

  if (mode === 'ds') {
    const orders = [
      { name: '前序 (根左右)', seq: [0, 1, 3, 4, 2, 5, 6] },
      { name: '中序 (左根右)', seq: [3, 1, 4, 0, 5, 2, 6] },
      { name: '后序 (左右根)', seq: [3, 4, 1, 5, 6, 2, 0] },
      { name: '层序 (BFS)', seq: [0, 1, 2, 3, 4, 5, 6] },
    ];
    const ord = orders[Math.min(3, Math.floor((p1 / 100) * 4))];
    const curStep = (Math.floor(t * (0.8 + p2 / 60)) + stepCount) % ord.seq.length;
    const activeNode = ord.seq[curStep];
    const visited = new Set(ord.seq.slice(0, curStep + 1));

    const nodes = [
      { id: 0, label: 'A', x: w * 0.5, y: 62 },
      { id: 1, label: 'B', x: w * 0.32, y: 124 },
      { id: 2, label: 'C', x: w * 0.68, y: 124 },
      { id: 3, label: 'D', x: w * 0.22, y: 192 },
      { id: 4, label: 'E', x: w * 0.42, y: 192 },
      { id: 5, label: 'F', x: w * 0.58, y: 192 },
      { id: 6, label: 'G', x: w * 0.78, y: 192 },
    ];
    const edges = [[0, 1], [0, 2], [1, 3], [1, 4], [2, 5], [2, 6]];

    for (const [u, v] of edges) {
      ctx.strokeStyle = visited.has(v) ? c.accent : c.axis;
      ctx.lineWidth = visited.has(v) ? 2.2 : 1.4;
      ctx.beginPath(); ctx.moveTo(nodes[u].x, nodes[u].y); ctx.lineTo(nodes[v].x, nodes[v].y); ctx.stroke();
    }
    for (const nd of nodes) {
      const isCur = nd.id === activeNode;
      const isVis = visited.has(nd.id);
      ctx.fillStyle = isCur ? c.ok : (isVis ? c.accentSoft : c.bg);
      ctx.strokeStyle = isCur ? c.ok : (isVis ? c.accent : c.axis);
      ctx.lineWidth = isCur ? 2.8 : 1.6;
      ctx.beginPath(); ctx.arc(nd.x, nd.y, 17, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = isCur ? '#ffffff' : c.ink;
      ctx.font = 'bold 13px ui-monospace, monospace';
      ctx.fillText(nd.label, nd.x - 5, nd.y + 4);
    }

    const seqText = ord.seq.slice(0, curStep + 1).map((i) => nodes[i].label).join(' → ');
    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`${ord.name} 遍历序列：${seqText}`, 16, 24);
    setCaption('拖动左侧滑块切换前序/中序/后序/层序，观察树节点的访问点亮顺序。');
    return;
  }

  if (mode === 'os') {
    const states = [
      { id: 'new', label: '新建', x: 78, y: 118 },
      { id: 'ready', label: '就绪', x: 224, y: 118 },
      { id: 'run', label: '运行', x: 392, y: 74 },
      { id: 'block', label: '阻塞', x: 392, y: 176 },
      { id: 'exit', label: '终止', x: 562, y: 118 },
    ];
    const path = [0, 1, 2, 3, 1, 2, 4];
    const cur = path[(Math.floor(t * (0.9 + p1 / 90)) + stepCount) % path.length];
    const edges = [[0, 1], [1, 2], [2, 1], [2, 3], [3, 1], [2, 4]];

    for (const [u, v] of edges) {
      ctx.strokeStyle = c.axis;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(states[u].x, states[u].y); ctx.lineTo(states[v].x, states[v].y); ctx.stroke();
    }
    states.forEach((st, idx) => {
      const active = idx === cur;
      ctx.fillStyle = active ? c.accent : c.bg;
      ctx.strokeStyle = active ? c.accent : c.axis;
      ctx.lineWidth = active ? 2.6 : 1.5;
      ctx.beginPath(); ctx.roundRect(st.x - 36, st.y - 18, 72, 36, 9); ctx.fill(); ctx.stroke();
      ctx.fillStyle = active ? '#ffffff' : c.ink;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(st.label, st.x - 13, st.y + 4);
    });
    ctx.fillStyle = c.ink;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`进程 P₁ 当前状态：${states[cur].label}（时间片 q=${Math.round(10 + p1 * 0.5)}ms · 阻塞不可直接跳运行）`, 16, 24);
    setCaption('核心规律：阻塞态等待 I/O 完成后必须先回到「就绪态」排队，不能直接跳回「运行态」。');
    return;
  }

  if (mode === 'network') {
    const pkts = Math.max(2, Math.round(2 + (p1 / 100) * 4));
    const speed = 0.6 + (p2 / 100) * 1.4;
    const prog = (t * 0.35 * speed) % 1;
    const hops = ['主机 A', '路由器 R₁', '路由器 R₂', '主机 B'];
    const xs = [68, 240, 412, 584];

    // 链路与节点
    for (const [rowY, label] of [[84, '报文交换（整块串行）'], [172, `分组交换（切 ${pkts} 片并行流水）`]]) {
      ctx.fillStyle = c.muted;
      ctx.font = '12px sans-serif';
      ctx.fillText(label, 16, rowY - 26);
      ctx.strokeStyle = c.axis;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(xs[0], rowY); ctx.lineTo(xs[3], rowY); ctx.stroke();
      xs.forEach((x, idx) => {
        ctx.fillStyle = c.bg; ctx.strokeStyle = c.accent; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(x, rowY, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (rowY === 84) {
          ctx.fillStyle = c.ink; ctx.font = '11px sans-serif';
          ctx.fillText(hops[idx], x - 18, rowY + 26);
        }
      });
    }

    // 上排：整块报文逐跳串行
    const msgX = xs[0] + prog * (xs[3] - xs[0]);
    ctx.fillStyle = c.warn;
    ctx.beginPath(); ctx.roundRect(msgX - 24, 72, 48, 24, 5); ctx.fill();

    // 下排：多分组并行流水线
    for (let i = 0; i < pkts; i += 1) {
      const pProg = Math.max(0, Math.min(1, prog * 1.55 - i * (0.35 / pkts)));
      const px = xs[0] + pProg * (xs[3] - xs[0]);
      ctx.fillStyle = i % 2 === 0 ? c.accent : c.ok;
      ctx.beginPath(); ctx.roundRect(px - 10, 162, 20, 20, 4); ctx.fill();
    }
    setCaption('分组交换将大报文切分为小分组后在多段链路形成存储转发流水线，显著缩短端到端总时延。');
    return;
  }

  // cpu: 冯·诺依曼取指译码执行通路
  const stages = [
    { name: 'PC 取址', x: 76, y: 126 },
    { name: '主存 / IR', x: 222, y: 126 },
    { name: '控制器 CU', x: 368, y: 126 },
    { name: '运算器 ALU', x: 514, y: 126 },
  ];
  const cur = (Math.floor(t * (1 + p1 / 80)) + stepCount) % stages.length;
  for (let i = 0; i < stages.length - 1; i += 1) {
    ctx.strokeStyle = i < cur ? c.ok : c.axis;
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(stages[i].x + 48, 126); ctx.lineTo(stages[i + 1].x - 48, 126); ctx.stroke();
  }
  stages.forEach((st, idx) => {
    const active = idx === cur;
    ctx.fillStyle = active ? c.accent : c.bg;
    ctx.strokeStyle = active ? c.accent : c.axis;
    ctx.lineWidth = active ? 2.6 : 1.5;
    ctx.beginPath(); ctx.roundRect(st.x - 48, st.y - 24, 96, 48, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = active ? '#ffffff' : c.ink;
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(st.name, st.x - 30, st.y + 4);
  });
  ctx.fillStyle = c.ink;
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(`指令周期阶段 ${cur + 1}/4：${stages[cur].name}（存储程序 · 按地址顺序取指执行）`, 16, 26);
  setCaption('冯·诺依曼机核心特征：程序与数据同存主存，CPU 按 PC 指针循环执行取指→译码→执行→写回。');
}

function drawChemistry(ctx, w, h, t, p1, p2, c) {
  const tempK = Math.round(280 + (p1 / 100) * 320);
  const conc = 0.5 + (p2 / 100) * 2.0;
  const speedScale = 0.6 + (p1 / 100) * 2.2;
  const count = Math.round(12 + conc * 10);

  if (!chemParticles || chemParticles.length !== 36) {
    chemParticles = Array.from({ length: 36 }, (_, i) => ({
      x: 30 + ((i * 73) % 300),
      y: 44 + ((i * 53) % 160),
      vx: ((i % 2 === 0 ? 1 : -1) * (1.2 + (i % 5) * 0.35)),
      vy: ((i % 3 === 0 ? 1 : -1) * (1.1 + (i % 4) * 0.32)),
      prod: i % 3 === 0,
    }));
  }

  const boxW = w * 0.52;
  ctx.strokeStyle = c.axis;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(18, 34, boxW, h - 52);

  for (let i = 0; i < Math.min(count, chemParticles.length); i += 1) {
    const pt = chemParticles[i];
    const px = 28 + Math.abs(((pt.x + t * pt.vx * 36 * speedScale) % ((boxW - 20) * 2)) - (boxW - 20));
    const py = 44 + Math.abs(((pt.y + t * pt.vy * 36 * speedScale) % ((h - 72) * 2)) - (h - 72));
    ctx.fillStyle = pt.prod ? c.ok : c.accent;
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
    if (tempK > 430 && i % 5 === 0) {
      ctx.strokeStyle = c.warn;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(px, py, 9 + Math.sin(t * 8 + i) * 2, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // 右侧：正逆反应速率收敛平衡曲线
  const gx = boxW + 42;
  const gw = w - gx - 18;
  const gy = h - 32;
  const gh = h - 80;
  ctx.strokeStyle = c.axis;
  ctx.strokeRect(gx, gy - gh, gw, gh);
  const eqY = gy - gh * (0.35 + (p1 / 100) * 0.32);

  ctx.strokeStyle = c.accent; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 50; i += 1) {
    const u = i / 50;
    const y = eqY - Math.exp(-u * 4.2) * (gh * 0.42);
    if (i === 0) ctx.moveTo(gx + u * gw, y); else ctx.lineTo(gx + u * gw, y);
  }
  ctx.stroke();

  ctx.strokeStyle = c.ok; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 50; i += 1) {
    const u = i / 50;
    const y = eqY + Math.exp(-u * 4.2) * (gh * 0.34);
    if (i === 0) ctx.moveTo(gx + u * gw, y); else ctx.lineTo(gx + u * gw, y);
  }
  ctx.stroke();

  ctx.fillStyle = c.ink;
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(`T = ${tempK} K · 浓度倍率 ${conc.toFixed(1)}×`, 18, 22);
  ctx.fillText('v正 = v逆（动态平衡）', gx, 22);
  setCaption('升高温度增加活化分子百分数（橙色碰撞环增多），提高浓度增加单位体积碰撞频率，最终正逆速率相等达到动态平衡。');
}

function drawLanguage(ctx, w, h, t, p1, p2, mode, stepCount, c) {
  if (mode === 'japanese') {
    const groups = [
      { name: '五段動詞（例：動く・弾く）', forms: ['辞書形：動く', 'ます形：動きます (u→i)', 'て形：動いて (い音便)', 'ない形：動かない (u→a)'] },
      { name: '一段動詞（例：食べる）', forms: ['辞書形：食べる', 'ます形：食べます (去る)', 'て形：食べて (去る+て)', 'ない形：食べない (去る+ない)'] },
      { name: '特殊五段（例：要る・帰る）', forms: ['辞書形：要る (いる)', 'ます形：要ります (r行五段)', 'て形：要って (促音便)', 'ない形：要らない (非一段！)'] },
    ];
    const grp = groups[Math.min(2, Math.floor((p1 / 100) * 3))];
    const cur = (Math.floor((p2 / 100) * 4) + stepCount) % 4;

    ctx.fillStyle = c.ink;
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(grp.name, 20, 28);

    grp.forms.forEach((f, idx) => {
      const x = 20 + idx * ((w - 40) / 4);
      const active = idx === cur;
      ctx.fillStyle = active ? c.accent : c.bg;
      ctx.strokeStyle = active ? c.accent : c.axis;
      ctx.lineWidth = active ? 2.4 : 1.2;
      ctx.beginPath(); ctx.roundRect(x, 54, (w - 64) / 4, 58, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = active ? '#ffffff' : c.ink;
      ctx.font = '12px sans-serif';
      ctx.fillText(f.split('：')[0], x + 10, 76);
      ctx.fillText(f.split('：')[1] || '', x + 10, 96);
    });

    // 助词格关系修饰弧线
    const sy = 186;
    const tokens = ['主題 / 対象（は・が）', '目的語（を）', '時点（とき）', '述語（動詞）'];
    const xs = [88, 250, 392, 548];
    tokens.forEach((tk, i) => {
      ctx.fillStyle = i === 3 ? c.okSoft : c.accentSoft;
      ctx.strokeStyle = i === 3 ? c.ok : c.accent;
      ctx.beginPath(); ctx.roundRect(xs[i] - 64, sy - 16, 128, 32, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = c.ink; ctx.font = '11.5px sans-serif';
      ctx.fillText(tk, xs[i] - 52, sy + 4);
      if (i < 3) {
        ctx.strokeStyle = c.accent; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(xs[i], sy - 16);
        ctx.quadraticCurveTo((xs[i] + xs[3]) * 0.5, sy - 58 + i * 10, xs[3] - 12, sy - 16);
        ctx.stroke();
      }
    });
    setCaption('切换动词类别与活用形态滑块，区分普通一段动词与「要る・帰る」等特殊五段动词的词尾音便规律。');
    return;
  }

  // logic: 英语限定词光谱 + 学术写作欧拉圆环
  const strength = p1 / 100;
  const dist = (p2 / 100) * 140;

  // 上部：限定词光谱
  const barX = 24;
  const barW = w - 48;
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  grad.addColorStop(0, c.ok);
  grad.addColorStop(0.5, c.warn);
  grad.addColorStop(1, c.danger);
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.roundRect(barX, 34, barW, 12, 6); ctx.fill();
  const knobX = barX + strength * barW;
  ctx.fillStyle = c.ink;
  ctx.beginPath(); ctx.arc(knobX, 40, 8, 0, Math.PI * 2); ctx.fill();
  ctx.font = '12px sans-serif';
  ctx.fillText('审慎限定 (some / may)', barX, 24);
  ctx.fillText('绝对断言 (all / never / must)', barX + barW - 164, 24);

  // 下部：S 与 P 欧拉圆环
  const cy = 158;
  const cx1 = w * 0.5 - dist * 0.5;
  const cx2 = w * 0.5 + dist * 0.5;
  ctx.fillStyle = c.accentSoft; ctx.strokeStyle = c.accent; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(cx1, cy, 56, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = c.okSoft; ctx.strokeStyle = c.ok; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(cx2, cy, 56, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

  ctx.fillStyle = c.ink; ctx.font = 'bold 13px ui-monospace, monospace';
  ctx.fillText('S', cx1 - 24, cy + 4);
  ctx.fillText('P', cx2 + 16, cy + 4);
  const rel = dist < 24 ? '全称包含 (SAP：所有 S 都是 P)' : dist > 110 ? '全称互斥 (SEP：所有 S 都不是 P)' : '交叉相交 (SIP / SOP：有的 S 是/不是 P)';
  ctx.font = '12px sans-serif';
  ctx.fillText(`欧拉关系：${rel}`, 24, h - 14);
  setCaption('拖动「命题圆心距」观察 SAP / SEP / SIP / SOP 逻辑关系与矛盾律；越绝对的断言需要越完整的证据覆盖。');
}

function drawHumanities(ctx, w, h, t, p1, p2, mode, c) {
  if (mode === 'evidence') {
    const support = 0.25 + (p1 / 100) * 0.65;
    const claim = 0.45 + (p2 / 100) * 0.5;
    const cx = w * 0.5;
    const cy = h * 0.54;
    const rClaim = 34 + claim * 68;
    const rEvid = 26 + support * 64;

    ctx.fillStyle = c.warnSoft; ctx.strokeStyle = c.warn; ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.arc(cx, cy, rClaim, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = c.okSoft; ctx.strokeStyle = c.ok; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(cx, cy, Math.min(rClaim, rEvid), 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    const gap = Math.max(0, Math.round((1 - Math.min(1, rEvid / rClaim)) * 100));
    ctx.fillStyle = c.ink;
    ctx.font = '12px sans-serif';
    ctx.fillText(`实线绿圈 = 现有史料直接支撑域 · 虚线橙圈 = 外推结论域`, 18, 24);
    ctx.fillStyle = gap > 12 ? c.warn : c.ok;
    ctx.fillText(gap > 12 ? `⚠ 待补证缺口约 ${gap}%（需核查孤证、作者立场与统计口径）` : '✓ 证据链基本覆盖结论边界', 18, 44);
    setCaption('调节「旁证补充度」与「推论外延」，体会孤证不立、作者立场滤镜与结论范围限定。');
    return;
  }

  // timeline: 近现代史与国防时空卷轴
  const milestones = [
    { yr: '1840', title: '晚清变局', desc: '鸦片战争 · 半殖民地半封建开端' },
    { yr: '1911', title: '辛亥革命', desc: '推翻帝制 · 民主共和观念深入人心' },
    { yr: '1919', title: '五四运动', desc: '新民主主义革命开端 · 思想大觉醒' },
    { yr: '1937', title: '全民族抗战', desc: '抗日民族统一战线 · 持久战思想' },
    { yr: '1949', title: '新中国成立', desc: '民族独立人民解放 · 社会主义建设' },
  ];
  const activeIdx = Math.min(milestones.length - 1, Math.floor((p1 / 100) * milestones.length));
  const y = 94;
  ctx.strokeStyle = c.axis; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(52, y); ctx.lineTo(w - 52, y); ctx.stroke();

  milestones.forEach((m, i) => {
    const x = 52 + (i * (w - 104)) / (milestones.length - 1);
    const active = i === activeIdx;
    ctx.fillStyle = active ? c.accent : c.bg;
    ctx.strokeStyle = active ? c.accent : c.axis;
    ctx.lineWidth = active ? 3 : 1.8;
    ctx.beginPath(); ctx.arc(x, y, active ? 11 : 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = active ? c.accent : c.ink;
    ctx.font = active ? 'bold 13px ui-monospace, monospace' : '12px ui-monospace, monospace';
    ctx.fillText(m.yr, x - 16, y - 18);
    ctx.font = '11.5px sans-serif';
    ctx.fillText(m.title, x - 24, y + 28);
  });

  const cur = milestones[activeIdx];
  ctx.fillStyle = c.accentSoft;
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.roundRect(36, 152, w - 72, 64, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = c.ink;
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText(`${cur.yr} · ${cur.title}`, 54, 178);
  ctx.fillStyle = c.muted;
  ctx.font = '12.5px sans-serif';
  ctx.fillText(cur.desc, 54, 200);
  setCaption('拖动「历史阶段」滑块在关键分水岭间平滑切换，建立时间—事件—历史定性三维坐标。');
}

export function mountLabCanvas() {
  stopLabCanvas();
  if (typeof document === 'undefined' || !state.lab?.open) return;
  const canvas = document.getElementById('lab-canvas');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reduced = isReducedMotion();
  let lastTs = performance.now();

  const drawOnce = (now) => {
    if (!canvas.isConnected || !state.lab?.open) {
      stopLabCanvas();
      return false;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    if (state.lab.playing && !reduced && !document.hidden) {
      labTime += dt;
    }

    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || 680));
    const cssH = 248;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = getThemePalette();
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const { engine, mode, p1, p2, step } = state.lab;
    const tEff = labTime + (step || 0) * 0.45;
    if (engine === 'calculus') drawCalculus(ctx, cssW, cssH, tEff, p1, p2, mode, palette);
    else if (engine === 'physics') drawPhysics(ctx, cssW, cssH, tEff, p1, p2, mode, palette);
    else if (engine === 'linalg') drawLinalg(ctx, cssW, cssH, tEff, p1, p2, mode, palette);
    else if (engine === 'probability') drawProbability(ctx, cssW, cssH, tEff, p1, p2, mode, palette);
    else if (engine === 'cs408') drawCs408(ctx, cssW, cssH, tEff, p1, p2, mode, step || 0, palette);
    else if (engine === 'chemistry') drawChemistry(ctx, cssW, cssH, tEff, p1, p2, palette);
    else if (engine === 'language') drawLanguage(ctx, cssW, cssH, tEff, p1, p2, mode, step || 0, palette);
    else drawHumanities(ctx, cssW, cssH, tEff, p1, p2, mode, palette);
    return true;
  };

  const renderFrame = (now) => {
    if (drawOnce(now)) {
      labRaf = requestAnimationFrame(renderFrame);
    }
  };

  const onTheme = () => { drawOnce(performance.now()); };
  window.addEventListener('lc:themechange', onTheme);
  labThemeCleanup = () => window.removeEventListener('lc:themechange', onTheme);

  labRaf = requestAnimationFrame(renderFrame);
}
