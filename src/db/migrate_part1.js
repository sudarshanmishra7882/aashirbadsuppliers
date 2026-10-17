require('dotenv').config();
const { getDb } = require('./db');
async function migratePart1(){
  const db=await getDb();
  await db.exec(`CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE, description TEXT, parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, sort_order INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))); CREATE INDEX IF NOT EXISTS idx_categories_slug ON categories(slug);`);
  await db.exec(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, sku TEXT UNIQUE, description TEXT, category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, price REAL NOT NULL DEFAULT 0, compare_price REAL, cost_price REAL, stock INTEGER DEFAULT NULL, low_stock_threshold INTEGER DEFAULT 5, is_active INTEGER DEFAULT 1, is_featured INTEGER DEFAULT 0, min_order_qty INTEGER DEFAULT 1, qty_increment INTEGER DEFAULT 1, image TEXT, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))); CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);`);
  await db.exec(`CREATE TABLE IF NOT EXISTS product_images (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, image_path TEXT NOT NULL, sort_order INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS tiered_prices (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, min_qty INTEGER NOT NULL, price REAL NOT NULL, UNIQUE(product_id, min_qty));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, email TEXT UNIQUE, password_hash TEXT NOT NULL, is_active INTEGER DEFAULT 1, failed_attempts INTEGER DEFAULT 0, locked_until TEXT, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, token TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS login_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, ip TEXT, success INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));`);
  return db;
}
module.exports={migratePart1};
