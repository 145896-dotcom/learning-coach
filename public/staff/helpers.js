// 教学控制台公共格式化、显著性徽章与草稿题实时公式预览工具（从 staff.js 拆分）

export function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function pct(rate) {
  return rate == null ? '—' : `${(rate * 100).toFixed(1)}%`;
}

export function renderSignificanceHint(sig) {
  if (!sig) return '';
  const pStr = sig.pValue < 0.001 ? 'p < 0.001' : `p = ${sig.pValue.toFixed(3)}`;
  const ciStr = `95% CI [${sig.ciLowPoints > 0 ? '+' : ''}${sig.ciLowPoints}, ${sig.ciHighPoints > 0 ? '+' : ''}${sig.ciHighPoints}]pp`;
  const tag = sig.provisional ? '暂估' : (sig.significant ? '显著' : '未达显著');
  return `<div class="tiny mono muted" style="margin-top:6px" title="双侧 Fisher 精确检验与 Newcombe-Wilson 95% 置信区间">${esc(ciStr)} · ${esc(pStr)} (${tag})</div>`;
}

export function hasUnbalancedDollar(text) {
  const stripped = String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '')
    .replace(/\\\$/g, '')
    .replace(/\$\$[\s\S]+?\$\$/g, '');
  const count = (stripped.match(/\$/g) || []).length;
  return count % 2 === 1;
}

function renderTexSafe(tex, displayMode) {
  if (typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function') {
    try {
      return window.katex.renderToString(tex, { displayMode, throwOnError: false, strict: false, trust: false, output: 'html' });
    } catch { /* fallback */ }
  }
  return `<code class="tex-fallback">${esc(tex)}</code>`;
}

export function staffPreviewRichText(raw) {
  const text = String(raw || '');
  if (!text.trim()) return '<span class="tiny muted">（空白）</span>';
  const blocks = text.split(/(```[\w+-]*\r?\n[\s\S]*?```)/g);
  return blocks.map((block, idx) => {
    if (idx % 2 === 1) {
      const m = block.match(/^```([\w+-]*)\r?\n([\s\S]*?)```$/);
      const body = m ? m[2].replace(/\r?\n$/, '') : block.slice(3, -3);
      return `<pre class="code-block"><code>${esc(body)}</code></pre>`;
    }
    const parts = block.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
    return parts.map((p, i) => {
      if (i % 2 === 1) {
        const display = p.startsWith('$$');
        return renderTexSafe(display ? p.slice(2, -2) : p.slice(1, -1), display);
      }
      return esc(p).replace(/\n/g, '<br>');
    }).join('');
  }).join('');
}
