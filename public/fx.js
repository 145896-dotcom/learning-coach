// Paper & Ink 交互增强：主题切换、"/" 搜索聚焦、Alt+T 切换浅/深色、柔和指针微光（尊重 reduced-motion）
import { initTheme, toggleTheme } from './lib/theme.js';

initTheme();

const SPOTLIGHT_SELECTOR = '.bento-card, .metric-card, .book-tile, .hero-focus-card';
const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

document.addEventListener('pointermove', (event) => {
  if (reducedMotion()) return;
  const el = event.target && event.target.closest ? event.target.closest(SPOTLIGHT_SELECTOR) : null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  el.style.setProperty('--my', `${event.clientY - rect.top}px`);
}, { passive: true });

document.addEventListener('click', (event) => {
  const toggleBtn = event.target && event.target.closest ? event.target.closest('[data-action="toggle-theme"]') : null;
  if (toggleBtn) {
    event.preventDefault();
    toggleTheme();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.altKey && (event.key === 't' || event.key === 'T')) {
    event.preventDefault();
    toggleTheme();
    return;
  }
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const search = document.getElementById('course-filter')
    || document.getElementById('exercise-filter')
    || document.getElementById('lib-query');
  if (search) {
    event.preventDefault();
    search.focus();
  }
});
