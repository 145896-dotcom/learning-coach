// 开发期冒烟脚本：用真实 HTTP 走一遍学生与教师主流程。
// 用法：node scripts/smoke.mjs [baseUrl]
const base = process.argv[2] || 'http://127.0.0.1:5178';

const jar = new Map();
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
async function call(method, path, body) {
  const headers = {};
  if (jar.size) headers.cookie = cookieHeader();
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const raw of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    const [pair] = raw.split(';');
    const idx = pair.indexOf('=');
    jar.set(pair.slice(0, idx), pair.slice(idx + 1));
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* csv or html */ }
  return { status: res.status, json, text };
}

function check(label, condition, extra = '') {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    console.log(`  FAIL ${label} ${extra}`);
    process.exitCode = 1;
  }
}

const run = async () => {
  console.log('学生端');
  const boot = await call('GET', '/api/student/bootstrap');
  check('bootstrap 200', boot.status === 200);

  const session = await call('POST', '/api/student/session', {});
  check('创建匿名编号', session.status === 200 && session.json.learner.code, JSON.stringify(session.json).slice(0, 120));
  const code = session.json.learner.code;

  const resumed = await call('POST', '/api/student/session', { code });
  check('用同一编号续用', resumed.status === 200 && resumed.json.learner.code === code);

  const list = await call('GET', '/api/student/exercises?course=english');
  check('取英语练习列表', list.status === 200 && list.json.exercises.length >= 6, JSON.stringify(list.json).slice(0, 120));
  const ex = list.json.exercises.find((e) => e.code === 'EN-T1');

  const blocked = await call('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone needs the library to stay open all night.' });
  check('未同意时拒绝保存（409）', blocked.status === 409, JSON.stringify(blocked.json));

  await call('POST', '/api/student/consent', { share: true, model: false });

  const first = await call('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone needs the library to stay open all night.' });
  check('首次提交成功', first.status === 200 && first.json.turn?.question, JSON.stringify(first.json).slice(0, 200));
  check('首次提交给出追问', /everyone|all night|调查/i.test(first.json.turn?.observation || ''), first.json.turn?.observation);

  const again = await call('POST', '/api/student/attempts', { exerciseId: ex.id, body: 'Everyone needs the library to stay open all night.' });
  check('重复提交不产生新记录', again.status === 200 && again.json.alreadySubmitted === true && again.json.attempt.id === first.json.attempt.id);

  const hint = await call('POST', `/api/student/attempts/${first.json.attempt.id}/hint`, { level: 2 });
  check('二级提示可用', hint.status === 200 && hint.json.turn.content.length > 10);

  const corr = await call('POST', `/api/student/attempts/${first.json.attempt.id}/correction`, {
    body: 'Twelve of the 20 students we surveyed wanted longer evening hours. I suggest keeping the library open later on weekdays.',
  });
  check('订正单独记录', corr.status === 200 && corr.json.assessment.verdict === 'accept', JSON.stringify(corr.json).slice(0, 200));

  const summary = await call('POST', `/api/student/attempts/${first.json.attempt.id}/summary`, {});
  check('生成求助摘要', summary.status === 200 && summary.json.text.includes('学习陪练求助摘要'));

  const fav = await call('POST', '/api/student/favorites', { text: '原文的哪个词支持这个判断？', courseId: 'english' });
  check('收藏自查问题', fav.status === 200 && fav.json.favorite.id > 0);

  const prog = await call('GET', '/api/student/progress');
  check('进度可读', prog.status === 200 && prog.json.courses.length >= 5);

  const retest = await call('GET', '/api/student/retest?course=english');
  check('非试点学生复测入口关闭', retest.status === 200 && retest.json.available === false, JSON.stringify(retest.json).slice(0, 120));

  console.log('程序设计');
  const pgList = await call('GET', '/api/student/exercises?course=programming');
  const pg = pgList.json.exercises.find((e) => e.code === 'PG-T4');
  const wrong = await call('POST', '/api/student/attempts', { exerciseId: pg.id, body: 'score > 60' });
  check('错误条件被判否定', wrong.json.assessment.verdict === 'deny', JSON.stringify(wrong.json.assessment).slice(0, 200));
  const parse = await call('POST', '/api/student/preview', { exerciseId: pg.id, body: 'rm -rf /' });
  check('非条件输入返回追问而非执行', parse.status === 200 && parse.json.assessment.verdict === 'ask', JSON.stringify(parse.json).slice(0, 160));

  console.log('教师端');
  const login = await call('POST', '/api/auth/login', { username: 'teacher.english', password: 'wrong' });
  check('错误口令被拒', login.status === 401);
  const creds = process.env.SMOKE_PASSWORD;
  if (creds) {
    const ok = await call('POST', '/api/auth/login', { username: 'teacher.english', password: creds });
    check('教师登录', ok.status === 200, JSON.stringify(ok.json).slice(0, 120));
    const overview = await call('GET', '/api/teacher/overview');
    check('教师概览', overview.status === 200 && overview.json.courses.length >= 1);
    const scoring = await call('GET', '/api/teacher/scoring?course=english');
    check('盲评列表不暴露组别', scoring.status === 200 && scoring.json.items.every((i) => i.lockedAt || i.group === null));
  } else {
    console.log('  (skip 教师登录：未设置 SMOKE_PASSWORD)');
  }

  console.log('权限');
  jar.delete('lc_session');
  const forbidden = await call('GET', '/api/teacher/overview');
  check('未登录访问教师接口被拒', forbidden.status === 401);

  const assistantPassword = process.env.SMOKE_ASSISTANT_PASSWORD;
  if (assistantPassword) {
    console.log('助教端');
    const loginAssistant = await call('POST', '/api/auth/login', { username: 'assistant', password: assistantPassword });
    check('助教登录', loginAssistant.status === 200);
    const participants = await call('GET', '/api/assistant/participants?course=programming');
    check('受试者名单', participants.status === 200 && participants.json.participants.length === 24);
    const grouping = await call('POST', '/api/assistant/grouping', { course: 'programming', seed: 'SMOKE-01' });
    if (grouping.status === 409) {
      console.log(`  skip 分组已锁定（重跑 seed 后可再测）：${grouping.json?.error?.message}`);
    } else {
      check('生成分层随机分组', grouping.status === 200 && grouping.json.run.result.assignments.length === 24, JSON.stringify(grouping.json).slice(0, 160));
      const totals = grouping.json.run.result.totals;
      check('两组人数平衡', Math.abs(totals.coach - totals.commentary) <= 1, JSON.stringify(totals));
      const lockByAssistant = await call('POST', `/api/assistant/grouping/${grouping.json.run.id}/lock`, {});
      check('助教不能自行锁组', lockByAssistant.status === 403);
      const lock = await call('POST', `/api/assistant/grouping/${grouping.json.run.id}/lock`, { confirmedByTeacher: true });
      check('老师确认后锁定分组', lock.status === 200 && lock.json.ok === true);
    }
    const session = await call('PATCH', `/api/assistant/session/${participants.json.participants[0].participantId}`, { trainingEndAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString() });
    check('登记练习结束时间', session.status === 200 && session.json.session.dueAt, JSON.stringify(session.json).slice(0, 160));
    const teacherApi = await call('GET', '/api/teacher/overview');
    check('助教不能访问教师接口', teacherApi.status === 403);
    jar.delete('lc_session');
  }

  const adminPassword = process.env.SMOKE_ADMIN_PASSWORD;
  if (adminPassword) {
    console.log('管理端');
    const loginAdmin = await call('POST', '/api/auth/login', { username: 'admin', password: adminPassword });
    check('管理员登录', loginAdmin.status === 200);
    const system = await call('GET', '/api/admin/system');
    check('系统信息', system.status === 200 && system.json.counts.courses >= 5);
    const backup = await call('POST', '/api/admin/backup', {});
    check('在线备份', backup.status === 200 && backup.json.backup.ok === true);
    const exported = await call('GET', '/api/admin/export');
    check('匿名导出', exported.status === 200 && exported.json.courses.length >= 5 && exported.json.attemptBodies === undefined);
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
