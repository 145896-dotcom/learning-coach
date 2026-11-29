// Obsidian Studio 微光与快捷键：鼠标跟随 Spotlight + "/" 快速搜索聚焦（零依赖）
const SPOTLIGHT_SELECTOR = '.bento-card, .metric-card, .book-tile, .issue-row, .auth-panel';

document.addEventListener('pointermove', (event) => {
  const el = event.target && event.target.closest ? event.target.closest(SPOTLIGHT_SELECTOR) : null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  el.style.setProperty('--my', `${event.clientY - rect.top}px`);
}, { passive: true });

document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const search = document.getElementById('course-filter') || document.getElementById('exercise-filter');
  if (search) {
    event.preventDefault();
    search.focus();
  }
});
