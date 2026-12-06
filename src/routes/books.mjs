// 电子图书馆：书架、阅读笔记、借阅。
// 只围绕书目元数据运作，不存书的正文；阅读入口指向出版社或公共馆藏。

import { HttpError } from '../http.mjs';
import { nowIso } from '../db.mjs';
import { requireUser } from '../auth.mjs';
import { getLearner } from './shared.mjs';
import { accessForBook, flattenAccess, CHANNELS, CARSI } from '../seed/channels.mjs';

const CATEGORIES = ['公共基础课', '专业课 · 408', '通识与思政', '开放获取'];
const KINDS = ['教材', '参考书', '开放教材'];
const SHELF_STATUS = ['want', 'reading', 'done'];
const LOAN_DAYS = 14;

function rowToBook(row, courseNames = {}) {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    authors: row.authors,
    edition: row.edition,
    publisher: row.publisher,
    year: row.year,
    isbn: row.isbn,
    category: row.category,
    kind: row.kind,
    courses: row.courses ? row.courses.split(',').filter(Boolean) : [],
    courseNames: (row.courses || '').split(',').filter(Boolean).map((code) => courseNames[code] || code),
    chapters: row.chapters,
    summary: row.summary,
    link: row.link,
    sortOrder: row.sort_order,
    ebookStatus: row.ebook_status || 'unknown',
    ebookNote: row.ebook_note || '',
    updatedAt: row.updated_at,
  };
}

function courseNameMap(db) {
  const map = {};
  for (const row of db.prepare('SELECT code, name FROM courses').all()) map[row.code] = row.name;
  return map;
}

function scoreHit(book, q) {
  const needle = q.toLowerCase();
  const fields = [
    [book.title, 100], [book.subtitle, 60], [book.authors, 50], [book.publisher, 30],
    [book.isbn, 40], [book.chapters, 20], [book.summary, 10],
  ];
  let score = 0;
  for (const [value, weight] of fields) {
    if (String(value || '').toLowerCase().includes(needle)) score += weight;
  }
  return score;
}

/** 合法获取途径：校园网/CARSI 平台、出版社官方平台、开放获取、通用检索 */
function buildAccess(book) {
  const access = accessForBook(book);
  const links = flattenAccess(access);
  if (book.link) links.unshift({ label: '出版社页面', href: book.link, kind: 'publisher', note: '本书的官方介绍页。' });
  return { access, links };
}

function shelfFor(db, learnerId, bookId) {
  if (!learnerId) return null;
  const row = db.prepare('SELECT * FROM book_shelf WHERE learner_id = ? AND book_id = ?').get(learnerId, bookId);
  if (!row) return null;
  return { status: row.status, progress: row.progress, updatedAt: row.updated_at };
}

function openLoan(db, learnerId, bookId) {
  if (!learnerId) return null;
  const row = db.prepare('SELECT * FROM book_loans WHERE learner_id = ? AND book_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1')
    .get(learnerId, bookId);
  if (!row) return null;
  const due = new Date(row.due_at).getTime();
  return {
    id: row.id,
    borrowedAt: row.borrowed_at,
    dueAt: row.due_at,
    renewals: row.renewals,
    overdue: Date.now() > due,
    daysLeft: Math.max(0, Math.ceil((due - Date.now()) / 86400000)),
  };
}

function notesFor(db, learnerId, bookId) {
  if (!learnerId) return [];
  return db.prepare('SELECT * FROM book_notes WHERE learner_id = ? AND book_id = ? ORDER BY id DESC')
    .all(learnerId, bookId)
    .map((row) => ({ id: row.id, chapter: row.chapter, body: row.body, createdAt: row.created_at }));
}

export default function register(router) {
  // ---- 全部个人阅读笔记（必须在 /:id 之前）----
  router.get('/api/books/notes', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    if (!learner) return { notes: [], total: 0 };
    const q = String(ctx.query.get('q') || '').trim().toLowerCase();
    const rows = ctx.db.prepare(`
      SELECT n.id, n.book_id, n.chapter, n.body, n.created_at, b.title AS book_title, b.authors AS book_authors
      FROM book_notes n JOIN books b ON b.id = n.book_id
      WHERE n.learner_id = ?
      ORDER BY n.id DESC
    `).all(learner.id);
    let notes = rows.map((r) => ({
      id: r.id,
      bookId: r.book_id,
      bookTitle: r.book_title,
      bookAuthors: r.book_authors,
      chapter: r.chapter,
      body: r.body,
      createdAt: r.created_at,
    }));
    if (q) {
      notes = notes.filter((n) => `${n.bookTitle} ${n.chapter} ${n.body}`.toLowerCase().includes(q));
    }
    return { notes, total: notes.length };
  });

  // ---- 书架（必须排在 /:id 之前，否则 "shelf" 会被当成 id）----
  router.get('/api/books/shelf', async (ctx) => {
    const learner = getLearner(ctx, { required: false });
    if (!learner) return { items: [], counts: { want: 0, reading: 0, done: 0 }, notes: 0, loans: [] };
    const rows = ctx.db.prepare(`
      SELECT s.book_id, s.status, s.progress, s.updated_at AS shelf_updated_at,
             b.id, b.title, b.subtitle, b.authors, b.edition, b.publisher, b.year, b.isbn,
             b.category, b.kind, b.courses, b.chapters, b.summary, b.link, b.sort_order,
             b.ebook_status, b.ebook_note, b.updated_at
      FROM book_shelf s JOIN books b ON b.id = s.book_id
      WHERE s.learner_id = ? ORDER BY s.updated_at DESC
    `).all(learner.id);
    const names = courseNameMap(ctx.db);
    const notesByBook = new Map();
    for (const row of ctx.db.prepare('SELECT book_id, COUNT(*) AS n FROM book_notes WHERE learner_id = ? GROUP BY book_id').all(learner.id)) {
      notesByBook.set(row.book_id, row.n);
    }
    const counts = { want: 0, reading: 0, done: 0 };
    const items = rows.map((row) => {
      counts[row.status] = (counts[row.status] || 0) + 1;
      return {
        book: rowToBook(row, names),
        status: row.status,
        progress: row.progress,
        updatedAt: row.shelf_updated_at,
        noteCount: notesByBook.get(row.book_id) || 0,
        loan: openLoan(ctx.db, learner.id, row.book_id),
      };
    });
    const loans = ctx.db.prepare(`
      SELECT l.*, b.title FROM book_loans l JOIN books b ON b.id = l.book_id
      WHERE l.learner_id = ? AND l.returned_at IS NULL ORDER BY l.due_at
    `).all(learner.id).map((row) => ({
      id: row.id,
      bookId: row.book_id,
      title: row.title,
      dueAt: row.due_at,
      renewals: row.renewals,
      overdue: Date.now() > new Date(row.due_at).getTime(),
    }));
    const notes = ctx.db.prepare('SELECT COUNT(*) AS n FROM book_notes WHERE learner_id = ?').get(learner.id).n;
    return { items, counts, notes, loans };
  });

  // ---- 公开检索 ----
  router.get('/api/books', async (ctx) => {
    const q = String(ctx.query.get('q') || '').trim();
    const course = String(ctx.query.get('course') || '').trim();
    const category = String(ctx.query.get('category') || '').trim();
    const kind = String(ctx.query.get('kind') || '').trim();

    const where = [];
    const params = [];
    if (course) { where.push("(',' || courses || ',') LIKE ?"); params.push(`%,${course},%`); }
    if (category) { where.push('category = ?'); params.push(category); }
    if (kind) { where.push('kind = ?'); params.push(kind); }
    const sql = `SELECT * FROM books ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sort_order, id`;
    let rows = ctx.db.prepare(sql).all(...params);
    const names = courseNameMap(ctx.db);
    let books = rows.map((row) => rowToBook(row, names));

    if (q) {
      books = books
        .map((book) => ({ book, score: scoreHit(book, q) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.book.sortOrder - b.book.sortOrder)
        .map((item) => item.book);
    }

    return {
      books,
      total: books.length,
      facets: {
        categories: CATEGORIES,
        kinds: KINDS,
        courses: ctx.db.prepare('SELECT code, name FROM courses ORDER BY sort_order').all(),
      },
    };
  });

  // 获取途径总览：校园网 / CARSI 平台、出版社官方、开放获取
  router.get('/api/channels', async () => ({
    channels: CHANNELS,
    agency: CARSI,
  }));
  router.get('/api/books/:id', async (ctx) => {
    const row = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'book_not_found', '没有这本书');
    const learner = getLearner(ctx, { required: false });
    const book = rowToBook(row, courseNameMap(ctx.db));
    const { access, links } = buildAccess(book);
    return {
      book,
      access,
      links,
      shelf: shelfFor(ctx.db, learner?.id, book.id),
      loan: openLoan(ctx.db, learner?.id, book.id),
      notes: notesFor(ctx.db, learner?.id, book.id),
    };
  });

  // ---- 书架维护 ----
  router.put('/api/books/:id/shelf', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再维护个人书架');
    const bookId = Number(ctx.params.id);
    if (!ctx.db.prepare('SELECT id FROM books WHERE id = ?').get(bookId)) {
      throw new HttpError(404, 'book_not_found', '没有这本书');
    }
    const status = SHELF_STATUS.includes(ctx.body?.status) ? ctx.body.status : 'want';
    const rawProgress = Number(ctx.body?.progress ?? (status === 'done' ? 100 : 0));
    const progress = Number.isFinite(rawProgress) ? Math.max(0, Math.min(100, Math.round(rawProgress))) : (status === 'done' ? 100 : 0);
    const now = nowIso();
    ctx.db.prepare(`
      INSERT INTO book_shelf (learner_id, book_id, status, progress, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(learner_id, book_id) DO UPDATE SET status = excluded.status, progress = excluded.progress, updated_at = excluded.updated_at
    `).run(learner.id, bookId, status, progress, now);
    return { shelf: shelfFor(ctx.db, learner.id, bookId) };
  });

  router.delete('/api/books/:id/shelf', async (ctx) => {
    const learner = getLearner(ctx);
    ctx.db.prepare('DELETE FROM book_shelf WHERE learner_id = ? AND book_id = ?').run(learner.id, Number(ctx.params.id));
    return { ok: true };
  });

  // ---- 笔记 ----
  router.post('/api/books/:id/notes', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再保存阅读笔记');
    const bookId = Number(ctx.params.id);
    if (!ctx.db.prepare('SELECT id FROM books WHERE id = ?').get(bookId)) {
      throw new HttpError(404, 'book_not_found', '没有这本书');
    }
    const body = String(ctx.body?.body || '').trim();
    if (!body) throw new HttpError(400, 'note_empty', '笔记内容不能为空');
    if (body.length > 2000) throw new HttpError(400, 'note_too_long', '笔记请控制在 2000 字以内');
    const chapter = String(ctx.body?.chapter || '').trim().slice(0, 80);
    const now = nowIso();
    const info = ctx.db.prepare('INSERT INTO book_notes (learner_id, book_id, chapter, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(learner.id, bookId, chapter, body, now, now);
    return {
      note: { id: Number(info.lastInsertRowid), chapter, body, createdAt: now },
      notes: notesFor(ctx.db, learner.id, bookId),
    };
  });

  router.delete('/api/books/notes/:noteId', async (ctx) => {
    const learner = getLearner(ctx);
    const noteId = Number(ctx.params.noteId);
    const row = ctx.db.prepare('SELECT * FROM book_notes WHERE id = ?').get(noteId);
    if (!row) throw new HttpError(404, 'note_not_found', '没有这条笔记');
    if (row.learner_id !== learner.id) throw new HttpError(403, 'forbidden', '不能删除他人的笔记');
    ctx.db.prepare('DELETE FROM book_notes WHERE id = ?').run(noteId);
    return { ok: true };
  });

  // ---- 借阅 ----
  router.post('/api/books/:id/borrow', async (ctx) => {
    const learner = getLearner(ctx);
    if (!learner.consent_share) throw new HttpError(409, 'consent_required', '请先同意保存匿名学习记录，再开启 14 天阅读计划');
    const bookId = Number(ctx.params.id);
    const book = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
    if (!book) throw new HttpError(404, 'book_not_found', '没有这本书');
    if (openLoan(ctx.db, learner.id, bookId)) throw new HttpError(409, 'already_borrowed', '这本书你还没归还');
    const now = new Date();
    const due = new Date(now.getTime() + LOAN_DAYS * 86400000);
    ctx.db.prepare('INSERT INTO book_loans (learner_id, book_id, borrowed_at, due_at, returned_at, renewals) VALUES (?, ?, ?, ?, NULL, 0)')
      .run(learner.id, bookId, now.toISOString(), due.toISOString());
    return { loan: openLoan(ctx.db, learner.id, bookId) };
  });

  router.post('/api/books/:id/return', async (ctx) => {
    const learner = getLearner(ctx);
    const bookId = Number(ctx.params.id);
    const loan = ctx.db.prepare('SELECT * FROM book_loans WHERE learner_id = ? AND book_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1')
      .get(learner.id, bookId);
    if (!loan) throw new HttpError(404, 'no_open_loan', '这本书没有未归还的借阅');
    ctx.db.prepare('UPDATE book_loans SET returned_at = ? WHERE id = ?').run(nowIso(), loan.id);
    return { ok: true };
  });

  router.post('/api/books/:id/renew', async (ctx) => {
    const learner = getLearner(ctx);
    const bookId = Number(ctx.params.id);
    const loan = ctx.db.prepare('SELECT * FROM book_loans WHERE learner_id = ? AND book_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1')
      .get(learner.id, bookId);
    if (!loan) throw new HttpError(404, 'no_open_loan', '这本书当前没有进行中的阅读计划');
    if (Number(loan.renewals || 0) >= 2) {
      throw new HttpError(409, 'max_renewals_reached', '每轮阅读计划最多续期 2 次，可结束计划后重新开启');
    }
    const baseMs = Math.max(Date.now(), new Date(loan.due_at).getTime());
    const nextDue = new Date(baseMs + 7 * 86400000).toISOString();
    ctx.db.prepare('UPDATE book_loans SET due_at = ?, renewals = renewals + 1 WHERE id = ?').run(nextDue, loan.id);
    return { ok: true, loan: openLoan(ctx.db, learner.id, bookId) };
  });

  // ---- 维护（管理员）----
  router.post('/api/books', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const body = ctx.body || {};
    const title = String(body.title || '').trim();
    if (!title) throw new HttpError(400, 'title_required', '书名不能为空');
    const now = nowIso();
    const info = ctx.db.prepare(`
      INSERT INTO books (title, subtitle, authors, edition, publisher, year, isbn, category, kind, courses, chapters, summary, link, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      title, String(body.subtitle || '').trim(), String(body.authors || '').trim(), String(body.edition || '').trim(),
      String(body.publisher || '').trim(), String(body.year || '').trim(), String(body.isbn || '').trim(),
      CATEGORIES.includes(body.category) ? body.category : CATEGORIES[0],
      KINDS.includes(body.kind) ? body.kind : KINDS[0],
      Array.isArray(body.courses) ? body.courses.join(',') : String(body.courses || '').trim(),
      String(body.chapters || '').trim(), String(body.summary || '').trim(), String(body.link || '').trim(),
      Number(body.sortOrder || 0), now, now,
    );
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(now, user.role, user.username, 'book_create', String(info.lastInsertRowid), JSON.stringify({ title }));
    return { book: rowToBook(ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(Number(info.lastInsertRowid)), courseNameMap(ctx.db)) };
  });

  router.put('/api/books/:id', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const id = Number(ctx.params.id);
    const existing = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'book_not_found', '没有这本书');
    const body = ctx.body || {};
    const merged = {
      title: body.title !== undefined ? String(body.title).trim() : existing.title,
      subtitle: body.subtitle !== undefined ? String(body.subtitle).trim() : existing.subtitle,
      authors: body.authors !== undefined ? String(body.authors).trim() : existing.authors,
      edition: body.edition !== undefined ? String(body.edition).trim() : existing.edition,
      publisher: body.publisher !== undefined ? String(body.publisher).trim() : existing.publisher,
      year: body.year !== undefined ? String(body.year).trim() : existing.year,
      isbn: body.isbn !== undefined ? String(body.isbn).trim() : existing.isbn,
      category: body.category !== undefined ? String(body.category) : existing.category,
      kind: body.kind !== undefined ? String(body.kind) : existing.kind,
      courses: body.courses !== undefined ? (Array.isArray(body.courses) ? body.courses.join(',') : String(body.courses).trim()) : existing.courses,
      chapters: body.chapters !== undefined ? String(body.chapters).trim() : existing.chapters,
      summary: body.summary !== undefined ? String(body.summary).trim() : existing.summary,
      link: body.link !== undefined ? String(body.link).trim() : existing.link,
      sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : existing.sort_order,
    };
    if (!merged.title) throw new HttpError(400, 'title_required', '书名不能为空');
    ctx.db.prepare(`
      UPDATE books SET title=?, subtitle=?, authors=?, edition=?, publisher=?, year=?, isbn=?,
        category=?, kind=?, courses=?, chapters=?, summary=?, link=?, sort_order=?, updated_at=? WHERE id=?
    `).run(
      merged.title, merged.subtitle, merged.authors, merged.edition, merged.publisher, merged.year, merged.isbn,
      merged.category, merged.kind, merged.courses, merged.chapters, merged.summary, merged.link, merged.sortOrder, nowIso(), id,
    );
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'book_update', String(id), JSON.stringify({ title: merged.title }));
    return { book: rowToBook(ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id), courseNameMap(ctx.db)) };
  });

  router.delete('/api/books/:id', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const id = Number(ctx.params.id);
    const existing = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'book_not_found', '没有这本书');
    ctx.db.prepare('DELETE FROM book_notes WHERE book_id = ?').run(id);
    ctx.db.prepare('DELETE FROM book_shelf WHERE book_id = ?').run(id);
    ctx.db.prepare('DELETE FROM book_loans WHERE book_id = ?').run(id);
    ctx.db.prepare('DELETE FROM books WHERE id = ?').run(id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'book_delete', String(id), JSON.stringify({ title: existing.title }));
    return { ok: true };
  });
}
