// 电子图书馆端到端冒烟：书架 → 笔记 → 借阅 → 归还 → 清理
const base = process.argv[2] || 'http://127.0.0.1:5178';
const jar = new Map();

async function call(method, path, body) {
  const headers = {};
  if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  for (const raw of res.headers.getSetCookie()) {
    const [pair] = raw.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: res.status, json, text };
}

const ok = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};

const session = await call('POST', '/api/student/session', {});
ok('创建匿名会话', session.status === 200);

const list = await call('GET', '/api/books');
ok('书目检索', list.json.total >= 20, `${list.json.total} 本`);
const bookId = list.json.books[0].id;

const needConsent = await call('PUT', `/api/books/${bookId}/shelf`, { status: 'reading' });
ok('未同意前书架写操作返回 409', needConsent.status === 409, `status=${needConsent.status}`);

const consent = await call('POST', '/api/student/consent', { share: true, model: false });
ok('开启匿名学习记录同意', consent.status === 200);

const empty = await call('GET', '/api/books/shelf');
ok('空书架', empty.json.items.length === 0);

const shelf = await call('PUT', `/api/books/${bookId}/shelf`, { status: 'reading' });
ok('加入书架（在读）', shelf.status === 200 && shelf.json?.shelf?.status === 'reading', JSON.stringify(shelf.json));

const detail = await call('GET', `/api/books/${bookId}`);
ok('详情带书架与阅读入口', detail.json.shelf?.status === 'reading' && detail.json.links.length >= 2, `${detail.json.links.length} 个入口`);

const note = await call('POST', `/api/books/${bookId}/notes`, { body: '第 2 章讲了极限的 ε-δ 定义，回头补例题。', chapter: '第2章' });
ok('写笔记', note.status === 200 && note.json.notes.length === 1);

const noteId = note.json.note.id;
const del = await call('DELETE', `/api/books/notes/${noteId}`);
ok('删笔记', del.status === 200);

const borrow = await call('POST', `/api/books/${bookId}/borrow`, {});
ok('借阅', borrow.status === 200 && borrow.json.loan.daysLeft === 14, `剩 ${borrow.json.loan?.daysLeft} 天`);

const twice = await call('POST', `/api/books/${bookId}/borrow`, {});
ok('重复借阅被拒', twice.status === 409, `status=${twice.status}`);

const shelf2 = await call('GET', '/api/books/shelf');
ok('书架统计', shelf2.json.counts.reading === 1 && shelf2.json.loans.length === 1);

const back = await call('POST', `/api/books/${bookId}/return`, {});
ok('归还', back.status === 200);

const done = await call('PUT', `/api/books/${bookId}/shelf`, { status: 'done' });
ok('标记读完且进度 100', done.json.shelf.status === 'done' && done.json.shelf.progress === 100);

const removed = await call('DELETE', `/api/books/${bookId}/shelf`);
ok('移出书架', removed.status === 200);

const bad = await call('POST', `/api/books/${bookId}/notes`, { body: '   ' });
ok('空笔记被拒', bad.status === 400, `status=${bad.status}`);
