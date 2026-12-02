// Paper & Ink 主题引擎：浅色优先 + 深色石墨可切换，持久化至 localStorage
const STORAGE_KEY = 'lc_theme';

export function getSavedTheme() {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch { /* ignore */ }
  return null;
}

export function resolveTheme() {
  const saved = getSavedTheme();
  if (saved) return saved;
  return 'light';
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#111216' : '#fbfbfd');
  return next;
}

export function toggleTheme() {
  const curr = document.documentElement.getAttribute('data-theme') || resolveTheme();
  const next = curr === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  applyTheme(next);
  document.querySelectorAll('[data-action="toggle-theme"]').forEach((btn) => {
    btn.setAttribute('aria-label', next === 'dark' ? '切换浅色模式' : '切换深色模式');
    btn.setAttribute('title', next === 'dark' ? '切换浅色模式' : '切换深色模式');
    btn.dataset.themeState = next;
  });
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('lc:themechange', { detail: { theme: next } }));
  }
  return next;
}

let bound = false;

export function initTheme() {
  applyTheme(resolveTheme());
  if (!bound && typeof document !== 'undefined') {
    bound = true;
    document.addEventListener('click', (event) => {
      const toggleBtn = event.target && event.target.closest ? event.target.closest('[data-action="toggle-theme"]') : null;
      if (toggleBtn) {
        event.preventDefault();
        toggleTheme();
      }
    });
  }
}

export function themeToggleButton(extraClass = '') {
  const curr = document.documentElement.getAttribute('data-theme') || resolveTheme();
  const label = curr === 'dark' ? '切换浅色模式' : '切换深色模式';
  return `<button type="button" class="btn btn-icon btn-ghost theme-toggle ${extraClass}" data-action="toggle-theme" data-theme-state="${curr}" aria-label="${label}" title="${label}">
    <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
    <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
  </button>`;
}
