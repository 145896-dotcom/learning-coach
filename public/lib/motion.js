// Paper & Ink 全局灵动微交互引擎：英雄卡谐振波场、指标缓动、微星芒庆典、视图平滑过渡
// 零外部依赖，严格尊重 prefers-reduced-motion 与 visibilitychange 自动休眠

let heroRaf = 0;
let heroCleanup = null;
let pointerRatio = 0.5;
let pointerBound = false;

export function isReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function bindPointerOnce() {
  if (pointerBound || typeof document === 'undefined') return;
  pointerBound = true;
  document.addEventListener('pointermove', (e) => {
    const w = window.innerWidth || 1280;
    pointerRatio = Math.max(0, Math.min(1, e.clientX / w));
  }, { passive: true });
}

export function stopHeroWaveCanvas() {
  if (heroRaf) {
    cancelAnimationFrame(heroRaf);
    heroRaf = 0;
  }
  if (heroCleanup) {
    heroCleanup();
    heroCleanup = null;
  }
}

export function mountHeroWaveCanvas() {
  stopHeroWaveCanvas();
  if (typeof document === 'undefined') return;
  const canvas = document.getElementById('hero-wave-canvas');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  bindPointerOnce();

  let w = 0;
  let h = 0;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = rect.width;
    h = rect.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  const reduced = isReducedMotion();
  let t = 0;
  let lastTs = performance.now();

  const drawFrame = (now) => {
    if (!canvas.isConnected) {
      stopHeroWaveCanvas();
      return;
    }
    if (document.hidden) {
      lastTs = now;
      heroRaf = requestAnimationFrame(drawFrame);
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    if (!reduced) t += dt;

    if (!w || !h) resize();
    if (!w || !h) {
      if (!reduced) heroRaf = requestAnimationFrame(drawFrame);
      return;
    }

    ctx.clearRect(0, 0, w, h);
    const isDark = document.documentElement.dataset.theme === 'dark';
    const baseRgb = isDark ? '132, 134, 245' : '91, 91, 214';
    const altRgb = isDark ? '61, 214, 140' : '24, 121, 78';
    const phaseShift = (pointerRatio - 0.5) * 1.1;

    const waves = [
      { amp: h * 0.16, freq: 0.011, speed: 0.55, yOff: h * 0.56, alpha: isDark ? 0.14 : 0.09, rgb: baseRgb, lw: 1.5 },
      { amp: h * 0.11, freq: 0.016, speed: -0.42, yOff: h * 0.64, alpha: isDark ? 0.10 : 0.07, rgb: baseRgb, lw: 1.2 },
      { amp: h * 0.09, freq: 0.021, speed: 0.72, yOff: h * 0.44, alpha: isDark ? 0.09 : 0.06, rgb: altRgb, lw: 1.1 },
    ];

    for (let i = 0; i < waves.length; i += 1) {
      const wv = waves[i];
      ctx.beginPath();
      const step = Math.max(6, Math.round(w / 72));
      for (let x = 0; x <= w + step; x += step) {
        const env = Math.sin((x / w) * Math.PI);
        const y = wv.yOff + Math.sin(x * wv.freq + t * wv.speed + phaseShift * (i + 1)) * wv.amp * (0.35 + 0.65 * env);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${wv.rgb}, ${wv.alpha})`;
      ctx.lineWidth = wv.lw;
      ctx.stroke();

      // 沿第一条主波柔和滑动的微光节点
      if (i === 0) {
        const px = ((t * 36 + w * 0.65) % (w * 0.85)) + w * 0.075;
        const env = Math.sin((px / w) * Math.PI);
        const py = wv.yOff + Math.sin(px * wv.freq + t * wv.speed + phaseShift) * wv.amp * (0.35 + 0.65 * env);
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${wv.rgb}, ${isDark ? 0.32 : 0.24})`;
        ctx.fill();
      }
    }

    if (!reduced) {
      heroRaf = requestAnimationFrame(drawFrame);
    }
  };

  const onResize = () => {
    resize();
    if (reduced) drawFrame(performance.now());
  };
  const onTheme = () => {
    drawFrame(performance.now());
  };
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('lc:themechange', onTheme);
  heroCleanup = () => {
    window.removeEventListener('resize', onResize);
    window.removeEventListener('lc:themechange', onTheme);
  };

  if (reduced) {
    drawFrame(performance.now());
  } else {
    heroRaf = requestAnimationFrame(drawFrame);
  }
}

export function animateTelemetry() {
  if (typeof document === 'undefined' || isReducedMotion()) return;

  // 1. SVG 环形进度顺滑绘制
  document.querySelectorAll('.ring-fill[data-target-offset]').forEach((circle) => {
    if (circle.dataset.ringAnimated === '1') return;
    circle.dataset.ringAnimated = '1';
    const full = circle.dataset.circumference;
    const target = circle.dataset.targetOffset;
    if (!full || !target) return;
    circle.style.transition = 'none';
    circle.setAttribute('stroke-dashoffset', full);
    requestAnimationFrame(() => {
      if (!circle.isConnected) return;
      circle.style.transition = 'stroke-dashoffset 0.65s cubic-bezier(0.22, 1, 0.36, 1)';
      circle.setAttribute('stroke-dashoffset', target);
    });
  });

  // 2. 整数指标卡数字 320ms 缓出递增
  document.querySelectorAll('.metric-card .val[data-count]').forEach((el) => {
    if (el.dataset.countAnimated === '1') return;
    const target = Number(el.dataset.count);
    if (!Number.isInteger(target) || target <= 0 || target > 100000) return;
    el.dataset.countAnimated = '1';
    const started = performance.now();
    const duration = 320;
    const tick = (now) => {
      if (!el.isConnected) return;
      const p = Math.min(1, (now - started) / duration);
      const eased = 1 - ((1 - p) ** 3);
      el.textContent = String(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = String(target);
    };
    requestAnimationFrame(tick);
  });
}

export function burstSparkles(anchorEl) {
  if (typeof document === 'undefined' || isReducedMotion()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'sparkle-overlay';
  canvas.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  canvas.width = Math.round(vw * dpr);
  canvas.height = Math.round(vh * dpr);
  document.body.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) { canvas.remove(); return; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  let cx = vw * 0.5;
  let cy = vh * 0.28;
  if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
    const r = anchorEl.getBoundingClientRect();
    if (r.width || r.height) {
      cx = r.left + r.width * 0.5;
      cy = r.top + r.height * 0.5;
    }
  }

  const palette = ['#5b5bd6', '#7c7ef2', '#18794e', '#30a46c', '#ad5700'];
  const particles = Array.from({ length: 16 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 16 + (Math.random() - 0.5) * 0.35;
    const speed = 75 + Math.random() * 115;
    return {
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 45,
      r: 2.2 + Math.random() * 2.2,
      color: palette[i % palette.length],
    };
  });

  const started = performance.now();
  const duration = 620;
  let rafId = 0;

  const step = (now) => {
    const elapsed = now - started;
    if (elapsed >= duration || !canvas.isConnected) {
      if (rafId) cancelAnimationFrame(rafId);
      canvas.remove();
      return;
    }
    const p = elapsed / duration;
    const dt = 0.016;
    ctx.clearRect(0, 0, vw, vh);
    for (const pt of particles) {
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 260 * dt;
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r * (1 - p * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    rafId = requestAnimationFrame(step);
  };
  rafId = requestAnimationFrame(step);
}

export function runWithViewTransition(fn) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function' || isReducedMotion()) {
    fn();
    return;
  }
  const tag = (document.activeElement?.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    fn();
    return;
  }
  try {
    document.startViewTransition(() => { fn(); });
  } catch {
    fn();
  }
}
