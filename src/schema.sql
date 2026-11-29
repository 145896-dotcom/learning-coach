PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('teacher','assistant','admin')),
  display_name  TEXT NOT NULL,
  course_code   TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  is_demo       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('live','pending_review')),
  summary     TEXT NOT NULL DEFAULT '',
  owner_role  TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pack_versions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id        TEXT NOT NULL REFERENCES courses(code),
  version_no       INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('draft','published','paused','archived')),
  label            TEXT NOT NULL,
  rubric_json      TEXT NOT NULL DEFAULT '{}',
  requires_signoff INTEGER NOT NULL DEFAULT 1,
  signed_off_by    TEXT,
  signed_off_at    TEXT,
  created_by       TEXT NOT NULL DEFAULT 'seed',
  created_at       TEXT NOT NULL,
  published_at     TEXT,
  published_by     TEXT,
  note             TEXT NOT NULL DEFAULT '',
  UNIQUE (course_id, version_no)
);

CREATE TABLE IF NOT EXISTS exercises (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_version_id INTEGER NOT NULL REFERENCES pack_versions(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('training','retest')),
  kind            TEXT NOT NULL CHECK (kind IN ('english','program','choice','numeric','open')),
  title           TEXT NOT NULL,
  material        TEXT NOT NULL DEFAULT '',
  question        TEXT NOT NULL,
  requirement     TEXT NOT NULL DEFAULT '',
  rubric_json     TEXT NOT NULL DEFAULT '{}',
  hints_json      TEXT NOT NULL DEFAULT '{}',
  insufficient_json TEXT NOT NULL DEFAULT '{}',
  commentary      TEXT NOT NULL DEFAULT '',
  checker_json    TEXT NOT NULL DEFAULT '{}',
  pair_code       TEXT,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  UNIQUE (pack_version_id, code)
);

CREATE TABLE IF NOT EXISTS participants (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id  TEXT NOT NULL REFERENCES courses(code),
  anon_code  TEXT NOT NULL,
  claim_code TEXT NOT NULL DEFAULT '',
  group_code TEXT CHECK (group_code IN ('coach','commentary')),
  stratum    TEXT NOT NULL DEFAULT '',
  allocation TEXT NOT NULL DEFAULT 'unassigned' CHECK (allocation IN ('unassigned','assigned','withdrawn')),
  pack_version_id INTEGER REFERENCES pack_versions(id),
  is_demo    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (course_id, anon_code)
);

CREATE TABLE IF NOT EXISTS pilot_sessions (
  participant_id   INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  training_exercise_id INTEGER REFERENCES exercises(id),
  retest_exercise_id   INTEGER REFERENCES exercises(id),
  training_end_at  TEXT,
  retest_at        TEXT,
  early_verified   INTEGER NOT NULL DEFAULT 0,
  missing_reason   TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learners (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  anon_code      TEXT NOT NULL UNIQUE,
  participant_id INTEGER REFERENCES participants(id),
  consent_share  INTEGER NOT NULL DEFAULT 0,
  consent_model  INTEGER NOT NULL DEFAULT 0,
  consent_at     TEXT,
  is_demo        INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  last_seen_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id      INTEGER NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  participant_id  INTEGER REFERENCES participants(id),
  course_id       TEXT NOT NULL REFERENCES courses(code),
  pack_version_id INTEGER NOT NULL REFERENCES pack_versions(id),
  exercise_id     INTEGER NOT NULL REFERENCES exercises(id),
  stage           TEXT NOT NULL CHECK (stage IN ('first','correction','retest_first','retest_repeat')),
  body            TEXT NOT NULL,
  explanation     TEXT NOT NULL DEFAULT '',
  mode            TEXT NOT NULL DEFAULT 'rule' CHECK (mode IN ('rule','model')),
  early           INTEGER NOT NULL DEFAULT 0,
  client_nonce    TEXT,
  created_at      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_first
  ON attempts (learner_id, exercise_id) WHERE stage = 'first';
CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_retest
  ON attempts (learner_id, exercise_id) WHERE stage = 'retest_first';
CREATE INDEX IF NOT EXISTS ix_attempt_learner ON attempts (learner_id, course_id);

CREATE TABLE IF NOT EXISTS coach_turns (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  turn_no    INTEGER NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('feedback','question','hint','summary')),
  level      INTEGER,
  content    TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'rule' CHECK (source IN ('rule','model','fallback')),
  meta_json  TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- 训练卡点指标：每题一次训练/订正的判定摘要、提示依赖与耗时。
-- 只放可聚合的数字与判定，不放学生作答原文（教师报表不暴露训练正文）。
CREATE TABLE IF NOT EXISTS attempt_metrics (
  attempt_id   INTEGER PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
  verdict      TEXT,
  findings_json TEXT NOT NULL DEFAULT '[]',
  hint_count   INTEGER NOT NULL DEFAULT 0,
  rounds       INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER,
  updated_at   TEXT NOT NULL
);

-- 知识点树：课程 → 知识点（parent_id 预留二级）。source 标记 seed/derived/teacher。
CREATE TABLE IF NOT EXISTS knowledge_points (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id  TEXT NOT NULL REFERENCES courses(code),
  code       TEXT NOT NULL,
  name       TEXT NOT NULL,
  parent_id  INTEGER REFERENCES knowledge_points(id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT 'teacher',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (course_id, code)
);

-- 题 × 知识点。weight 作为难度 b（-1..1，教师按 1..5 录入后换算），
-- rubric_key 仅用于复测：把评分项 k/l/m 映射到知识点，独立证据按项记分。
CREATE TABLE IF NOT EXISTS exercise_kc (
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  kp_id       INTEGER NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  weight      REAL NOT NULL DEFAULT 0,
  rubric_key  TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (exercise_id, kp_id)
);
CREATE INDEX IF NOT EXISTS ix_exercise_kc_kp ON exercise_kc(kp_id);

-- 掌握度证据：kind=independent 只来自按时/非提前且已锁定的复测；scaffolded 来自训练首答与订正。
CREATE TABLE IF NOT EXISTS mastery_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  kp_id      INTEGER NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  attempt_id INTEGER REFERENCES attempts(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('independent','scaffolded')),
  score      INTEGER NOT NULL CHECK (score IN (0,1)),
  created_at TEXT NOT NULL,
  UNIQUE (attempt_id, kp_id, kind)
);
CREATE INDEX IF NOT EXISTS ix_mastery_events_learner ON mastery_events(learner_id, kp_id);

-- 掌握度快照：由事件全量重放得到，读接口直接取。
CREATE TABLE IF NOT EXISTS mastery (
  learner_id          INTEGER NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  kp_id               INTEGER NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  independent_theta   REAL NOT NULL DEFAULT 0,
  scaffold_theta      REAL NOT NULL DEFAULT 0,
  independent_count   INTEGER NOT NULL DEFAULT 0,
  scaffold_count      INTEGER NOT NULL DEFAULT 0,
  independently_mastered INTEGER NOT NULL DEFAULT 0,
  last_event_at       TEXT,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (learner_id, kp_id)
);

CREATE TABLE IF NOT EXISTS favorites (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  course_id  TEXT NOT NULL REFERENCES courses(code),
  text       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scores (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id  INTEGER NOT NULL UNIQUE REFERENCES attempts(id) ON DELETE CASCADE,
  blind_code  TEXT NOT NULL UNIQUE,
  reviewer_id INTEGER REFERENCES users(id),
  k           INTEGER CHECK (k IN (0,1)),
  l           INTEGER CHECK (l IN (0,1)),
  m           INTEGER CHECK (m IN (0,1)),
  verdict     TEXT CHECK (verdict IN ('pass','fail','pending')),
  evidence    TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT 'human' CHECK (source IN ('ai','mixed','rule','human','unavailable')),
  model       TEXT,
  ai_detail   TEXT NOT NULL DEFAULT '',
  spot_check  INTEGER NOT NULL DEFAULT 0,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  locked_at   TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS samples (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id       TEXT NOT NULL REFERENCES courses(code),
  code            TEXT NOT NULL,
  expected_type   TEXT NOT NULL CHECK (expected_type IN ('correct','typical_error','insufficient')),
  pack_version_id INTEGER REFERENCES pack_versions(id),
  exercise_code   TEXT NOT NULL DEFAULT '',
  material_ref    TEXT NOT NULL DEFAULT '',
  sample_body     TEXT NOT NULL DEFAULT '',
  expected_verdict TEXT,
  actual_verdict  TEXT,
  reviewer        TEXT NOT NULL DEFAULT '',
  evidence        TEXT NOT NULL DEFAULT '',
  result          TEXT NOT NULL DEFAULT '',
  updated_at      TEXT,
  UNIQUE (course_id, code)
);

CREATE TABLE IF NOT EXISTS assignment_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id   TEXT NOT NULL REFERENCES courses(code),
  seed        TEXT NOT NULL,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  locked      INTEGER NOT NULL DEFAULT 0,
  locked_by   TEXT,
  locked_at   TEXT,
  result_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS audits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS ix_audit_at ON audits (at DESC);
-- 教材库：只存书目元数据（题名、责任者、版次、出版项、ISBN、对应课程与章节），
-- 不含任何正文内容。检索靠 LIKE，书目规模在几十到几百本，不需要全文索引。
CREATE TABLE IF NOT EXISTS books (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  subtitle    TEXT NOT NULL DEFAULT '',
  authors     TEXT NOT NULL DEFAULT '',
  edition     TEXT NOT NULL DEFAULT '',
  publisher   TEXT NOT NULL DEFAULT '',
  year        TEXT NOT NULL DEFAULT '',
  isbn        TEXT NOT NULL DEFAULT '',
  category    TEXT NOT NULL DEFAULT '公共基础课',
  kind        TEXT NOT NULL DEFAULT '教材',
  courses     TEXT NOT NULL DEFAULT '',
  chapters    TEXT NOT NULL DEFAULT '',
  summary     TEXT NOT NULL DEFAULT '',
  link        TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
CREATE INDEX IF NOT EXISTS idx_books_category ON books(category);
-- 电子图书馆：书架、笔记、借阅。
-- 只围绕书目元数据，不存书的正文。
CREATE TABLE IF NOT EXISTS book_shelf (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL REFERENCES learners(id),
  book_id    INTEGER NOT NULL REFERENCES books(id),
  status     TEXT NOT NULL DEFAULT 'want',      -- want | reading | done
  progress   INTEGER NOT NULL DEFAULT 0,        -- 0-100
  updated_at TEXT NOT NULL,
  UNIQUE (learner_id, book_id)
);
CREATE INDEX IF NOT EXISTS idx_book_shelf_learner ON book_shelf(learner_id);

CREATE TABLE IF NOT EXISTS book_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL REFERENCES learners(id),
  book_id    INTEGER NOT NULL REFERENCES books(id),
  chapter    TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_book_notes_book ON book_notes(book_id, learner_id);

CREATE TABLE IF NOT EXISTS book_loans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id  INTEGER NOT NULL REFERENCES learners(id),
  book_id     INTEGER NOT NULL REFERENCES books(id),
  borrowed_at TEXT NOT NULL,
  due_at      TEXT NOT NULL,
  returned_at TEXT,
  renewals    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_book_loans_open ON book_loans(learner_id, returned_at);
