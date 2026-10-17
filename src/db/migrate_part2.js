const { getDb } = require('./db');
async function migratePart2(db){
  if(!db) db = await getDb();
  await db.exec(`CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, order_ref TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', payment_method TEXT NOT NULL DEFAULT 'cod', payment_status TEXT NOT NULL DEFAULT 'pending', subtotal REAL NOT NULL DEFAULT 0, delivery_fee REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, amount_paid REAL NOT NULL DEFAULT 0, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, customer_phone2 TEXT, customer_email TEXT, customer_address TEXT NOT NULL, customer_city TEXT NOT NULL, customer_landmark TEXT, notes TEXT, transaction_ref TEXT, idempotency_key TEXT UNIQUE, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_ref ON orders(order_ref);`);
  await db.exec(`CREATE TABLE IF NOT EXISTS inventory_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, change_qty INTEGER NOT NULL, reason TEXT NOT NULL, order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL, created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER REFERENCES products(id) ON DELETE SET NULL, product_name TEXT NOT NULL, sku TEXT, qty INTEGER NOT NULL, unit_price REAL NOT NULL, line_total REAL NOT NULL);`);
  await db.exec(`CREATE TABLE IF NOT EXISTS order_status_history (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, from_status TEXT, to_status TEXT NOT NULL, changed_by INTEGER, reason TEXT, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, amount REAL NOT NULL, method TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', transaction_ref TEXT, verified_by INTEGER, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS refund_records (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, amount REAL NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', created_by INTEGER, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS store_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS promotions (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, discount_type TEXT NOT NULL DEFAULT 'percent', discount_value REAL NOT NULL, min_order_value REAL DEFAULT 0, max_uses INTEGER, used_count INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1, starts_at TEXT, ends_at TEXT, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS content_pages (slug TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER, action TEXT NOT NULL, entity TEXT, entity_id TEXT, details TEXT, ip TEXT, created_at TEXT DEFAULT (datetime('now')));`);
  await db.exec(`CREATE TABLE IF NOT EXISTS delivery_areas (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, fee REAL NOT NULL DEFAULT 0, is_active INTEGER DEFAULT 1);`);
  // Additive columns for products (safe to run repeatedly on sqlite & postgres).
  async function addColumn(table,column,def){
    try{ await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`); }catch(_){ /* already exists */ }
  }
  await addColumn('products','is_archived','INTEGER DEFAULT 0');
  await addColumn('products','is_hidden','INTEGER DEFAULT 0');
  // Blank stock means "unlimited" (stored as NULL), so the column must allow NULL.
  try{ await db.exec('ALTER TABLE products ALTER COLUMN stock DROP NOT NULL'); }catch(_){ /* sqlite or already nullable */ }
  const defaults=[
    ['store_name','Aashirbad Suppliers'],
    ['store_tagline','Authorized Distributor of Mumbuds and Asal Baby Diaper'],
    ['store_phone','+977 9856064200'],
    ['store_email','aashirbadsuppliers@gmail.com'],
    ['store_address','Kathmandu, Nepal'],
    ['contact_phone','+977 9856064200'],
    ['contact_email','aashirbadsuppliers@gmail.com'],
    ['facebook_url','https://www.facebook.com/aasirbadsuppliers/'],
    ['whatsapp_number','9779856064200'],
    ['currency','NPR'],
    ['currency_symbol','\u20A8'],
    ['default_delivery_fee','100'],
    ['free_delivery_above','0'],
    ['cod_enabled','1'],
    ['cod_full_enabled','1'],
    ['cod_advance_required','0'],
    ['cod_advance_percent','20'],
    ['cod_min_order','0'],
    ['inventory_decrement','on_order'],
    ['cancellation_window_hours','24'],
    ['low_stock_threshold','5'],
    ['payment_instructions','Cash on Delivery (COD) is available. For advance payment please use our official payment channels and share the transaction reference.'],
    ['order_note','We accept bulk orders only. Delivery all over Nepal.'],
    ['cancellation_policy','Customers may cancel while status is pending or confirmed.']
  ];
  for(const [k,v] of defaults){ await db.run('INSERT OR IGNORE INTO store_settings(key,value) VALUES(?,?)',[k,v]); }
  const pages=[
    ['privacy','Privacy Policy','<p>Aashirbad Suppliers respects your privacy. This policy explains what information we collect and how we use it when you use our website.</p><h5>Information we collect</h5><p>When you place an order, we collect the details you provide such as your name, phone number, email address and delivery address. This information is used only to process, deliver and support your order.</p><h5>How we use your information</h5><ul><li>To confirm and deliver your order.</li><li>To contact you about your order or answer your questions.</li><li>To keep a record of your purchases for support and warranty purposes.</li></ul><h5>Sharing</h5><p>We do not sell your personal information. We may share delivery details with our delivery partners only as needed to complete your order.</p><h5>Contact us</h5><p>If you have any questions about this policy, contact us at aashirbadsuppliers@gmail.com or call +977 9856064200.</p>'],
    ['terms','Terms and Conditions','<p>Welcome to Aashirbad Suppliers. By browsing this website or placing an order, you agree to the terms below.</p><ul><li>We operate as a wholesale supplier. Minimum order quantities and step increments shown on each product apply.</li><li>All prices and stock are subject to change without prior notice.</li><li>Both cash on delivery and advance payment may be required according to company policy.</li><li>Product images are for reference; actual packaging may differ slightly.</li><li>Orders are confirmed once reviewed by our team. We may contact you to verify details.</li></ul><p>If you have any questions about these terms, please contact us at aashirbadsuppliers@gmail.com or call +977 9856064200.</p>'],
    ['shipping','Shipping & Delivery','<p>We deliver all over Nepal. Delivery charges depend on your location and are shown at checkout based on the delivery area you select.</p><h5>Delivery areas</h5><ul><li><strong>Inside Valley</strong> and <strong>Outside Valley</strong> delivery options are available.</li><li>Delivery time depends on your location within Nepal.</li></ul><h5>Bulk orders</h5><p>For large or bulk orders, please contact us at aashirbadsuppliers@gmail.com or call +977 9856064200 so we can arrange delivery for you.</p>'],
    ['cancellation','Cancellation & Return','<p>You can cancel an order by email or WhatsApp us before the product is shipped. Once an order has been shipped, it can be handled through the shipping company with shipping charges applying.</p><p>To request a cancellation, contact us with your order reference at aashirbadsuppliers@gmail.com or call +977 9856064200.</p>'],
    ['returns','Return & Refund Policy','<h5>Return &amp; Refund Policy</h5><p>We accept returns only for damaged or incorrect items reported within 3 days of delivery. Please keep the original packaging and contact us with photos of the issue.</p><p>Approved refunds are processed within 5-7 business days using the original payment method or store credit.</p>'],
    ['services','Our Services','<p>Delivery all over Nepal.</p><p>Quality products at quality prices.</p><p>Authorized distributor of Mumbuds and Asal baby diapers.</p><p>Wholesale supply for retailers and families.</p>'],
    ['contact','Contact Us','<p>Phone: +977 9856064200</p><p>Email: aashirbadsuppliers@gmail.com</p><p>Facebook: facebook.com/aasirbadsuppliers</p><p>You can contact us any time for product enquiries, bulk orders and support.</p>'],
    ['home-banner','Homepage Banner','<p>We are a trusted wholesale and authorized distributor of Mumbuds and Asal Baby Diapers, dedicated to providing high quality baby care essentials at the best value. Along with premium diapers, we supply a wide range of baby products, medical supplies, and playful baby toys designed to bring comfort, safety, and joy to families.</p><p>Browse our products online, add the items you need to your cart, and place your bulk order in a few simple steps. If you have any questions, our team is always ready to help.</p><p>With reliable service and genuine products, we aim to be the go-to partner for retailers and caregivers who put children\u2019s health and happiness first.</p>']
  ];
  for(const [slug,title,body] of pages){ await db.run('INSERT OR IGNORE INTO content_pages(slug,title,body) VALUES(?,?,?)',[slug,title,body]); }
  await db.run(`INSERT OR IGNORE INTO delivery_areas(name,fee,is_active) VALUES('Inside Valley',100,1)`);
  await db.run(`INSERT OR IGNORE INTO delivery_areas(name,fee,is_active) VALUES('Outside Valley',150,1)`);
  return db;
}
module.exports={migratePart2};
