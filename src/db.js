'use strict';
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });

const db = new Database(path.join(dir, 'papertrader.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, created INTEGER);

CREATE TABLE IF NOT EXISTS portfolios (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  starting_cash REAL NOT NULL,
  cash REAL NOT NULL,
  settings TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS positions (
  portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  qty REAL NOT NULL,
  avg_cost REAL NOT NULL,
  opened_at INTEGER NOT NULL,
  PRIMARY KEY (portfolio_id, symbol)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  side TEXT NOT NULL,
  qty REAL NOT NULL,
  type TEXT NOT NULL,
  limit_price REAL,
  stop_price REAL,
  trail_amount REAL,
  trail_percent REAL,
  watermark REAL,
  triggered INTEGER DEFAULT 0,
  tif TEXT NOT NULL,
  extended INTEGER DEFAULT 0,
  status TEXT NOT NULL,
  filled_qty REAL DEFAULT 0,
  avg_fill_price REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  filled_at INTEGER,
  expires_at INTEGER,
  parent_id INTEGER,
  oco_group TEXT,
  take_profit REAL,
  stop_loss REAL,
  reason TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS orders_pf ON orders(portfolio_id);

CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY,
  portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  order_id INTEGER,
  symbol TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  side TEXT NOT NULL,
  qty REAL NOT NULL,
  price REAL NOT NULL,
  commission REAL DEFAULT 0,
  realized_pl REAL,
  ts INTEGER NOT NULL,
  kind TEXT DEFAULT 'fill',
  note TEXT,
  tags TEXT
);
CREATE INDEX IF NOT EXISTS trades_pf ON trades(portfolio_id, ts);

CREATE TABLE IF NOT EXISTS snapshots (
  portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  equity REAL NOT NULL,
  cash REAL NOT NULL,
  benchmark REAL,
  PRIMARY KEY (portfolio_id, ts)
);

CREATE TABLE IF NOT EXISTS bars (
  symbol TEXT NOT NULL,
  t INTEGER NOT NULL,
  o REAL, h REAL, l REAL, c REAL,
  PRIMARY KEY (symbol, t)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS watchlist (symbol TEXT PRIMARY KEY, pos INTEGER);
`);

// ---- migrations (additive, safe to re-run) ----
function addColumn(table, col, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
}
addColumn('bars', 'v', 'REAL DEFAULT 0');
addColumn('positions', 'plan', 'TEXT');
addColumn('orders', 'legs', 'TEXT');
addColumn('orders', 'plan', 'TEXT');
addColumn('orders', 'strategy', 'TEXT');
addColumn('trades', 'r_multiple', 'REAL');
addColumn('trades', 'setup', 'TEXT');
addColumn('trades', 'strategy', 'TEXT');
addColumn('trades', 'combo_order_id', 'INTEGER');
addColumn('portfolios', 'challenge', 'TEXT');

db.exec(`
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  kind TEXT NOT NULL,          -- above | below | pct_up | pct_down
  value REAL NOT NULL,
  ref_price REAL,
  note TEXT,
  repeat INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL,
  triggered_at INTEGER,
  last_price REAL
);
CREATE TABLE IF NOT EXISTS drawings (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  kind TEXT NOT NULL,          -- hline | trend
  data TEXT NOT NULL,
  color TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS replay_sessions (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  blind INTEGER DEFAULT 0,
  starting_cash REAL,
  ending_equity REAL,
  pnl REAL,
  trades INTEGER,
  wins INTEGER,
  max_dd REAL,
  log TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS backtests (
  id INTEGER PRIMARY KEY,
  name TEXT,
  config TEXT NOT NULL,
  summary TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lesson_progress (
  id TEXT PRIMARY KEY,
  done_at INTEGER
);
`);

db.getMeta = (k) => {
  const r = db.prepare('SELECT value FROM meta WHERE key=?').get(k);
  return r ? r.value : null;
};
db.setMeta = (k, v) =>
  db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

module.exports = db;
