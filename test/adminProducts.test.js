const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

// Configure before requiring the app; dotenv will not override these.
process.env.NODE_ENV = 'test';
process.env.DB_TYPE = 'sqlite';
process.env.DB_PATH = path.join(os.tmpdir(), `aashirbad-products-${process.pid}-${Date.now()}.db`);
process.env.SESSION_SECRET = require('crypto').randomBytes(48).toString('hex');
process.env.RESET_SECRET = require('crypto').randomBytes(48).toString('hex');
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert');
const { app } = require('../server');
const { getDb } = require('../src/db/db');
const { hashPassword } = require('../src/utils/password');

let server;
let base;
const PASSWORD = 'AdminPass@12345';
const createdUploads = [];

async function req(jar, method, urlPath, body) {
  const headers = {};
  if (jar.cookie) headers.cookie = jar.cookie;
  let payload;
  if (body) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(body).toString();
  }
  const res = await fetch(base + urlPath, { method, body: payload, headers, redirect: 'manual' });
  const sc = res.headers.get('set-cookie');
  if (sc) jar.cookie = sc.split(';')[0];
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}

async function csrfFrom(jar, urlPath) {
  const r = await req(jar, 'GET', urlPath);
  const meta = /<meta name="csrf-token" content="([^"]*)"/.exec(r.text);
  const input = /name="_csrf" value="([^"]*)"/.exec(r.text);
  return { csrf: meta ? meta[1] : (input ? input[1] : ''), text: r.text, status: r.status };
}

async function login(jar) {
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  return req(jar, 'POST', '/dashboard-admin/login', { username: 'boss', password: PASSWORD, _csrf: csrf });
}

function pngBlob() {
  const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  return new Blob([bytes], { type: 'image/png' });
}

async function postMultipart(jar, urlPath, fields, withFile) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (withFile) fd.append('image', pngBlob(), 'pixel.png');
  const headers = {};
  if (jar.cookie) headers.cookie = jar.cookie;
  const res = await fetch(base + urlPath, { method: 'POST', body: fd, headers, redirect: 'manual' });
  const sc = res.headers.get('set-cookie');
  if (sc) jar.cookie = sc.split(';')[0];
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}

test.before(async () => {
  await require('../src/db/migrate').migrate();
  const db = await getDb();
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)',
    ['boss', 'boss@example.com', await hashPassword(PASSWORD)]);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) server.close();
  for (const f of createdUploads) { try { fs.rmSync(f); } catch (_) {} }
});

test('admin can log in', async () => {
  const jar = { cookie: '' };
  const r = await login(jar);
  assert.strictEqual(r.status, 302);
  assert.match(r.location, /\/dashboard-admin$/);
  globalThis.jar = jar;
});

test('multipart product create passes the security check and persists the product', async () => {
  const jar = globalThis.jar;
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/products');

  const create = await postMultipart(jar, '/dashboard-admin/products', {
    _csrf: csrf, name: 'Test Widget', price: '199.5', stock: '7', description: 'desc', is_featured: 'on',
  }, true);
  assert.strictEqual(create.status, 302);
  assert.match(create.location, /\/dashboard-admin\/products$/);

  const db = await getDb();
  const row = await db.get('SELECT * FROM products WHERE name=?', ['Test Widget']);
  assert.ok(row, 'product row should exist');
  assert.strictEqual(Number(row.price), 199.5);
  assert.ok(row.image && row.image.startsWith('/uploads/'), 'image should be stored');
  createdUploads.push(path.join(__dirname, '..', row.image.replace(/^\//, '')));

  const list = await req(jar, 'GET', '/dashboard-admin/products');
  assert.match(list.text, /Test Widget/);
  assert.match(list.text, /<span class="badge bg-success">Active<\/span>/);
  assert.doesNotMatch(list.text, /&lt;span class=&quot;badge/);
});

test('multipart product create without a valid CSRF token is rejected', async () => {
  const jar = globalThis.jar;
  const noToken = await postMultipart(jar, '/dashboard-admin/products', { name: 'No Token', price: '10' }, false);
  assert.strictEqual(noToken.status, 403);

  const badToken = await postMultipart(jar, '/dashboard-admin/products', { _csrf: 'deadbeef', name: 'Bad Token', price: '10' }, false);
  assert.strictEqual(badToken.status, 403);

  const db = await getDb();
  assert.strictEqual(await db.get('SELECT id FROM products WHERE name=?', ['No Token']), undefined);
  assert.strictEqual(await db.get('SELECT id FROM products WHERE name=?', ['Bad Token']), undefined);
});

test('multipart POST to a non-upload route is always blocked (no CSRF bypass)', async () => {
  const jar = globalThis.jar;
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/categories');

  const withoutToken = await postMultipart(jar, '/dashboard-admin/categories', { name: 'Sneaky' }, false);
  assert.strictEqual(withoutToken.status, 403);

  // Even with a real token, a multipart body is not parsed on non-upload routes,
  // so the token is unreadable and the request is rejected.
  const withToken = await postMultipart(jar, '/dashboard-admin/categories', { _csrf: csrf, name: 'Sneaky2' }, false);
  assert.strictEqual(withToken.status, 403);

  const db = await getDb();
  assert.strictEqual(await db.get('SELECT id FROM categories WHERE name=?', ['Sneaky']), undefined);
  assert.strictEqual(await db.get('SELECT id FROM categories WHERE name=?', ['Sneaky2']), undefined);

  // The real (urlencoded) category form still works.
  const ok = await req(jar, 'POST', '/dashboard-admin/categories', { _csrf: csrf, name: 'Real Cat' });
  assert.strictEqual(ok.status, 302);
  assert.ok(await db.get('SELECT id FROM categories WHERE name=?', ['Real Cat']));
});

test('urlencoded POST to a sensitive route is still CSRF-protected', async () => {
  const jar = globalThis.jar;
  const blocked = await req(jar, 'POST', '/dashboard-admin/settings', { site_name: 'hacked' });
  assert.strictEqual(blocked.status, 403);
});
