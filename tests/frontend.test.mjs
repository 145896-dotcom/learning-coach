import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { state, richText, isLabAllowed, isInteractiveFormula } from '../public/lib/core.js';
import { inferLabSpec, openLabFromTrigger, renderInlineLabDrawer, LAB_ENGINES } from '../public/lib/interactive-lab.js';
import { renderTodayView } from '../public/views/today.js';
import { renderBookModal, renderLibraryView } from '../public/views/library.js';
import { renderMasteryView, renderProgressView } from '../public/views/mastery.js';
import { renderShortcutsModal } from '../public/actions/lab-actions.js';
import { renderGuideModal, renderExercise, renderAttempt } from '../public/views/courses.js';
import { renderReviewView, renderNotificationsView, renderPrivacyView } from '../public/views/review.js';
import { renderAiConfigView } from '../public/views/ai-config.js';
import { renderAskView } from '../public/views/ask.js';
import { AI_PROVIDERS, PROVIDER_GROUPS } from '../src/ai/providers.mjs';
import { config } from '../src/config.mjs';
import { pruneAutoBackups } from '../src/backup.mjs';

const ROOT = resolve(import.meta.dirname, '..');

function walkJs(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor') continue;
      out.push(...walkJs(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      out.push(full);
    }
  }
  return out;
}

function assertBalancedDivs(html, label) {
  const opens = (html.match(/<div\b/g) || []).length;
  const closes = (html.match(/<\/div>/g) || []).length;
  assert.equal(opens, closes, `${label}: <div> (${opens}) 与 </div> (${closes}) 数量不匹配`);
}

test('前端所有原生 ES 模块语法校验通过（node --check）', () => {
  const files = walkJs(join(ROOT, 'public'));
  assert.ok(files.length >= 6, '拆分后的 public 模块应至少包含 6 个 JS 文件');
  for (const file of files) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
});

test('核心前端视图渲染出的 HTML 标签闭合平衡（防弹窗/布局错位回归）', () => {
  state.learner = { code: 'L-TEST01', consentShare: true, consentModel: false, isDemo: true };
  state.courses = [{ code: 'english', name: '大学英语', summary: '阅读写作', pack: { status: 'published', versionNo: 1, label: 'v1' }, trainingCount: 10 }];
  state.progress = [];
  state.reviewQueue = { due: [], upcoming: [], paused: [], blocked: [], counts: { due: 0, upcoming: 0, paused: 0, blocked: 0 } };
  state.notifications = { unread: 1, items: [{ id: 1, title: '复测提醒', body: '已到时间', channel: 'inapp', sentAt: new Date().toISOString(), readAt: null, createdAt: new Date().toISOString() }] };
  state.masteryOverview = [{ code: 'english', name: '大学英语', configured: true, evidenceCount: 2, masteredCount: 0 }];
  state.masteryCourse = 'english';
  state.masteryDetail = {
    available: true,
    masteredCount: 1,
    kpCount: 2,
    independentMinEvidence: 3,
    kps: [
      { id: 1, name: '主旨判断', independent: { state: 'mastered', scorePct: 85, evidenceCount: 3 }, scaffold: { scorePct: 90, evidenceCount: 4 } },
      { id: 2, name: '细节定位', independent: { state: 'insufficient', scorePct: null, evidenceCount: 0 }, scaffold: { scorePct: 60, evidenceCount: 2 } },
    ],
    recommend: { exerciseId: 10, code: 'EN-T1', title: '例题', kpName: '细节定位', reason: '优先巩固' },
  };
  state.bookDetailLoading = false;
  state.bookDetail = {
    book: { id: 5, title: '高等数学', edition: '第八版', publisher: '高教社', year: '2023', authors: '同济大学', isbn: '978-7-04', category: '公共基础课', kind: '教材', chapters: '第1-3章', summary: '经典教材', courseNames: ['高等数学'] },
    access: { campus: [], publisher: [], open: [], public: [], search: [] },
    shelf: { status: 'reading', progress: 40 },
    loan: null,
    notes: [{ id: 1, chapter: '第1章', body: '极限定义', createdAt: new Date().toISOString() }],
  };

  assertBalancedDivs(renderTodayView(), 'renderTodayView');
  assertBalancedDivs(renderBookModal(), 'renderBookModal');
  assertBalancedDivs(renderLibraryView(), 'renderLibraryView');
  assertBalancedDivs(renderMasteryView(), 'renderMasteryView');
  assertBalancedDivs(renderReviewView(), 'renderReviewView');
  const notifHtml = renderNotificationsView();
  assertBalancedDivs(notifHtml, 'renderNotificationsView');
  assert.ok(!notifHtml.includes('已外发'), '纯站内提醒不应显示“已外发”');
  assertBalancedDivs(renderPrivacyView(), 'renderPrivacyView');
  state.conceptGuide = { kpId: 1, title: '主旨判断', courseName: '大学英语', summary: '精讲', keyPoints: ['要点1'], commonPitfalls: ['坑1'], workedExample: { prompt: '例题', steps: ['步1'], conclusion: '结论' }, source: 'rule', books: [] };
  assertBalancedDivs(renderGuideModal(), 'renderGuideModal');
  state.aiConfigData = { groups: PROVIDER_GROUPS, providers: AI_PROVIDERS, config: null, usage: { days: 7, calls: 0, promptTokens: 0, completionTokens: 0, avgLatencyMs: 0 } };
  assertBalancedDivs(renderAiConfigView(), 'renderAiConfigView');
  assertBalancedDivs(renderAskView(), 'renderAskView');
  assert.ok(renderMasteryView().includes('heatmap-grid'), '掌握度页应包含热力图网格');
});

test('静态扫描：src/ 下连表查询不应混用 s.* 与另一表字段导致 id 覆盖', () => {
  const files = walkJs(join(ROOT, 'src'));
  const bad = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    // 检查类似 SELECT s.*, b.title ... FROM ... JOIN 的危险模式
    if (/SELECT\s+[a-z]\.\*,\s*[a-z]\.(?!id\b)/i.test(text) && /\bJOIN\b/i.test(text)) {
      // 允许 SELECT e.*, p.status AS ... 这种只取另一表非冲突别名的查询，但禁止 s.*, b.title 混用 books 表
      const matches = text.match(/SELECT\s+s\.\*,\s*b\./gi);
      if (matches) bad.push(file);
    }
  }
  assert.deepEqual(bad, [], `发现可能导致 id 覆盖的连表 SELECT * 查询：${bad.join(', ')}`);
});

test('自动备份裁剪：仅清理超额的 -auto.db，不影响手动备份', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-backup-prune-'));
  const prevDir = config.backupDir;
  config.backupDir = dir;
  try {
    writeFileSync(join(dir, 'learning-coach-manual.db'), 'manual');
    for (let i = 1; i <= 5; i += 1) {
      writeFileSync(join(dir, `learning-coach-2026-11-0${i}-auto.db`), `auto-${i}`);
      writeFileSync(join(dir, `learning-coach-2026-11-0${i}-auto.db.json`), '{}');
    }
    const res = pruneAutoBackups({ keep: 2 });
    assert.equal(res.kept, 2);
    assert.equal(res.removed, 3);
    const remaining = readdirSync(dir);
    assert.ok(remaining.includes('learning-coach-manual.db'), '手动备份不能被自动裁剪删除');
    assert.equal(remaining.filter((n) => n.endsWith('-auto.db')).length, 2);
  } finally {
    config.backupDir = prevDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('前端 data-action 契约扫描：模板里声明的每个按钮动作都必须有对应处理器', () => {
  const collectActions = (files) => {
    const names = new Set();
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/data-action="([a-z0-9-]+)"/g)) names.add(m[1]);
    }
    return [...names];
  };
  const collectHandlers = (files) => {
    const names = new Set();
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/action\s*===\s*'([a-z0-9-]+)'/g)) names.add(m[1]);
    }
    return names;
  };

  const studentFiles = [
    join(ROOT, 'public', 'app.js'),
    ...walkJs(join(ROOT, 'public', 'lib')),
    ...walkJs(join(ROOT, 'public', 'actions')),
    ...walkJs(join(ROOT, 'public', 'views')),
  ];
  const studentActions = collectActions(studentFiles);
  const studentHandlers = collectHandlers([
    join(ROOT, 'public', 'app.js'),
    ...walkJs(join(ROOT, 'public', 'actions')),
  ]);
  const missingStudent = studentActions.filter((a) => !studentHandlers.has(a));
  assert.deepEqual(missingStudent, [], `学生端发现未处理的 data-action：${missingStudent.join(', ')}`);

  const staffFiles = [
    join(ROOT, 'public', 'staff.js'),
    ...walkJs(join(ROOT, 'public', 'staff')),
  ];
  const staffActions = collectActions(staffFiles);
  const staffHandlers = collectHandlers(staffFiles);
  const missingStaff = staffActions.filter((a) => !staffHandlers.has(a));
  assert.deepEqual(missingStaff, [], `教师端发现未处理的 data-action：${missingStaff.join(', ')}`);

  const opsFiles = [join(ROOT, 'public', 'ops.js')];
  const opsActions = collectActions(opsFiles);
  const opsHandlers = collectHandlers(opsFiles);
  const missingOps = opsActions.filter((a) => !opsHandlers.has(a));
  assert.deepEqual(missingOps, [], `运维台发现未处理的 data-action：${missingOps.join(', ')}`);
  state.shortcutsOpen = true;
  assertBalancedDivs(renderShortcutsModal(), 'renderShortcutsModal');
  state.shortcutsOpen = false;
  state.progress = [{ code: 'english', name: '大学英语', items: [{ exerciseId: 1, code: 'EN-1', title: '例题', kind: 'english', first: { id: 1, verdict: 'deny' }, corrections: 1, errorTag: 'scope_missed', lastCorrection: '修正范围词' }] }];
  state.progressTagFilter = 'scope_missed';
  assertBalancedDivs(renderProgressView(), 'renderProgressView(filtered)');
  state.progressTagFilter = 'all';
});

test('多学科交互沙盒：公式识别过滤单字母、复测与未交卷自测防泄密静默、全引擎 HTML 闭合平衡', () => {
  // 1. 有意义公式识别 vs 纯单字母/编号过滤
  assert.equal(isInteractiveFormula('F = -kx'), true);
  assert.equal(isInteractiveFormula('\\lim_{x\\to 0^-} \\frac{e^{bx}-1}{x}'), true);
  assert.equal(isInteractiveFormula('P(A|B) = \\frac{P(AB)}{P(B)}'), true);
  assert.equal(isInteractiveFormula('x'), false);
  assert.equal(isInteractiveFormula('A'), false);
  assert.equal(isInteractiveFormula('P_1'), false);
  assert.equal(isInteractiveFormula('\\mathrm{P}_1, \\mathrm{P}_2'), false);

  // 2. 防泄密门控：平时训练允许，48h 复测与未交卷限时自测静默
  state.nav = 'courses';
  state.subview = 'exercise';
  state.examSession = null;
  assert.equal(isLabAllowed(state), true);
  assert.ok(richText('受力 $F = -kx$ 演示').includes('data-action="open-lab"'), '平时训练应渲染可点击公式');

  state.nav = 'retest';
  assert.equal(isLabAllowed(state), false);
  assert.ok(!richText('受力 $F = -kx$ 演示').includes('data-action="open-lab"'), '48h 复测期间不得输出动态演示入口');

  state.nav = 'courses';
  state.subview = 'exam';
  state.examSession = { id: 1, result: null };
  assert.equal(isLabAllowed(state), false);
  state.examSession = { id: 1, result: { total: 10, correct: 8 } };
  assert.equal(isLabAllowed(state), true);

  // 3. 跨学科推断与全 8 套引擎抽屉 HTML 闭合平衡
  state.nav = 'courses';
  state.subview = 'exercise';
  state.course = 'physics';
  assert.equal(inferLabSpec({ raw: 'F = -kx', kind: 'formula', courseCode: 'physics' }).mode, 'oscillator');
  assert.equal(inferLabSpec({ raw: 'for (int i=0; i<5; i++)', kind: 'code', courseCode: 'programming' }).mode, 'stepper');
  assert.equal(inferLabSpec({ raw: '【要る】', kind: 'japanese', courseCode: 'japanese' }).mode, 'japanese');

  for (const [engine, meta] of Object.entries(LAB_ENGINES)) {
    openLabFromTrigger({ kind: 'formula', raw: 'F = -kx', courseCode: 'physics' });
    state.lab.engine = engine;
    state.lab.mode = meta.modes[0].id;
    assertBalancedDivs(renderInlineLabDrawer('physics'), `renderInlineLabDrawer:${engine}`);
  }
  state.exercise = { id: 1, code: 'PH-1', kind: 'choice', title: '振子', material: '受合外力 $F=-kx$', question: '动能变化？', options: [{ id: 'A', text: '$E_k=\\frac{1}{2}mv^2$' }], packVersionNo: 1 };
  assertBalancedDivs(renderExercise(), 'renderExercise(withLab)');
  state.attempt = { id: 2, body: 'A', createdAt: new Date().toISOString() };
  state.assessment = { verdict: 'accept', findings: [] };
  assertBalancedDivs(renderAttempt(), 'renderAttempt(withLab)');
  state.lab.open = false;
});

test('v12 前端契约：教师新面板闭合平衡、PWA 清单与 SW 隔离 /api、清理死代码', async () => {
  const {
    renderDraftExerciseEditor,
    renderNewExerciseForm,
    renderAiVariantsBox,
    renderProjectorView,
  } = await import('../public/staff/panels.js');

  assertBalancedDivs(renderDraftExerciseEditor({
    id: 1, code: 'PH-1', title: '测试题', material: '题干', question: '问题',
    referenceAnswer: '10 m/s', referenceExplanation: '解析',
    checker: { type: 'numeric', value: 10, unit: 'm/s' },
    hints: [{ level: 1, text: '提示' }],
  }), 'renderDraftExerciseEditor');
  assertBalancedDivs(renderNewExerciseForm({ packId: 1 }), 'renderNewExerciseForm');
  assertBalancedDivs(renderAiVariantsBox({
    items: [{
      id: 9, code: 'AI-1', courseId: 'physics', title: '变式题', material: '材料',
      question: '求加速度', signedOffBy: null, kpNames: ['牛顿第二定律'],
    }],
  }), 'renderAiVariantsBox');
  assertBalancedDivs(renderProjectorView({
    courseName: '大学物理',
    courseCode: 'physics',
    ins: {
      totalFirst: 20,
      errorBreakdown: [{ tag: 'boundary_missed', count: 6 }],
      exercises: [{
        code: 'PH-1', title: '振子', attempted: 20, firstDeny: 9, needsHelp: 4,
        material: '简谐振动 $F=-kx$', question: '求最大速度',
      }],
    },
  }), 'renderProjectorView');

  const manifest = JSON.parse(readFileSync(join(ROOT, 'public', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, '/');
  const swText = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.ok(swText.includes("url.pathname.startsWith('/api/')"), 'Service Worker 必须跳过 /api/ 路由');
  assert.ok(swText.includes("req.mode === 'navigate'"), 'Service Worker 仅对页面导航回退 HTML，不得对 JS/CSS 返回 HTML');
  const appText = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  assert.ok(!appText.includes('function syncAiDraftFromDom'), 'app.js 中不应残留重复的 syncAiDraftFromDom');

  // v13：笃定却答错角标显示 & 动态沙盒参数提取
  state.overconfidentCount = 3;
  state.progress = [{ code: 'physics', name: '大学物理', items: [{ exerciseId: 1, code: 'PH-1', title: '例题', kind: 'numeric', first: { id: 1, verdict: 'deny', confidence: 'sure' }, corrections: 0, errorTag: '' }] }];
  const progHtml = renderProgressView();
  assert.ok(progHtml.includes('笃定却答错<span class="n">3</span>'), '笃定却答错胶囊应显示 state.overconfidentCount 计数');
  state.overconfidentCount = 0;

  const { presetParamsFromExercise } = await import('../public/lib/interactive-lab.js');
  const probPreset = presetParamsFromExercise({ material: '已知事件发生概率 0.75', question: '求期望' }, { engine: 'probability', mode: 'binomial' });
  assert.equal(probPreset.p1, 75, '概率题干数值应自动映射为动态沙盒初始滑块值');

  // v14：smoke-library.mjs 不再硬编码端口，ci.yml 不再用 || true 屏蔽图书馆冒烟
  const smokeLib = readFileSync(join(ROOT, 'scripts', 'smoke-library.mjs'), 'utf8');
  assert.ok(smokeLib.includes('process.argv[2]'), 'smoke-library.mjs 必须读取命令行端口参数');
  const ciYml = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.ok(!ciYml.includes('smoke-library.mjs http://127.0.0.1:5199 || true'), 'CI 不得用 || true 掩盖图书馆冒烟失败');
});

test('v15 前端契约：SW 预缓存覆盖全部前端模块、翻转闪卡与未授权预览视图闭合平衡', async () => {
  const swText = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');
  const requiredDirs = ['views', 'actions', 'staff', 'lib'];
  for (const dir of requiredDirs) {
    const abs = join(ROOT, 'public', dir);
    for (const name of readdirSync(abs)) {
      if (!name.endsWith('.js')) continue;
      const assetPath = `'/${dir}/${name}'`;
      assert.ok(swText.includes(assetPath), `public/sw.js 预缓存清单漏掉了前端模块 ${assetPath}`);
    }
  }
  state.learner = { code: 'L-TEST', consentShare: false };
  state.exercise = { id: 9, code: 'PH-9', kind: 'numeric', title: '预览测试', material: '已知 $a=2$', question: '求 $v$', packVersionNo: 1 };
  state.previewResult = { exerciseId: 9, assessment: { verdict: 'accept', findings: [] }, turn: { observation: '正确', question: '为什么？' } };
  assertBalancedDivs(renderExercise(), 'renderExercise(previewResult)');
  state.previewResult = null;

  state.flashcards = {
    queue: [{ exerciseId: 9, attemptId: 1, courseName: '大学物理', code: 'PH-9', title: '预览测试', errorLabel: '临界值漏检', overconfident: true, personalNote: '注意单位', lastCorrection: '已修正' }],
    flipped: true,
    passed: 0,
    total: 1,
  };
  assertBalancedDivs(renderProgressView(), 'renderProgressView(flashcards)');
  state.flashcards = null;

  // 中国大陆/离线环境零外网依赖契约：HTML 与 CSS 不得加载任何外部 CDN / Google Fonts
  const htmlFiles = ['index.html', 'staff.html', 'ops.html'];
  for (const name of htmlFiles) {
    const html = readFileSync(join(ROOT, 'public', name), 'utf8');
    const stripped = html.replace(/xmlns=['"][^'"]+['"]/g, '').replace(/data:image\/svg\+xml[^'"]+/g, '');
    assert.ok(!/(?:src|href)\s*=\s*['"]https?:\/\//i.test(stripped), `public/${name} 不得引用外部 HTTP(S) 脚本或样式`);
  }
  const cssFiles = [join(ROOT, 'public', 'app.css'), join(ROOT, 'public', 'styles', 'tokens.css'), join(ROOT, 'public', 'styles', 'paper-ink.css')];
  for (const file of cssFiles) {
    const css = readFileSync(file, 'utf8');
    assert.ok(!/@import\s+url\(['"]?https?:\/\//i.test(css), `${file} 不得通过 @import 拉取外部字体或样式`);
  }
});

test('v16 工程门禁：离线 QR SVG 生成器、.ico 多尺寸二进制结构与 Windows 启动/停服脚本契约', async () => {
  const { encodeQrMatrix, qrSvgHtml } = await import('../public/lib/qr-svg.js');
  const matrix = encodeQrMatrix('http://192.168.1.88:5178/#course/calculus');
  assert.ok(Array.isArray(matrix) && matrix.length >= 25, '局域网课程链接应生成合法 QR 矩阵');
  assert.equal(matrix[0][0], 1, '左上角定位符外框应为黑点');
  assert.equal(matrix[0][6], 1, '左上角定位符右上角应为黑点');
  const svg = qrSvgHtml('http://192.168.1.88:5178/', { size: 120 });
  assert.ok(svg.startsWith('<svg') && svg.includes('viewBox=') && svg.includes('<path'), '应输出内联 SVG 二维码');

  // 校验 public/app-icon.ico 混合格式（16/32/48/64 BMP-DIB + 256 PNG）二进制头与偏移完整性
  const ico = readFileSync(join(ROOT, 'public', 'app-icon.ico'));
  assert.equal(ico.readUInt16LE(0), 0, 'ICO reserved 字段应为 0');
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type 字段应为 1');
  const count = ico.readUInt16LE(4);
  assert.ok(count >= 5, `ICO 应包含至少 5 个尺寸帧，实际 ${count}`);
  for (let i = 0; i < count; i += 1) {
    const off = 6 + i * 16;
    const width = ico[off] === 0 ? 256 : ico[off];
    const bytesInRes = ico.readUInt32LE(off + 8);
    const imgOffset = ico.readUInt32LE(off + 12);
    assert.ok(bytesInRes > 64, `第 ${i} 帧 (${width}px) 数据体积异常过小`);
    assert.ok(imgOffset + bytesInRes <= ico.length, `第 ${i} 帧 (${width}px) 偏移越界`);
    if (width === 256) {
      assert.equal(ico.subarray(imgOffset, imgOffset + 4).toString('hex'), '89504e47', '256px 帧应为 PNG 签名');
    } else {
      assert.equal(ico.readUInt32LE(imgOffset), 40, `${width}px 帧应为 40 字节 BITMAPINFOHEADER`);
      assert.equal(ico.readUInt16LE(imgOffset + 14), 32, `${width}px 帧应为 32 位 ARGB`);
    }
  }

  // 校验 Windows VBS 启动器、bootstrap.ps1 与 stop.cmd 契约
  for (const scriptName of ['launch-app.vbs', 'start-hidden.vbs']) {
    const vbs = readFileSync(join(ROOT, 'scripts', scriptName), 'utf8');
    assert.ok(!vbs.includes('cmd /c set NODE_USE_ENV_PROXY=1 &&'), `${scriptName} 不得使用会注入尾随空格的 cmd /c set 语法`);
    assert.ok(vbs.includes('shell.Environment("PROCESS")("NODE_USE_ENV_PROXY") = "1"'), `${scriptName} 应通过 Process Environment 设置代理开关`);
    assert.ok(vbs.includes('ReadPortFromEnv'), `${scriptName} 应支持读取 .env 自定义 PORT`);
  }
  const psRaw = readFileSync(join(ROOT, 'scripts', 'bootstrap.ps1'));
  assert.equal(psRaw.subarray(0, 3).toString('hex'), 'efbbbf', 'scripts/bootstrap.ps1 必须带 UTF-8 BOM 以兼容 Windows PowerShell 5.1');
  const stopCmd = readFileSync(join(ROOT, 'scripts', 'legacy', 'stop.cmd'), 'utf8');
  assert.ok(stopCmd.includes('server.mjs') && stopCmd.includes('Stop-Process'), 'stop.cmd 应能优雅停止后台 server.mjs');
});
