const os = require('node:os');
const path = require('node:path');

// Configure before requiring the app; dotenv will not override these.
process.env.NODE_ENV = 'test';
process.env.DB_TYPE = 'sqlite';
process.env.DB_PATH = path.join(os.tmpdir(), `aashirbad-auth-${process.pid}-${Date.now()}.db`);
process.env.SESSION_SECRET = require('crypto').randomBytes(48).toString('hex');
process.env.RESET_SECRET = require('crypto').randomBytes(48).toString('hex');
delete process.env.SMTP_HOST;

const test = require('node:test');
const assert = require('node:assert');
const { app } = require('../server');
delete process.env.SMTP_HOST;
const { getDb } = require('../src/db/db');
const { hashPassword } = require('../src/utils/password');
const { createReset } = require('../src/utils/resetTokens');
const { totp } = require('../src/utils/totp');

const P1 = 'Str0ng-Pass-1!';
const P2 = 'Even-Str0nger-2!';
let base;
let server;

function newJar() { return { cookie: '' }; }

async function req(jar, method, urlPath, body) {
  const headers = {};
  if (jar.cookie) headers.cookie = jar.cookie;
  let payload;
  if (body) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(body).toString();
  }
  const res = await fetch(base + urlPath, { method, headers, body: payload, redirect: 'manual' });
  const sc = res.headers.get('set-cookie');
  if (sc) jar.cookie = sc.split(';')[0];
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}

async function csrfFrom(jar, urlPath) {
  const r = await req(jar, 'GET', urlPath);
  const m = /name="_csrf" value="([^"]*)"/.exec(r.text);
  return { csrf: m ? m[1] : '', body: r.text, status: r.status };
}

test.before(async () => {
  await require('../src/db/migrate').migrate();
  const db = await getDb();
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)',
    ['admin1', 'admin1@example.com', await hashPassword(P1)]);
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)',
    ['admin2', 'admin2@example.com', await hashPassword(P1)]);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => { if (server) server.close(); });

test('login page renders and no longer exposes lockout/default hints', async () => {
  const jar = newJar();
  const { body, csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  assert.ok(csrf.length > 0);
  assert.doesNotMatch(body, /Lockout/i);
  assert.doesNotMatch(body, /Default bootstrap/i);
});

test('wrong credentials and unknown users get the same generic error', async () => {
  const jar = newJar();
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  const wrong = await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin1', password: 'nope', _csrf: csrf });
  assert.strictEqual(wrong.status, 302);
  assert.match(wrong.location, /\/dashboard-admin\/login/);
  const shown = await req(jar, 'GET', '/dashboard-admin/login');
  assert.match(shown.text, /Invalid username or password\./);

  const jar2 = newJar();
  const { csrf: csrf2 } = await csrfFrom(jar2, '/dashboard-admin/login');
  const unknown = await req(jar2, 'POST', '/dashboard-admin/login', { username: 'ghost', password: 'whatever', _csrf: csrf2 });
  assert.strictEqual(unknown.status, 302);
  const shown2 = await req(jar2, 'GET', '/dashboard-admin/login');
  assert.match(shown2.text, /Invalid username or password\./);
});

test('valid credentials create a session that can reach the dashboard', async () => {
  const jar = newJar();
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  const ok = await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin1', password: P1, _csrf: csrf });
  assert.strictEqual(ok.status, 302);
  assert.match(ok.location, /\/dashboard-admin$/);
  const dash = await req(jar, 'GET', '/dashboard-admin');
  assert.strictEqual(dash.status, 200);
  assert.match(dash.text, /Dashboard/);
  globalThis.adminJar = jar;
});

test('login verifies against the stored hash and never rewrites it', async () => {
  const db = await getDb();
  const before = (await db.get('SELECT password_hash FROM admins WHERE username=?', ['admin2'])).password_hash;
  assert.match(before, /^\$2[aby]?\$\d{2}\$/);
  const jar = newJar();
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  const ok = await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin2', password: P1, _csrf: csrf });
  assert.match(ok.location, /\/dashboard-admin$/);
  const after = (await db.get('SELECT password_hash FROM admins WHERE username=?', ['admin2'])).password_hash;
  assert.strictEqual(after, before);
});

test('forgot goes straight to sending, with no email field and no token leak', async () => {
  const jar = newJar();
  const r = await req(jar, 'GET', '/dashboard-admin/forgot');
  // SMTP is not configured in tests, so the handler reports the config problem.
  assert.strictEqual(r.status, 503);
  assert.match(r.text, /SMTP_HOST/);
  assert.doesNotMatch(r.text, /name="email"/);
  assert.doesNotMatch(r.text, /token=/);
});

test('OTP reset changes the password and invalidates old sessions', async () => {
  const db = await getDb();
  const admin = await db.get('SELECT id FROM admins WHERE username=?', ['admin1']);
  const { code } = await createReset(db, admin.id);

  const jar = newJar();
  const { csrf, body } = await csrfFrom(jar, '/dashboard-admin/reset');
  // The reset page must not carry a reset token.
  assert.doesNotMatch(body, /name="token"/);
  assert.doesNotMatch(body, /token=/);

  const post = await req(jar, 'POST', '/dashboard-admin/reset', { code, password: P2, confirm: P2, _csrf: csrf });
  assert.strictEqual(post.status, 200);
  assert.match(post.text, /Password updated/i);

  // The previously authenticated session must now be rejected.
  const oldDash = await req(globalThis.adminJar, 'GET', '/dashboard-admin');
  assert.strictEqual(oldDash.status, 302);
  assert.match(oldDash.location, /\/dashboard-admin\/login/);

  // Old password fails, new password works.
  const jarOld = newJar();
  const { csrf: c1 } = await csrfFrom(jarOld, '/dashboard-admin/login');
  const oldTry = await req(jarOld, 'POST', '/dashboard-admin/login', { username: 'admin1', password: P1, _csrf: c1 });
  assert.match(oldTry.location, /\/dashboard-admin\/login/);

  const jarNew = newJar();
  const { csrf: c2 } = await csrfFrom(jarNew, '/dashboard-admin/login');
  const newTry = await req(jarNew, 'POST', '/dashboard-admin/login', { username: 'admin1', password: P2, _csrf: c2 });
  assert.match(newTry.location, /\/dashboard-admin$/);

  // The OTP is single-use.
  const jar2 = newJar();
  const { csrf: c3 } = await csrfFrom(jar2, '/dashboard-admin/reset');
  const reuse = await req(jar2, 'POST', '/dashboard-admin/reset', { code, password: 'Third-Strong-3!', confirm: 'Third-Strong-3!', _csrf: c3 });
  assert.ok(reuse.status >= 400);
});

test('change-password rejects a wrong current password and keeps the session valid on success', async () => {
  const jar = newJar();
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin1', password: P2, _csrf: csrf });
  // Grab the in-page CSRF token for API calls.
  const dash = await req(jar, 'GET', '/dashboard-admin');
  const meta = /name="csrf-token" content="([^"]*)"/.exec(dash.text);
  const token = meta ? meta[1] : '';
  assert.ok(token.length > 0);

  const bad = await fetch(base + '/dashboard-admin/change-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: jar.cookie, 'x-csrf-token': token },
    body: JSON.stringify({ current: 'wrong', next: 'Another-Strong-4!' }),
    redirect: 'manual',
  });
  assert.strictEqual(bad.status, 400);

  const good = await fetch(base + '/dashboard-admin/change-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: jar.cookie, 'x-csrf-token': token },
    body: JSON.stringify({ current: P2, next: 'Another-Strong-4!' }),
    redirect: 'manual',
  });
  assert.strictEqual(good.status, 200);

  // This session should still work (its version was refreshed).
  const dash2 = await req(jar, 'GET', '/dashboard-admin');
  assert.strictEqual(dash2.status, 200);
});

test('optional 2FA can be enabled and is then enforced at login', async () => {
  const jar = newJar();
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin2', password: P1, _csrf: csrf });

  const security = await req(jar, 'GET', '/dashboard-admin/security');
  assert.strictEqual(security.status, 200);
  assert.match(security.text, /Set up 2FA/);
  let token = /name="csrf-token" content="([^"]*)"/.exec(security.text)[1];

  const started = await req(jar, 'POST', '/dashboard-admin/security/2fa/start', { _csrf: token });
  assert.strictEqual(started.status, 302);

  const setup = await req(jar, 'GET', '/dashboard-admin/security');
  const secret = /word-break:break-all">([A-Z2-7]+)<\/div>/.exec(setup.text)[1];
  assert.ok(secret && secret.length >= 16);
  token = /name="csrf-token" content="([^"]*)"/.exec(setup.text)[1];

  const enabled = await req(jar, 'POST', '/dashboard-admin/security/2fa/enable', { _csrf: token, code: totp(secret) });
  assert.strictEqual(enabled.status, 302);
  const after = await req(jar, 'GET', '/dashboard-admin/security');
  assert.match(after.text, /Enabled/);

  // Sign out, then a normal login must stop at the 2FA step.
  token = /name="csrf-token" content="([^"]*)"/.exec(after.text)[1];
  await req(jar, 'POST', '/dashboard-admin/logout', { _csrf: token });

  const jar2 = newJar();
  const { csrf: c2 } = await csrfFrom(jar2, '/dashboard-admin/login');
  const login = await req(jar2, 'POST', '/dashboard-admin/login', { username: 'admin2', password: P1, _csrf: c2 });
  assert.match(login.location, /\/dashboard-admin\/2fa$/);

  const twofa = await req(jar2, 'GET', '/dashboard-admin/2fa');
  const t2 = /name="_csrf" value="([^"]*)"/.exec(twofa.text)[1];
  const verified = await req(jar2, 'POST', '/dashboard-admin/2fa', { _csrf: t2, code: totp(secret) });
  assert.match(verified.location, /\/dashboard-admin$/);
  const dash = await req(jar2, 'GET', '/dashboard-admin');
  assert.strictEqual(dash.status, 200);
});
