// Paper & Ink 多视口（1280px 桌面 / 375px 手机）+ 双主题 + 三端真实浏览器冒烟验收（零依赖 CDP）
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const candidates = [
  process.env.LEARNING_COACH_BROWSER,
  ...['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].filter((key) => process.env[key])
    .flatMap((key) => ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'].map((name) => join(process.env[key], name))),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

const installed = await Promise.all(candidates.map(async (p) => {
  try { await access(p); return p; } catch { return null; }
}));
const browserPath = installed.find(Boolean);
assert.ok(browserPath, '找不到 Chrome 或 Edge，请设置 LEARNING_COACH_BROWSER 环境变量。');

process.env.APP_MODE = 'demo';
process.env.AI_API_KEY = '';
process.env.AI_BASE_URL = '';
process.env.AI_MODEL = '';

const { openDatabase } = await import('../src/db.mjs');
const { seedDatabase } = await import('../src/seed/run.mjs');
const { createApp } = await import('../src/app.mjs');

const db = openDatabase({ file: ':memory:' });
seedDatabase(db, {
  passwordOverrides: {
    admin: 'test-admin',
    'teacher.english': 'test-english',
    'teacher.programming': 'test-programming',
    assistant: 'test-assistant',
  },
});

const server = createServer(createApp({ db, logger: { error: console.error, warn() {} } }));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = await mkdtemp(join(tmpdir(), 'lc-ui-smoke-'));
const chrome = spawn(browserPath, [
  '--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore', windowsHide: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const eventually = async (fn, tries = 100) => {
  for (let i = 0; i < tries; i += 1) {
    const val = await fn();
    if (val) return val;
    await sleep(100);
  }
  throw new Error('Browser wait timed out');
};

let ws;
const consoleErrors = [];
try {
  const port = (await eventually(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => ''))).split('\n')[0];
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

  let seq = 0;
  const pending = new Map();
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++seq, { resolve, reject });
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(msg.error);
      else p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
    }
  });

  await cdp('Page.enable');
  await cdp('Runtime.enable');

  const run = async (expression) => {
    const res = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || expression);
    return res.result.value;
  };
  const wait = (sel) => eventually(() => run(`Boolean(document.querySelector(${JSON.stringify(sel)}))`));

  // 1. 桌面端（1280×800）：学生端登录 -> 今日页 -> 双主题切换 -> 命令面板 -> 做题专注宽度与草稿纸
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: base });
  await wait('[data-action="enter"]');
  await run(`document.querySelector('[data-action="enter"]').click(); true`);
  await wait('.hero-focus-card');

  const initTheme = await run('document.documentElement.dataset.theme');
  assert.equal(initTheme, 'light', '默认应为 Paper & Ink 浅色主题');
  assert.equal(await run(`Boolean(document.querySelector('#hero-wave-canvas'))`), true, '首页英雄卡应挂载动态几何背景画布');

  // 桌面端汉堡按钮应隐藏
  const menuDisplay = await run(`getComputedStyle(document.querySelector('.mobile-menu-btn')).display`);
  assert.equal(menuDisplay, 'none', '桌面端不应显示移动端汉堡按钮');

  // 切换深色再切回浅色
  await run(`document.querySelector('[data-action="toggle-theme"]').click(); true`);
  assert.equal(await run('document.documentElement.dataset.theme'), 'dark');
  await run(`document.querySelector('[data-action="toggle-theme"]').click(); true`);
  assert.equal(await run('document.documentElement.dataset.theme'), 'light');

  // 命令面板打开与关闭 + 快捷键速查弹窗打开与关闭
  await run(`document.querySelector('[data-action="open-cmdk"]').click(); true`);
  await wait('#cmdk-input');
  await run(`document.querySelector('.cmdk-backdrop').click(); true`);
  assert.equal(await run(`Boolean(document.querySelector('#cmdk-input'))`), false);
  await run(`document.querySelector('[data-action="open-shortcuts"]').click(); true`);
  await wait('.shortcuts-modal');
  await run(`document.querySelector('.shortcuts-modal [data-action="close-shortcuts"]').click(); true`);
  assert.equal(await run(`Boolean(document.querySelector('.shortcuts-modal'))`), false);

  // 打开课程并进入一道题，验证专注宽度 <= 840px 且存在演算草稿纸
  await run(`document.querySelector('[data-action="pick-course"]').click(); true`);
  await wait('[data-action="open-exercise"]');
  await run(`document.querySelector('[data-action="open-exercise"]').click(); true`);
  await wait('#scratchpad-body');
  const focusMaxW = await run(`getComputedStyle(document.querySelector('.canvas.canvas-focus')).maxWidth`);
  assert.equal(focusMaxW, '840px', '做题专注宽度应为 840px');
  const crumbsBox = await run(`(() => { const el = document.querySelector('.crumbs'); const btn = document.querySelector('button.crumb'); return { h: el?.getBoundingClientRect().height || 0, bg: btn ? getComputedStyle(btn).backgroundColor : '' }; })()`);
  assert.ok(crumbsBox.h > 0 && crumbsBox.h <= 40, `顶栏面包屑应为单行且不溢出，当前高度：${crumbsBox.h}px`);
  assert.equal(crumbsBox.bg, 'rgba(0, 0, 0, 0)', '面包屑按钮不应带原生灰色背景');

  // 草稿纸输入公式 -> 点击公式展开动态演示沙盒 -> 拖动滑块重绘无报错
  await run(`(() => {
    const pad = document.getElementById('scratchpad-body');
    pad.closest('.scratchpad-drawer').open = true;
    pad.value = '振子受力 $F = -kx$';
    pad.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await wait('#scratchpad-preview .tex-interactive');
  await run(`document.querySelector('#scratchpad-preview .tex-interactive').click(); true`);
  await wait('#interactive-lab-drawer #lab-canvas');
  const labInfo = await run(`(() => {
    const c = document.getElementById('lab-canvas');
    const r = c.getBoundingClientRect();
    const pill = document.querySelector('.lab-mode-pill');
    const slider = document.getElementById('lab-p1');
    slider.value = '75';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    return { w: r.width, h: r.height, p1: document.getElementById('lab-p1-val')?.textContent, pillBg: pill ? getComputedStyle(pill).backgroundColor : '' };
  })()`);
  assert.ok(labInfo.w > 200 && labInfo.h >= 200, `动态沙盒画布应正常渲染，当前 ${labInfo.w}x${labInfo.h}`);
  assert.equal(labInfo.p1, '75', '拖动参数滑块应实时更新读数');
  assert.notEqual(labInfo.pillBg, 'rgb(239, 239, 239)', '沙盒模式按钮不应退化为原生灰底');

  // 折叠侧边栏后再开启专注模式：主舞台与画布不得被挤压为 68px 窄条
  await run(`document.querySelector('[data-action="toggle-collapse"]').click(); true`);
  await run(`document.querySelector('[data-action="toggle-focus"]').click(); true`);
  const focusRect = await run(`(() => {
    const st = document.querySelector('.stage').getBoundingClientRect();
    const cv = document.querySelector('.canvas.canvas-focus').getBoundingClientRect();
    return { stageW: st.width, canvasW: cv.width };
  })()`);
  assert.ok(focusRect.stageW >= 1200, `专注模式主舞台应占满整宽，当前：${focusRect.stageW}px`);
  assert.ok(focusRect.canvasW >= 760, `专注模式画布宽度应正常居中，当前：${focusRect.canvasW}px`);
  await run(`document.querySelector('[data-action="toggle-focus"]').click(); true`);
  await run(`document.querySelector('[data-action="toggle-collapse"]').click(); true`);

  // 2. 手机视口（375×812）：底部导航可见，点“更多”能展开完整侧栏抽屉
  await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await wait('.mobile-tabbar');
  const tabDisplay = await run(`getComputedStyle(document.querySelector('.mobile-tabbar')).display`);
  assert.equal(tabDisplay, 'grid', '手机端底部导航栏应可见');
  await run(`document.querySelector('.mobile-tabbar [data-action="toggle-rail"]').click(); true`);
  await eventually(() => run(`document.querySelector('.workspace').classList.contains('rail-open')`));

  // 3. 运维台与教学控制台正常渲染且具备主题切换按钮
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: `${base}/ops.html` });
  await wait('#ops-login-form');
  assert.equal(await run(`Boolean(document.querySelector('[data-action="toggle-theme"]'))`), true);

  await cdp('Page.navigate', { url: `${base}/staff.html` });
  await wait('#login-form');
  assert.equal(await run(`Boolean(document.querySelector('[data-action="toggle-theme"]'))`), true);

  assert.deepEqual(consoleErrors, [], `页面运行期间不应有未捕获异常：${consoleErrors.join('; ')}`);
  console.log('UI smoke passed: 1280px desktop, 375px mobile drawer, light/dark toggle, Cmd+K, focus width, scratchpad, ops & staff.');
} finally {
  if (ws) try { ws.close(); } catch { /* ignore */ }
  chrome.kill();
  server.close();
  db.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
