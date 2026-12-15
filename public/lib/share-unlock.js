(() => {
  const form = document.getElementById('f');
  const input = document.getElementById('c');
  const errEl = document.getElementById('e');
  if (!form || !input) return;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (errEl) errEl.textContent = '';
    try {
      const res = await fetch('/api/deploy/share-unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: input.value.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (errEl) errEl.textContent = data?.error?.message || '口令不正确';
        return;
      }
      window.location.reload();
    } catch {
      if (errEl) errEl.textContent = '网络异常，请重试';
    }
  });
})();
