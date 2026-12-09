import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

export const DATA_DIR = path.resolve("data");
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, "ayurchain.db"));
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'approved'
);
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  botanical_name TEXT,
  description TEXT,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  location TEXT,
  lat REAL,
  lng REAL,
  collected_on TEXT,
  sell_on TEXT,
  owner_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  image BLOB,
  image_hash TEXT,
  image_verdict TEXT,
  image_reason TEXT,
  image_metrics TEXT,
  lab_remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS certificates (
  batch_id TEXT PRIMARY KEY,
  cert_json TEXT NOT NULL,
  cert_hash TEXT NOT NULL,
  signature TEXT NOT NULL,
  issued_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  block_idx INTEGER NOT NULL,
  actor_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS blocks (
  idx INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  batch_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  data_hash TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  block_hash TEXT NOT NULL,
  signature TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

export function audit(userId, action, detail = "") {
  db.prepare("INSERT INTO audit_log(user_id,action,detail) VALUES(?,?,?)").run(userId, action, detail);
}