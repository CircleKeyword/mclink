import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SqlValue = string | number | bigint | null | Uint8Array;

let handle: DatabaseSync | null = null;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email         TEXT UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member',
  status        TEXT NOT NULL DEFAULT 'active',
  mc_name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  mc_uuid       TEXT NOT NULL UNIQUE,
  avatar_color  TEXT NOT NULL DEFAULT '#1677ff',
  skin_hash     TEXT,
  skin_model    TEXT NOT NULL DEFAULT 'default',
  cape_hash     TEXT,
  ban_reason    TEXT,
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT 'web',
  client     TEXT,
  ip         TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id        TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  redirect_pattern TEXT NOT NULL,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_codes (
  code                  TEXT PRIMARY KEY,
  client_id             TEXT NOT NULL,
  user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri          TEXT NOT NULL,
  scope                 TEXT NOT NULL,
  code_challenge        TEXT,
  code_challenge_method TEXT,
  expires_at            TEXT NOT NULL,
  used_at               TEXT
);

CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  client_id  TEXT NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope      TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_rt_user ON oauth_refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_rt_expires ON oauth_refresh_tokens(expires_at);

CREATE TABLE IF NOT EXISTS yggdrasil_tokens (
  access_token TEXT PRIMARY KEY,
  client_token TEXT NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_at    TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  valid        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_ygg_user ON yggdrasil_tokens(user_id);

CREATE TABLE IF NOT EXISTS mc_joins (
  server_id    TEXT NOT NULL,
  username     TEXT NOT NULL COLLATE NOCASE,
  access_token TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  PRIMARY KEY (server_id, username)
);

CREATE TABLE IF NOT EXISTS email_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL COLLATE NOCASE,
  code_hash  TEXT NOT NULL,
  purpose    TEXT NOT NULL DEFAULT 'register',
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_codes ON email_codes(email, purpose, created_at);

CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  staff_only  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS threads (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id        INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title              TEXT NOT NULL,
  pinned             INTEGER NOT NULL DEFAULT 0,
  locked             INTEGER NOT NULL DEFAULT 0,
  deleted            INTEGER NOT NULL DEFAULT 0,
  view_count         INTEGER NOT NULL DEFAULT 0,
  reply_count        INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  last_post_at       TEXT NOT NULL,
  last_post_user_id  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_threads_cat ON threads(category_id, deleted, pinned, last_post_at);
CREATE INDEX IF NOT EXISTS idx_threads_last ON threads(deleted, last_post_at);

CREATE TABLE IF NOT EXISTS posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  floor      INTEGER NOT NULL DEFAULT 1,
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_thread ON posts(thread_id, deleted, id);

CREATE TABLE IF NOT EXISTS packs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  minecraft         TEXT NOT NULL,
  loader_type       TEXT NOT NULL DEFAULT 'fabric',
  loader_version    TEXT,
  java_major        INTEGER NOT NULL DEFAULT 17,
  latest_version_id INTEGER,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pack_versions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_id    INTEGER NOT NULL REFERENCES packs(id) ON DELETE CASCADE,
  version    TEXT NOT NULL,
  notes      TEXT NOT NULL DEFAULT '',
  manifest   TEXT NOT NULL,
  file_count INTEGER NOT NULL DEFAULT 0,
  total_size INTEGER NOT NULL DEFAULT 0,
  published  INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (pack_id, version)
);
CREATE INDEX IF NOT EXISTS idx_pack_versions ON pack_versions(pack_id, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   INTEGER,
  action     TEXT NOT NULL,
  target     TEXT,
  detail     TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(created_at);
`;

const SEED_CATEGORIES: Array<{ slug: string; name: string; description: string; sort: number; staffOnly?: boolean }> = [
  { slug: 'announcements', name: '服务器公告', description: '开服、维护、活动与规则更新', sort: 10, staffOnly: true },
  { slug: 'general', name: '综合讨论', description: '随便聊聊，交个朋友', sort: 20 },
  { slug: 'packs', name: '整合包与教程', description: '整合包玩法、配置与更新说明', sort: 30 },
  { slug: 'help', name: '问题求助', description: '启动器或游戏内遇到问题来这里', sort: 40 },
];

export function initDb(dataDir: string): DatabaseSync {
  const dir = path.join(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'mclink.db'));
  db.exec(SCHEMA);
  migrate(db);
  handle = db;
  seed(db);
  return db;
}

function migrate(db: DatabaseSync): void {
  const columns = new Set(
    (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((row) => row.name),
  );
  if (!columns.has('skin_hash')) db.exec('ALTER TABLE users ADD COLUMN skin_hash TEXT');
  if (!columns.has('skin_model')) db.exec("ALTER TABLE users ADD COLUMN skin_model TEXT NOT NULL DEFAULT 'default'");
  if (!columns.has('cape_hash')) db.exec('ALTER TABLE users ADD COLUMN cape_hash TEXT');

  const categoryColumns = new Set(
    (db.prepare('PRAGMA table_info(categories)').all() as Array<{ name: string }>).map((row) => row.name),
  );
  if (!categoryColumns.has('staff_only')) {
    db.exec('ALTER TABLE categories ADD COLUMN staff_only INTEGER NOT NULL DEFAULT 0');
    db.exec("UPDATE categories SET staff_only = 1 WHERE slug = 'announcements'");
  }
}

function seed(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number } | undefined;
  if ((row?.c ?? 0) > 0) return;
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT INTO categories (slug, name, description, sort, staff_only, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const category of SEED_CATEGORIES) {
    insert.run(category.slug, category.name, category.description, category.sort, category.staffOnly ? 1 : 0, now);
  }
}

export function getDb(): DatabaseSync {
  if (!handle) throw new Error('数据库尚未初始化，请先调用 initDb()');
  return handle;
}

export function all<T>(sql: string, ...params: SqlValue[]): T[] {
  return getDb().prepare(sql).all(...params) as unknown as T[];
}

export function get<T>(sql: string, ...params: SqlValue[]): T | undefined {
  const row = getDb().prepare(sql).get(...params);
  return row === undefined ? undefined : (row as unknown as T);
}

export function run(sql: string, ...params: SqlValue[]): { changes: number; lastInsertRowid: number } {
  const result = getDb().prepare(sql).run(...params);
  return {
    changes: Number(result.changes),
    lastInsertRowid: Number(result.lastInsertRowid),
  };
}

export function tx<T>(fn: () => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* 忽略回滚失败 */
    }
    throw error;
  }
}

export function setMeta(key: string, value: string): void {
  run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function getMeta(key: string): string | null {
  const row = get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row?.value ?? null;
}
