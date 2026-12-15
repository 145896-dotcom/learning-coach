import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDatabase, setMeta } from '../src/db.mjs';
import { seedDatabase } from '../src/seed/run.mjs';
import { seedKnowledge } from '../src/seed/knowledge-run.mjs';
import { createApp } from '../src/app.mjs';
import {
  attachDeployRuntime,
  bindExtraLanListeners,
  resetDeployRuntimeForTest,
  startPublicTunnel,
  stopPublicTunnel,
} from '../src/deploy-service.mjs';
import { deployButtonHtml } from '../public/lib/deploy-hub.js';

const ROOT = resolve(import.meta.dirname, '..');

async function makeDeployApp(extraConfig = {}, { seed = true, attachRuntime = true } = {}) {
  resetDeployRuntimeForTest();
  const db = openDatabase({ file: ':memory:' });
  let credentials = [];
  if (seed) {
    const seeded = seedDatabase(db, {
      passwordOverrides: {
        admin: 'deploy-admin-pass',
        'teacher.english': 't-en',
        'teacher.programming': 't-pg',
        assistant: 't-as',
      },
    });
    seedKnowledge(db);
    credentials = seeded.credentials || [];
  }
  const { config } = await import('../src/config.mjs');
  const app = createApp({ db, appConfig: { ...config, ...extraConfig }, logger: { error() {}, warn() {} } });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  if (attachRuntime) {
    attachDeployRuntime({ app, server, host: '127.0.0.1', port });
  }
  return {
    db,
    port,
    base: `http://127.0.0.1:${port}`,
    credentials,
    async close() {
      resetDeployRuntimeForTest();
      server.close();
      db.close();
    },
  };
}

test('根目录脚本精简、VBS 默认隐私监听、legacy 路径静态扫描与 bootstrap.ps1 UTF-8 BOM 契约', () => {
  const rootCmds = readdirSync(ROOT).filter((name) => name.toLowerCase().endsWith('.cmd'));
  assert.deepEqual(rootCmds, ['一键部署.cmd'], `根目录应只保留唯一的一键部署.cmd，当前：${rootCmds.join(', ')}`);

  const oneClickCmd = readFileSync(join(ROOT, '一键部署.cmd'), 'utf8');
  assert.ok(oneClickCmd.includes('bootstrap.ps1') && oneClickCmd.includes('-OneClickDeploy'), '一键部署.cmd 必须调用 bootstrap.ps1 -OneClickDeploy');

  const legacyDir = join(ROOT, 'scripts', 'legacy');
  const legacyCmds = readdirSync(legacyDir).sort();
  assert.deepEqual(legacyCmds, ['setup.cmd', 'start-lan.cmd', 'start-public.cmd', 'start.cmd', 'stop.cmd']);
  for (const name of legacyCmds) {
    const text = readFileSync(join(legacyDir, name), 'utf8');
    assert.ok(!/%~dp0(?:scripts\\|runtime\\|\.env)/i.test(text), `scripts/legacy/${name} 不得残留相对当前目录的 %~dp0 子路径`);
    assert.ok(text.includes('ROOT'), `scripts/legacy/${name} 应通过 ROOT 解析项目根目录`);
  }

  const psRaw = readFileSync(join(ROOT, 'scripts', 'bootstrap.ps1'));
  assert.equal(psRaw.subarray(0, 3).toString('hex'), 'efbbbf', 'scripts/bootstrap.ps1 必须保留 UTF-8 BOM');
  const ps = psRaw.toString('utf8');
  assert.ok(ps.includes('[switch]$OneClickDeploy'), 'bootstrap.ps1 必须支持 -OneClickDeploy 参数');
  assert.match(ps, /function Test-Healthz[\s\S]*?\/healthz[\s\S]*?StatusCode -eq 200 -and \$body\.Contains\('"publicDemo"'\)/);

  assert.match(ps, /\$FinalPort = \$DisplayPort\s+if \(-not \$NoLaunch\)/);
  assert.match(ps, /if \(Test-Healthz \$LivePort\)[\s\S]*?if \(-not \$ready\)[\s\S]*?throw [^\n]+\s+}\s+\$FinalPort = \$LivePort/);
  const finalPortIndex = ps.indexOf('$FinalPort = $LivePort');
  const summaryIndex = ps.indexOf('Write-Host "[4/4]');
  assert.ok(finalPortIndex < summaryIndex, '地址汇总必须在确定最终端口后打印');
  const firewall = ps.slice(finalPortIndex, summaryIndex);
  assert.ok(firewall.includes('"LearningCoach-$FinalPort"'));
  assert.match(firewall, /netsh advfirewall firewall add rule[^\n]*\blocalport=\$FinalPort\b/);
  const summary = ps.slice(summaryIndex, ps.indexOf('Start-Process $TargetUrl'));
  assert.match(summary, /本机学生端：http:\/\/127\.0\.0\.1:\$FinalPort\//);
  assert.match(summary, /本机教师端：http:\/\/127\.0\.0\.1:\$FinalPort\/staff\.html/);
  assert.match(summary, /本机运维台：http:\/\/127\.0\.0\.1:\$FinalPort\/ops\.html/);
  assert.match(summary, /扫码共享：http:\/\/\$\(\$ip\.Trim\(\)\):\$FinalPort\//);

  for (const file of ['一键部署.cmd', 'scripts/launch-app.vbs', 'scripts/start-hidden.vbs']) {
    const raw = readFileSync(join(ROOT, file));
    assert.ok(raw.every((byte) => byte <= 0x7f), `${file} 必须为纯 ASCII`);
    if (file.endsWith('.vbs')) {
      assert.match(raw.toString('ascii'), /\/healthz", False\s+http\.Send\s+If Err\.Number = 0 And http\.Status = 200 And InStr\(1, http\.responseText, "publicDemo", 1\) > 0 Then/);
    }
  }

  // Bug 2 回归：普通桌面启动与开机自启默认只绑 127.0.0.1，不静默暴露局域网
  const launchVbs = readFileSync(join(ROOT, 'scripts', 'launch-app.vbs'), 'utf8');
  assert.ok(launchVbs.includes('HOST") = "127.0.0.1"'), 'launch-app.vbs 普通启动应默认监听 127.0.0.1');
  const hiddenVbs = readFileSync(join(ROOT, 'scripts', 'start-hidden.vbs'), 'utf8');
  assert.ok(hiddenVbs.includes('HOST") = "127.0.0.1"'), 'start-hidden.vbs 开机后台自启应默认监听 127.0.0.1');
});

test('Bug 1 安全回归：CSRF 恶意 Origin / Origin:null / 跨站头 / 非 JSON / 缺 action 一律严格拦截', async () => {
  const app = await makeDeployApp({ publicDemo: false });
  try {
    // 1. 恶意跨站 Origin -> 403
    const badOrigin = await fetch(`${app.base}/api/deploy/tunnel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(badOrigin.status, 403);

    // 2. 沙箱 iframe Origin: null -> 403
    const nullOrigin = await fetch(`${app.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'null' },
      body: '{}',
    });
    assert.equal(nullOrigin.status, 403);

    // 3. Sec-Fetch-Site: cross-site -> 403
    const sfsCross = await fetch(`${app.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: '{}',
    });
    assert.equal(sfsCross.status, 403);

    // 4. 简单无 Content-Type 的 POST（模拟 no-cors CSRF）-> 415
    const noCt = await fetch(`${app.base}/api/deploy/tunnel`, {
      method: 'POST',
    });
    assert.equal(noCt.status, 415);

    // 5. 缺少 action 参数的 tunnel 请求 -> 400（不再默认 start）
    const missingAction = await fetch(`${app.base}/api/deploy/tunnel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(missingAction.status, 400);

    // 6. 携带 X-Forwarded-For（远程/代理）-> 403
    const remoteRes = await fetch(`${app.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: '{}',
    });
    assert.equal(remoteRes.status, 403);
  } finally {
    await app.close();
  }
});

test('Bug 3/4/7/8 回归：局域网绑定失败不虚假标绿、seed skipped 不报 500、审计不刷屏、publicDemo 隐藏内网 IP', async () => {
  // A. 未挂载独立运行时（模拟绑定失败场景）：lanActive 必须为 false，不得虚假标绿
  const noRtApp = await makeDeployApp({ publicDemo: false }, { attachRuntime: false });
  try {
    const res = await fetch(`${noRtApp.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enableLan: true }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.lanActive, false, '未成功监听局域网网卡时 lanActive 必须为 false');
  } finally {
    await noRtApp.close();
  }

  // B. 显式传入不可绑定 IP：bindExtraLanListeners 应记录错误且不置 lanActive
  const failBindApp = await makeDeployApp({ publicDemo: false });
  try {
    const r = await bindExtraLanListeners(failBindApp.port, { ipsOverride: ['203.0.113.254'] });
    assert.equal(r.bound.length, 0);
    assert.equal(r.errors.length, 1);
    const st = await (await fetch(`${failBindApp.base}/api/deploy/status`)).json();
    assert.equal(st.lanActive, false);
    assert.match(st.dockerCmd, /-v lc_data:\/data(?:\s|$)/);
    assert.doesNotMatch(st.dockerCmd, /\/app\/data/);
    assert.ok(st.checks.find((c) => c.key === 'lan' && c.ok === false), '局域网绑定失败时 checks 应显示警告');
  } finally {
    await failBindApp.close();
  }

  // C. Bug 4：库里已有 seeded_at 但 exercises 为空 -> seedDatabase 返回 skipped，不应抛 500
  const emptyExApp = await makeDeployApp({ publicDemo: false }, { seed: false });
  try {
    setMeta(emptyExApp.db, 'seeded_at', new Date().toISOString());
    const res = await fetch(`${emptyExApp.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enableLan: false }),
    });
    assert.equal(res.status, 200, 'seed skipped 时不应返回 500');
    const body = await res.json();
    assert.equal(body.seedSkippedEmpty, true);
    assert.equal(body.checks.find((c) => c.key === 'content')?.ok, false);
  } finally {
    await emptyExApp.close();
  }

  // D. Bug 8a：重复调用 one-click（状态无变化）不应重复刷审计日志
  const normalApp = await makeDeployApp({ publicDemo: false });
  try {
    await fetch(`${normalApp.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enableLan: false }),
    });
    await fetch(`${normalApp.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enableLan: false }),
    });
    const cnt = normalApp.db.prepare("SELECT COUNT(*) AS n FROM audits WHERE action = 'one_click_deploy'").get().n;
    assert.equal(cnt, 0, '未产生新状态变更时不应刷写 one_click_deploy 审计日志');
  } finally {
    await normalApp.close();
  }

  // E. Bug 7：publicDemo 模式 /api/public/meta 下发 publicDemo=true 且 /api/deploy/status 不泄露内网 IP
  const demoApp = await makeDeployApp({ publicDemo: true });
  try {
    const meta = await (await fetch(`${demoApp.base}/api/public/meta`)).json();
    assert.equal(meta.publicDemo, true);
    const st = await (await fetch(`${demoApp.base}/api/deploy/status`)).json();
    assert.deepEqual(st.lanUrls, [], 'publicDemo 模式不得暴露容器内网 IP');
    assert.equal(st.canControlHost, false);
    const postRes = await fetch(`${demoApp.base}/api/deploy/one-click`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(postRes.status, 403);
  } finally {
    await demoApp.close();
  }
});

test('Bug 6 & 建议 3：假隧道子进程集成测试（URL 解析、6 位访问口令门禁拦截与解锁放行、关闭清理）', async () => {
  const app = await makeDeployApp({ publicDemo: false });
  try {
    // 启动一个模拟隧道进程：打印公网 URL 并常驻等待被 kill
    const snap = startPublicTunnel({
      port: app.port,
      passcodeEnabled: true,
      spawnSpec: {
        cmd: process.execPath,
        args: ['-e', 'console.log("https://demo-test.a.free.pinggy.link"); setInterval(() => {}, 1000);'],
        provider: 'Mock Tunnel',
      },
    });
    assert.ok(snap.passcode && snap.passcode.length === 6, '应生成 6 位访问口令');

    // 等待子进程 stdout 被解析为 running
    let status = null;
    for (let i = 0; i < 30; i += 1) {
      status = await (await fetch(`${app.base}/api/deploy/status`)).json();
      if (status.tunnel.status === 'running') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status.tunnel.status, 'running');
    assert.equal(status.tunnel.publicUrl, 'https://demo-test.a.free.pinggy.link');

    // 模拟公网访客（带隧道 Host / x-forwarded-for）未输口令 -> 401，且返回页面必须无内联 <script>（兼容全站 CSP）
    const blockedPage = await fetch(`${app.base}/`, {
      headers: { 'x-forwarded-for': '198.51.100.7', host: 'demo-test.a.free.pinggy.link' },
    });
    assert.equal(blockedPage.status, 401);
    const unlockHtml = await blockedPage.text();
    assert.ok(unlockHtml.includes('6 位临时访问口令'));
    assert.ok(unlockHtml.includes('/lib/share-unlock.js'), '解锁页应引用外置脚本 /lib/share-unlock.js');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(unlockHtml), '解锁页不得包含会被 CSP script-src self 拦截的内联 script');

    // 外置解锁脚本 /lib/share-unlock.js 在门禁期间必须放行返回 200
    const unlockJs = await fetch(`${app.base}/lib/share-unlock.js`, {
      headers: { 'x-forwarded-for': '198.51.100.7' },
    });
    assert.equal(unlockJs.status, 200);

    const blockedApi = await fetch(`${app.base}/api/public/meta`, {
      headers: { 'x-forwarded-for': '198.51.100.7', host: 'demo-test.a.free.pinggy.link' },
    });
    assert.equal(blockedApi.status, 401);

    // 第三方恶意 Origin 仍应被 CSRF 拦成 403
    const evilOriginUnlock = await fetch(`${app.base}/api/deploy/share-unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' },
      body: JSON.stringify({ code: status.tunnel.passcode }),
    });
    assert.equal(evilOriginUnlock.status, 403);

    // 输错口令（携带活跃隧道 Origin，即使 Host 为 127.0.0.1 也不应误杀为 403）-> 401
    const wrongUnlock = await fetch(`${app.base}/api/deploy/share-unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://demo-test.a.free.pinggy.link' },
      body: JSON.stringify({ code: '000000' }),
    });
    assert.equal(wrongUnlock.status, 401);

    // 输对 6 位口令（携带活跃隧道 Origin）-> 200 并签发 lc_share_pass Cookie，凭 Cookie 访问恢复 200
    const okUnlock = await fetch(`${app.base}/api/deploy/share-unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://demo-test.a.free.pinggy.link' },
      body: JSON.stringify({ code: status.tunnel.passcode }),
    });
    assert.equal(okUnlock.status, 200);
    const cookie = (okUnlock.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith('lc_share_pass='));

    // 连续 10 次输错口令触发防爆破限流 -> 429
    for (let k = 0; k < 10; k += 1) {
      const r = await fetch(`${app.base}/api/deploy/share-unlock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://demo-test.a.free.pinggy.link' },
        body: JSON.stringify({ code: 'BAD000' }),
      });
      assert.equal(r.status, 401);
    }
    const rateLimited = await fetch(`${app.base}/api/deploy/share-unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://demo-test.a.free.pinggy.link' },
      body: JSON.stringify({ code: status.tunnel.passcode }),
    });
    assert.equal(rateLimited.status, 429, '连续输错口令 10 次后应返回 429 防爆破');

    const passApi = await fetch(`${app.base}/api/public/meta`, {
      headers: { 'x-forwarded-for': '198.51.100.7', host: 'demo-test.a.free.pinggy.link', cookie },
    });
    assert.equal(passApi.status, 200);

    // 停止隧道清理子进程
    const stopped = stopPublicTunnel();
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.publicUrl, '');
  } finally {
    stopPublicTunnel();
    await app.close();
  }
});

test('建议 7 & SW 契约：deploy-hub 与 ops 解耦学生端 core.js，三端支持 publicDemo 隐藏，SW 包含 http-client.js', () => {
  const btnHtml = deployButtonHtml();
  assert.ok(btnHtml.includes('btn-deploy-cta') && btnHtml.includes('data-action="open-deploy"'));
  assert.equal(deployButtonHtml({ hidden: true }), '', 'publicDemo 下应隐藏一键部署按钮');

  const hubSrc = readFileSync(join(ROOT, 'public/lib/deploy-hub.js'), 'utf8');
  assert.ok(hubSrc.includes('./http-client.js') && !hubSrc.includes('./core.js'), 'deploy-hub.js 应从 http-client.js 导入，避免耦合学生端 state');

  const opsSrc = readFileSync(join(ROOT, 'public/ops.js'), 'utf8');
  assert.ok(opsSrc.includes('./lib/http-client.js') && !opsSrc.includes('./lib/core.js'), 'ops.js 应从 http-client.js 导入');

  for (const file of ['public/app.js', 'public/staff.js', 'public/ops.js']) {
    const src = readFileSync(join(ROOT, file), 'utf8');
    assert.ok(src.includes('deployButtonHtml'), `${file} 应挂载一键部署按钮`);
    assert.ok(src.includes("action === 'open-deploy'"), `${file} 应处理 open-deploy 点击事件`);
  }

  const swSrc = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.ok(swSrc.includes('/lib/http-client.js'), 'sw.js 离线壳缓存应包含 /lib/http-client.js');
  assert.ok(swSrc.includes('/lib/deploy-hub.js'), 'sw.js 离线壳缓存应包含 /lib/deploy-hub.js');
});

test('跨电脑启动保障：默认端口被占用时 server.mjs 自动顺延到下一个可用端口并写入 runtime-port.txt', async () => {
  const blocker = createServer((_req, res) => res.end('busy'));
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const busyPort = blocker.address().port;
  const tmpData = mkdtempSync(join(tmpdir(), 'lc-port-fallback-'));
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(busyPort), DATA_DIR: tmpData, APP_MODE: 'demo' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const portFile = join(tmpData, 'runtime-port.txt');
    let livePort = 0;
    for (let i = 0; i < 60; i += 1) {
      try {
        const txt = readFileSync(portFile, 'utf8').trim();
        if (/^\d+$/.test(txt)) {
          livePort = Number(txt);
          break;
        }
      } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(livePort > busyPort, `端口 ${busyPort} 被占时应自动顺延至更高端口，当前：${livePort}`);
    const hz = await fetch(`http://127.0.0.1:${livePort}/healthz`);
    assert.equal(hz.status, 200);
    const body = await hz.json();
    assert.equal(body.ok, true);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await new Promise((r) => child.once('exit', r));
    blocker.close();
    rmSync(tmpData, { recursive: true, force: true });
  }
});

test('纯净满题库母版契约：17 门课全部有题、完整性 ok、27 张个人/会话/API Key 表全部为 0 行', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const bankPath = join(ROOT, 'data', 'prebuilt-full-bank.db');
  const db = new DatabaseSync(bankPath, { readOnly: true });
  try {
    const ic = db.prepare('PRAGMA integrity_check').get();
    assert.equal(ic.integrity_check, 'ok', '母版数据库完整性校验必须通过');
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fk.length, 0, `母版数据库不得有悬空外键，当前：${fk.length}`);

    const courses = db.prepare(`
      SELECT c.code, COUNT(e.id) AS ex
      FROM courses c
      LEFT JOIN pack_versions p ON p.course_id = c.code AND p.status = 'published'
      LEFT JOIN exercises e ON e.pack_version_id = p.id
      GROUP BY c.code
    `).all();
    assert.equal(courses.length, 17, '应包含全部 17 门课程');
    const emptyCourses = courses.filter((c) => c.ex === 0);
    assert.deepEqual(emptyCourses, [], `不应存在 0 题课程：${emptyCourses.map((c) => c.code).join(', ')}`);
    const totalEx = courses.reduce((s, c) => s + Number(c.ex || 0), 0);
    assert.ok(totalEx >= 5000, `17 门课已发布满题库应不少于 5000 题，当前：${totalEx}`);

    const books = db.prepare('SELECT COUNT(*) AS n FROM books').get().n;
    assert.ok(books >= 36, `教材库应不少于 36 本，当前：${books}`);

    for (const t of [
      'learners', 'attempts', 'coach_turns', 'scores', 'participants',
      'learner_ai_configs', 'auth_sessions', 'audits', 'ai_usage',
      'book_notes', 'book_shelf', 'book_loans', 'custom_questions',
      'exercise_notes', 'favorites', 'notifications', 'review_items', 'mastery',
    ]) {
      const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
      assert.equal(n, 0, `纯净满题库母版中敏感表 ${t} 必须为 0 条记录，当前：${n}`);
    }
    const secrets = db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE '%secret%'").get().n;
    assert.equal(secrets, 0, '母版 meta 表不得残留签名密钥');
  } finally {
    db.close();
  }
});
