const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');

let dbInstance = null;
let dbPromise = null;

// Per-request async context so a transaction knows its own statements.
const dbContext = new AsyncLocalStorage();
// Fallback context for calls made outside a request (migrate/seed/bootstrap).
const fallbackStore = { inTx: false };

function dbMiddleware(req, res, next) {
  dbContext.run({ inTx: false }, next);
}

function isPostgres() {
  const type = (process.env.DB_TYPE || '').toLowerCase();
  if (type === 'postgres' || type === 'postgresql' || type === 'pg') return true;
  if (type === 'sqlite') return false;
  return /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || '');
}

function closeDb() {
  if (dbInstance && typeof dbInstance.close === 'function') {
    const p = dbInstance.close();
    dbInstance = null;
    dbPromise = null;
    return p;
  }
  dbInstance = null;
  dbPromise = null;
  return Promise.resolve();
}

// ---------------------------------------------------------------------------
// SQLite (default / tests)
// ---------------------------------------------------------------------------
async function createSqlite() {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '../../data/app.db');
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const db = await open({ filename: dbPath, driver: sqlite3.Database });
  await db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  return db;
}

// ---------------------------------------------------------------------------
// PostgreSQL adapter
// Exposes the same tiny API used across the app: get / all / run / exec.
// - translates `?` placeholders to $1..$n
// - translates datetime('now') / datetime("now") -> UTC text timestamp
// - translates INSERT OR IGNORE -> ON CONFLICT DO NOTHING
// - translates LIKE -> ILIKE (sqlite LIKE is case-insensitive)
// - returns { lastID, changes } from INSERT/UPDATE/DELETE
// - serialises queries so multi-statement transactions stay on one connection
// ---------------------------------------------------------------------------
async function createPostgres() {
  const { Client, types } = require('pg');
  // int8 (COUNT/SUM of integers) and numeric arrive as strings by default.
  types.setTypeParser(20, (v) => parseInt(v, 10));
  types.setTypeParser(1700, (v) => parseFloat(v));

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required for postgres');

  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    keepAlive: true,
  });
  await client.connect();
  client.on('error', (e) => console.error('[db] postgres client error:', e.message));

  // Single shared client => serialize access with a FIFO mutex. A transaction
  // acquires the mutex at BEGIN and releases it at COMMIT/ROLLBACK, so no other
  // request's statements can interleave with the transaction's statements.
  const mutex = { locked: false, queue: [] };
  function lock() {
    if (!mutex.locked) { mutex.locked = true; return Promise.resolve(); }
    return new Promise((resolve) => mutex.queue.push(resolve));
  }
  function unlock() {
    const next = mutex.queue.shift();
    if (next) next(); else mutex.locked = false;
  }
  function ctx() {
    return dbContext.getStore() || fallbackStore;
  }
  // Run a query, taking the mutex unless we already own it inside a transaction.
  async function guarded(fn) {
    if (ctx().inTx) return fn();
    await lock();
    try { return await fn(); } finally { unlock(); }
  }

  function translatePlaceholders(sql) {
    let out = '';
    let n = 0;
    let inString = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (inString) {
        out += ch;
        if (ch === "'") {
          if (sql[i + 1] === "'") { out += sql[i + 1]; i++; }
          else inString = false;
        }
        continue;
      }
      if (ch === "'") { inString = true; out += ch; continue; }
      if (ch === '?') { n++; out += '$' + n; continue; }
      out += ch;
    }
    return out;
  }

  function translateSql(sql) {
    let s = sql;
    // datetime('now') / datetime("now")
    s = s.replace(/datetime\(\s*['"]now['"]\s*\)/gi,
      "to_char(now() at time zone 'Asia/Kathmandu','YYYY-MM-DD HH24:MI:SS')");
    // INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING
    if (/insert\s+or\s+ignore/i.test(s)) {
      s = s.replace(/insert\s+or\s+ignore\s+into/i, 'INSERT INTO');
      s = s.replace(/;\s*$/, '');
      s = s.trimEnd() + ' ON CONFLICT DO NOTHING';
    }
    // sqlite LIKE is case-insensitive for ASCII
    s = s.replace(/\bLIKE\b/gi, 'ILIKE');
    s = translatePlaceholders(s);
    return s;
  }

  function translateDdl(sql) {
    let s = sql;
    s = s.replace(/PRAGMA[^;]*;?/gi, '');
    s = s.replace(/integer\s+primary\s+key\s+auto_?increment/gi, 'BIGSERIAL PRIMARY KEY');
    s = s.replace(/datetime\(\s*['"]now['"]\s*\)/gi,
      "to_char(now() at time zone 'Asia/Kathmandu','YYYY-MM-DD HH24:MI:SS')");
    s = s.replace(/\bREAL\b/g, 'DOUBLE PRECISION');
    return s;
  }

  // Which tables have an `id` column (for RETURNING id)
  const idTables = new Map();
  async function tableHasId(table) {
    const key = String(table).replace(/"/g, '').toLowerCase();
    if (idTables.has(key)) return idTables.get(key);
    const r = await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND lower(table_name)=$1 AND column_name='id' LIMIT 1`,
      [key]
    );
    const has = r.rowCount > 0;
    idTables.set(key, has);
    return has;
  }

  function insertTable(sql) {
    const m = /^\s*insert\s+into\s+"?([a-zA-Z_][\w]*)"?/i.exec(sql);
    return m ? m[1] : null;
  }

  async function run(sql, params = []) {
    const isInsert = /^\s*insert\s+(or\s+ignore\s+)?into/i.test(sql.trim());
    let text = translateSql(sql);
    if (isInsert && !/returning/i.test(text)) {
      const table = insertTable(sql);
      if (table && await tableHasId(table)) text = text.trimEnd() + ' RETURNING id';
    }
    return guarded(async () => {
      const res = await client.query(text, params);
      return {
        lastID: res.rows && res.rows[0] ? res.rows[0].id : undefined,
        changes: res.rowCount || 0,
        rows: res.rows || [],
      };
    });
  }

  async function get(sql, params = []) {
    return guarded(async () => {
      const res = await client.query(translateSql(sql), params);
      return res.rows[0];
    });
  }

  async function all(sql, params = []) {
    return guarded(async () => {
      const res = await client.query(translateSql(sql), params);
      return res.rows;
    });
  }

  async function exec(sql) {
    const trimmed = (sql || '').trim();
    if (/^begin/i.test(trimmed)) {
      const store = ctx();
      if (store.inTx) throw new Error('nested transaction not supported');
      await lock();
      try {
        await client.query('BEGIN');
        store.inTx = true;
      } catch (e) {
        unlock();
        throw e;
      }
      return;
    }
    if (/^(commit|rollback)/i.test(trimmed)) {
      const store = ctx();
      if (!store.inTx) {
        await guarded(() => client.query(translateDdl(sql)));
        return;
      }
      try {
        await client.query(/^commit/i.test(trimmed) ? 'COMMIT' : 'ROLLBACK');
      } finally {
        store.inTx = false;
        unlock();
      }
      return;
    }
    return guarded(() => client.query(translateDdl(sql)));
  }

  async function close() {
    unlock();
    await client.end();
  }

  return { get, all, run, exec, close, dialect: 'postgres' };
}

async function getDb() {
  if (dbInstance) return dbInstance;
  // Never silently fall back to SQLite in production: a missing DATABASE_URL
  // would otherwise create an empty local database and mask config errors.
  if (process.env.NODE_ENV === 'production' && !isPostgres()) {
    throw new Error('Production requires PostgreSQL: set DATABASE_URL (and DB_TYPE=postgres). Refusing to fall back to SQLite.');
  }
  if (!dbPromise) {
    dbPromise = (isPostgres() ? createPostgres() : createSqlite())
      .then((db) => { dbInstance = db; return db; })
      .catch((e) => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

module.exports = { getDb, closeDb, isPostgres, dbMiddleware };
