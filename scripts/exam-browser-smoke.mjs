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
const installed = await Promise.all(candidates.map(async (path) => {
  try { await access(path); return path; } catch { return null; }
}));
const browserPath = installed.find(Boolean);
assert.ok(browserPath, '找不到 Chrome 或 Edge。请将 LEARNING_COACH_BROWSER 设为浏览器可执行文件的绝对路径。');

process.env.APP_MODE = 'demo';
process.env.AI_API_KEY = '';
process.env.AI_BASE_URL = '';
process.env.AI_MODEL = '';
const { openDatabase } = await import('../src/db.mjs');
const { seedDatabase } = await import('../src/seed/run.mjs');
const { createApp } = await import('../src/app.mjs');
const db = openDatabase({ file: ':memory:' });
seedDatabase(db, { passwordOverrides: { admin: 'test-admin', 'teacher.english': 'test-english', 'teacher.programming': 'test-programming', assistant: 'test-assistant' } });
const physics = db.prepare("SELECT pack_version_id FROM exercises WHERE code = 'PH-T1'").get();
db.prepare("INSERT INTO exercises (pack_version_id, code, role, kind, title, question, checker_json, sort_order) VALUES (?, 'CHROME-TEST', 'training', 'numeric', '临时浏览器用题', '1+1 等于多少？', ?, 999)").run(physics.pack_version_id, JSON.stringify({ kind: 'numeric', expected: 2 }));
const server = createServer(createApp({ db, logger: { error: console.error, warn() {} } }));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const profile = await mkdtemp(join(tmpdir(), 'lc-browser-'));
const chrome = spawn(browserPath, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const eventually = async fn => {
  for (let i = 0; i < 100; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw Error('Browser wait timed out');
};
let ws;
let browserError;
chrome.on('error', (error) => { browserError = error; });
try {
  const port = (await eventually(() => {
    if (browserError) throw browserError;
    return readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
  })).split('\n')[0];
  const targets = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json());
  ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }));
  let id = 0;
  let accept = false;
  const calls = new Map();
  const dialogs = [];
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    calls.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      const call = calls.get(msg.id);
      calls.delete(msg.id);
      if (msg.error) call.reject(msg.error);
      else call.resolve(msg.result);
    }
    if (msg.method === 'Page.javascriptDialogOpening') {
      dialogs.push(msg.params.message);
      void cdp('Page.handleJavaScriptDialog', { accept });
    }
  });
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: base });
  const run = async (expression) => {
    const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || expression);
    return reply.result.value;
  };
  const select = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const wait = selector => eventually(() => run('Boolean(' + select(selector) + ')'));
  const click = async selector => {
    await wait(selector);
    await run(select(selector) + '.click(); true');
  };
  const course = '[data-action="pick-course"][data-code="physics"]';
  const start = '[data-action="start-exam"]';
  const first = 'input[type=radio][value=a]';
  const status = async () => run("fetch('/api/student/consent-state').then(r=>r.json()).then(x=>x.share)");
  await click('[data-action="enter"]');
  await click('[data-action="go-nav"][data-nav="courses"]');
  await click(course);
  await click(start);
  assert.match(dialogs[0], /同意保存学习记录/);
  assert.equal(await status(), false);
  assert.equal(await run('Boolean(' + select('#exam-timer') + ')'), false);
  accept = true;
  await click(start);
  await wait('#exam-timer');
  await click(first);
  await eventually(() => Object.values(JSON.parse(db.prepare('SELECT drafts_json FROM exam_sessions').get().drafts_json)).includes('a'));
  await cdp('Page.reload');
  await click(course);
  await click(start);
  await wait(first);
  assert.equal(await run(select(first) + '.checked'), true);
  await click('[data-action="submit-exam"]');
  await eventually(() => run("document.body.innerText.includes('整卷得分率 50%')"));
  assert.match(dialogs.at(-1), /1 题未作答/);
  assert.match(await run('document.body.innerText'), /答对 1 题，答错 0 题，未答 1 题/);
  assert.equal(await status(), true);
  await click('[data-restart="1"]');
  await wait(first);
  await click(first);
  await eventually(() => Object.values(JSON.parse(db.prepare('SELECT drafts_json FROM exam_sessions').get().drafts_json)).includes('a'));
  const deadline = Date.now() + 1800;
  db.prepare('UPDATE exam_sessions SET started_at_ms = ?, deadline_at_ms = ?').run(deadline - 900000, deadline);
  await click('[data-action="back-course"]');
  await click(start);
  await eventually(() => run("document.body.innerText.includes('已按截止前保存的答案判分')"));
  console.log('浏览器自测通过：取消与确认共享、刷新恢复草稿、漏答计分、到期自动判分。');
} finally {
  ws?.close();
  chrome.kill();
  await new Promise(resolve => server.close(resolve));
  db.close();
  await sleep(250);
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {});
}
