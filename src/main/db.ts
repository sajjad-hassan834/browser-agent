import Database from 'better-sqlite3'

let dbInstance: Database.Database | null = null

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_label TEXT,
  folder_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  allowed_domains TEXT NOT NULL DEFAULT '[]',
  source_type TEXT NOT NULL DEFAULT 'app',
  chrome_user_data_dir TEXT,
  chrome_profile_dir TEXT,
  cloned_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  profile_id TEXT,
  goal TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT,
  cost_usd REAL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  attachments_json TEXT
);

CREATE TABLE IF NOT EXISTS task_steps (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  step_index INTEGER NOT NULL,
  tool TEXT NOT NULL,
  detail TEXT,
  screenshot_path TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS downloads (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  task_id TEXT,
  filename TEXT NOT NULL,
  path TEXT NOT NULL,
  source_url TEXT,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
`

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

/**
 * Opens the SQLite database and runs idempotent schema creation + additive migrations.
 */
export function initDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(SCHEMA_SQL)

  // Additive migrations for existing app.db from Steps 1-5
  ensureColumn(db, 'profiles', 'allowed_domains', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'profiles', 'source_type', "TEXT NOT NULL DEFAULT 'app'")
  ensureColumn(db, 'profiles', 'chrome_user_data_dir', 'TEXT')
  ensureColumn(db, 'profiles', 'chrome_profile_dir', 'TEXT')
  ensureColumn(db, 'profiles', 'cloned_at', 'TEXT')
  ensureColumn(db, 'tasks', 'prompt_tokens', 'INTEGER')
  ensureColumn(db, 'tasks', 'completion_tokens', 'INTEGER')
  ensureColumn(db, 'tasks', 'attachments_json', 'TEXT')

  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all() as Array<{ name: string }>

  const tableNames = rows.map((row) => row.name)
  console.log(`[db] Ready at ${dbPath} — tables: ${tableNames.join(', ')}`)

  dbInstance = db
  return db
}

/**
 * Closes the active SQLite database connection if open.
 */
export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close()
    dbInstance = null
  }
}
