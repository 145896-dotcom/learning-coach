import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config, ROOT } from './config.mjs';
import { ensureLearnerCookieSecret } from './domain/learner-session.mjs';

let handle = null;

export function nowIso() {
  return new Date().toISOString();
}

export function openDatabase(options = {}) {
  const file = options.file ?? config.dbFile;
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (options.migrate !== false) migrate(db);
  return db;
}

export function migrate(db) {
  const schema = readFileSync(resolve(ROOT, 'src', 'schema.sql'), 'utf8');
  db.exec(schema);
  ensureColumns(db);
  backfillClaimCodes(db);
  // 学生端编号 cookie 的签名密钥：不存在时自动生成，保证升级后旧库也能直接启动
  ensureLearnerCookieSecret(db);
}

// 老库里没有激活码的受试者，启动时补上（幂等）
function backfillClaimCodes(db) {
  const rows = db.prepare("SELECT id FROM participants WHERE claim_code IS NULL OR claim_code = ''").all();
  if (!rows.length) return;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const update = db.prepare('UPDATE participants SET claim_code = ? WHERE id = ?');
  for (const row of rows) {
    const bytes = randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i += 1) code += alphabet[bytes[i] % alphabet.length];
    update.run(code, row.id);
  }
}

// 老库平滑升级：CREATE TABLE IF NOT EXISTS 不会补列，这里逐列检查后 ALTER
const COLUMN_ADDITIONS = [
  ['scores', 'source', "TEXT NOT NULL DEFAULT 'human'"],
  ['scores', 'model', 'TEXT'],
  ['scores', 'ai_detail', "TEXT NOT NULL DEFAULT ''"],
  ['scores', 'spot_check', 'INTEGER NOT NULL DEFAULT 0'],
  ['scores', 'review_note', "TEXT NOT NULL DEFAULT ''"],
  ['scores', 'reviewed_at', 'TEXT'],
  ['attempts', 'explanation', "TEXT NOT NULL DEFAULT ''"],
  ['attempts', 'late', 'INTEGER NOT NULL DEFAULT 0'],
  ['participants', 'claim_code', "TEXT NOT NULL DEFAULT ''"],
  ['learners', 'notify_opt_out', 'INTEGER NOT NULL DEFAULT 0'],
  ['attempts', 'review_item_id', 'INTEGER'],
  ['attempts', 'retest_form_id', 'INTEGER'],
  ['books', 'ebook_status', "TEXT NOT NULL DEFAULT 'unknown'"],
  ['books', 'ebook_note', "TEXT NOT NULL DEFAULT ''"],
  ['pack_versions', 'content_hash', 'TEXT'],
  ['pack_versions', 'validation_json', "TEXT NOT NULL DEFAULT '{}'"],
  ['learner_ai_configs', 'verified_at', 'TEXT'],
  ['learner_ai_configs', 'last_test_ok', 'INTEGER'],
  ['learner_ai_configs', 'last_test_latency_ms', 'INTEGER'],
  ['learner_ai_configs', 'last_test_message', "TEXT NOT NULL DEFAULT ''"],
  ['learners', 'pin_hash', "TEXT NOT NULL DEFAULT ''"],
  ['attempts', 'error_tag', "TEXT NOT NULL DEFAULT ''"],
  ['attempts', 'confidence', "TEXT NOT NULL DEFAULT ''"],
  ['custom_questions', 'kp_id', 'INTEGER'],
];

function ensureColumns(db) {
  for (const [table, column, definition] of COLUMN_ADDITIONS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    if (!columns.includes(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}

export function getDb() {
  if (!handle) handle = openDatabase();
  return handle;
}

export function setDb(db) {
  handle = db;
}

export function closeDb() {
  if (handle) {
    try { handle.close(); } catch { /* already closed */ }
    handle = null;
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
}

export function dbExists(file = config.dbFile) {
  return existsSync(file);
}

export function getMeta(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

export function audit(db, { actorKind = 'system', actorName = 'system', action, target = '', detail = {} }) {
  db.prepare('INSERT INTO audits (at, actor_kind, actor_name, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(nowIso(), actorKind, actorName, action, target, JSON.stringify(detail ?? {}));
}