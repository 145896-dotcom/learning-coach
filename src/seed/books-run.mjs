import { nowIso } from '../db.mjs';
import { BOOKS } from './books.mjs';

/**
 * 把教材库书目写进数据库。
 * 幂等：按「题名 + 版次」匹配，存在则更新，不存在则插入。
 * @returns {{inserted: number, updated: number}}
 */
export function seedBooks(db, { books = BOOKS } = {}) {
  const find = db.prepare('SELECT id FROM books WHERE title = ? AND edition = ?');
  const insert = db.prepare(`
    INSERT INTO books (title, subtitle, authors, edition, publisher, year, isbn, category, kind,
                       courses, chapters, summary, link, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const update = db.prepare(`
    UPDATE books SET subtitle=?, authors=?, publisher=?, year=?, isbn=?, category=?, kind=?,
                     courses=?, chapters=?, summary=?, link=?, sort_order=?, updated_at=?
    WHERE id=?
  `);

  let inserted = 0;
  let updated = 0;
  db.exec('BEGIN');
  try {
    books.forEach((book, index) => {
      const now = nowIso();
      const existing = find.get(book.title, book.edition || '');
      if (existing) {
        update.run(
          book.subtitle || '', book.authors || '', book.publisher || '', book.year || '', book.isbn || '',
          book.category || '公共基础课', book.kind || '教材', book.courses || '', book.chapters || '',
          book.summary || '', book.link || '', index + 1, now, existing.id,
        );
        updated += 1;
      } else {
        insert.run(
          book.title, book.subtitle || '', book.authors || '', book.edition || '', book.publisher || '',
          book.year || '', book.isbn || '', book.category || '公共基础课', book.kind || '教材',
          book.courses || '', book.chapters || '', book.summary || '', book.link || '', index + 1, now, now,
        );
        inserted += 1;
      }
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { inserted, updated };
}
