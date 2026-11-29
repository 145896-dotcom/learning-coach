import { HttpError } from '../http.mjs';
import { requireUser } from '../auth.mjs';
import { nowIso } from '../db.mjs';

const CATEGORIES = ['公共基础课', '专业课 · 408', '通识与思政'];
const KINDS = ['教材', '参考书'];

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
    updatedAt: row.updated_at,
  };
}

function courseNameMap(db) {
  const map = {};
  for (const row of db.prepare('SELECT code, name FROM courses').all()) map[row.code] = row.name;
  return map;
}

/** 简单的相关度：题名命中 > 作者 > 出版社 > ISBN > 章节/简介 */
function scoreHit(book, q) {
  const needle = q.toLowerCase();
  const fields = [
    [book.title, 100],
    [book.subtitle, 60],
    [book.authors, 50],
    [book.publisher, 30],
    [book.isbn, 40],
    [book.chapters, 20],
    [book.summary, 10],
  ];
  let score = 0;
  for (const [value, weight] of fields) {
    if (String(value || '').toLowerCase().includes(needle)) score += weight;
  }
  return score;
}

export default function register(router) {
  // ---- 公开检索 ----
  router.get('/api/books', async (ctx) => {
    const q = String(ctx.query.get('q') || '').trim();
    const course = String(ctx.query.get('course') || '').trim();
    const category = String(ctx.query.get('category') || '').trim();
    const kind = String(ctx.query.get('kind') || '').trim();

    const where = [];
    const params = [];
    if (course) {
      where.push("(',' || courses || ',') LIKE ?");
      params.push(`%,${course},%`);
    }
    if (category) {
      where.push('category = ?');
      params.push(category);
    }
    if (kind) {
      where.push('kind = ?');
      params.push(kind);
    }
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

  router.get('/api/books/:id', async (ctx) => {
    const row = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(Number(ctx.params.id));
    if (!row) throw new HttpError(404, 'book_not_found', '没有这本书');
    return { book: rowToBook(row, courseNameMap(ctx.db)) };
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
      title,
      String(body.subtitle || '').trim(),
      String(body.authors || '').trim(),
      String(body.edition || '').trim(),
      String(body.publisher || '').trim(),
      String(body.year || '').trim(),
      String(body.isbn || '').trim(),
      CATEGORIES.includes(body.category) ? body.category : CATEGORIES[0],
      KINDS.includes(body.kind) ? body.kind : KINDS[0],
      Array.isArray(body.courses) ? body.courses.join(',') : String(body.courses || '').trim(),
      String(body.chapters || '').trim(),
      String(body.summary || '').trim(),
      String(body.link || '').trim(),
      Number(body.sortOrder || 0),
      now,
      now,
    );
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(now, user.role, user.username, 'book_create', String(info.lastInsertRowid), JSON.stringify({ title }));
    const row = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(Number(info.lastInsertRowid));
    return { book: rowToBook(row, courseNameMap(ctx.db)) };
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
      courses: body.courses !== undefined
        ? (Array.isArray(body.courses) ? body.courses.join(',') : String(body.courses).trim())
        : existing.courses,
      chapters: body.chapters !== undefined ? String(body.chapters).trim() : existing.chapters,
      summary: body.summary !== undefined ? String(body.summary).trim() : existing.summary,
      link: body.link !== undefined ? String(body.link).trim() : existing.link,
      sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : existing.sort_order,
    };
    if (!merged.title) throw new HttpError(400, 'title_required', '书名不能为空');
    const now = nowIso();
    ctx.db.prepare(`
      UPDATE books SET title=?, subtitle=?, authors=?, edition=?, publisher=?, year=?, isbn=?,
        category=?, kind=?, courses=?, chapters=?, summary=?, link=?, sort_order=?, updated_at=? WHERE id=?
    `).run(
      merged.title, merged.subtitle, merged.authors, merged.edition, merged.publisher, merged.year, merged.isbn,
      merged.category, merged.kind, merged.courses, merged.chapters, merged.summary, merged.link, merged.sortOrder, now, id,
    );
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(now, user.role, user.username, 'book_update', String(id), JSON.stringify({ title: merged.title }));
    return { book: rowToBook(ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id), courseNameMap(ctx.db)) };
  });

  router.delete('/api/books/:id', async (ctx) => {
    const user = requireUser(ctx, ['admin']);
    const id = Number(ctx.params.id);
    const existing = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'book_not_found', '没有这本书');
    ctx.db.prepare('DELETE FROM books WHERE id = ?').run(id);
    ctx.db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), user.role, user.username, 'book_delete', String(id), JSON.stringify({ title: existing.title }));
    return { ok: true };
  });
}
