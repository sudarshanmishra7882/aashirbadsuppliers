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
const net = require('net');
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

// Minimal in-process SMTP sink. It accepts a single message and records the raw
// DATA so tests can recover the emailed 6-digit code without touching the app.
function startSmtpSink() {
  return new Promise((resolve) => {
    const messages = [];
    const server = net.createServer((socket) => {
      let buffer = '';
      let inData = false;
      let data = '';
      socket.write('220 test-smtp\r\n');
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx;
        while ((idx = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (inData) {
            if (line === '.') { inData = false; messages.push(data); data = ''; socket.write('250 OK\r\n'); }
            else { data += line + '\n'; }
            continue;
          }
          const cmd = line.toUpperCase();
          if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) socket.write('250 test-smtp\r\n');
          else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO') || cmd.startsWith('RSET')) socket.write('250 OK\r\n');
          else if (cmd.startsWith('DATA')) { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
          else if (cmd.startsWith('QUIT')) { socket.write('221 Bye\r\n'); socket.end(); }
          else socket.write('250 OK\r\n');
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, messages, port: server.address().port }));
  });
}

test.before(async () => {
  await require('../src/db/migrate').migrate();
  const db = await getDb();
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)',
    ['admin1', 'admin1@example.com', await hashPassword(P1)]);
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)',
    ['admin2', 'admin2@example.com', await hashPassword(P1)]);
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)',
    ['admin3', 'admin3@example.com', await hashPassword(P1)]);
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

test('dashboard change-password cannot set a password directly and never changes it without a verified code', async () => {
  delete process.env.SMTP_HOST;
  const db = await getDb();
  const before = (await db.get('SELECT password_hash FROM admins WHERE username=?', ['admin3'])).password_hash;

  const jar = newJar();
  const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
  const login = await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin3', password: P1, _csrf: csrf });
  assert.match(login.location, /\/dashboard-admin$/);

  // The page must not offer a current-password / new-password form at all.
  const page = await req(jar, 'GET', '/dashboard-admin/password');
  assert.strictEqual(page.status, 200);
  assert.doesNotMatch(page.text, /name="current"/);
  assert.doesNotMatch(page.text, /name="next"/);

  const token = /name="csrf-token" content="([^"]*)"/.exec(page.text)[1];
  // SMTP is unconfigured, so the trigger reports the problem and changes nothing.
  const r = await req(jar, 'POST', '/dashboard-admin/change-password', { _csrf: token });
  assert.strictEqual(r.status, 302);
  assert.match(r.location, /\/dashboard-admin\/password$/);

  const after = (await db.get('SELECT password_hash FROM admins WHERE username=?', ['admin3'])).password_hash;
  assert.strictEqual(after, before);
});

test('dashboard change-password uses the same emailed OTP flow and only changes after verification', async () => {
  const sink = await startSmtpSink();
  const saved = { host: process.env.SMTP_HOST, port: process.env.SMTP_PORT, from: process.env.SMTP_FROM };
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(sink.port);
  process.env.SMTP_FROM = 'no-reply@test.local';
  try {
    const db = await getDb();
    const before = (await db.get('SELECT password_hash FROM admins WHERE username=?', ['admin3'])).password_hash;

    const jar = newJar();
    const { csrf } = await csrfFrom(jar, '/dashboard-admin/login');
    const login = await req(jar, 'POST', '/dashboard-admin/login', { username: 'admin3', password: P1, _csrf: csrf });
    assert.match(login.location, /\/dashboard-admin$/);

    const page = await req(jar, 'GET', '/dashboard-admin/password');
    const token = /name="csrf-token" content="([^"]*)"/.exec(page.text)[1];

    // Selecting "Change Password" emails a single-use code and sends us to /reset.
    const trigger = await req(jar, 'POST', '/dashboard-admin/change-password', { _csrf: token });
    assert.strictEqual(trigger.status, 302);
    assert.match(trigger.location, /\/dashboard-admin\/reset$/);

    // Requesting the code must not have altered the stored password.
    const afterTrigger = (await db.get('SELECT password_hash FROM admins WHERE username=?', ['admin3'])).password_hash;
    assert.strictEqual(afterTrigger, before);

    const resetPage = await req(jar, 'GET', '/dashboard-admin/reset');
    assert.doesNotMatch(resetPage.text, /token=/);

    const mail = sink.messages.join('\n');
    assert.match(mail, /admin3@example\.com/);
    const code = /code is:\s*(\d{6})/.exec(mail);
    assert.ok(code && code[1], 'a 6-digit verification code should have been emailed');

    const rcsrf = /name="_csrf" value="([^"]*)"/.exec(resetPage.text)[1];
    const done = await req(jar, 'POST', '/dashboard-admin/reset', { code: code[1], password: P2, confirm: P2, _csrf: rcsrf });
    assert.strictEqual(done.status, 200);
    assert.match(done.text, /Password updated/i);

    // The dashboard session is invalidated after the change.
    const oldDash = await req(jar, 'GET', '/dashboard-admin');
    assert.strictEqual(oldDash.status, 302);
    assert.match(oldDash.location, /\/dashboard-admin\/login/);

    // Old password no longer works; the new one does.
    const jarOld = newJar();
    const { csrf: co } = await csrfFrom(jarOld, '/dashboard-admin/login');
    const oldTry = await req(jarOld, 'POST', '/dashboard-admin/login', { username: 'admin3', password: P1, _csrf: co });
    assert.match(oldTry.location, /\/dashboard-admin\/login/);

    const jarNew = newJar();
    const { csrf: cn } = await csrfFrom(jarNew, '/dashboard-admin/login');
    const newTry = await req(jarNew, 'POST', '/dashboard-admin/login', { username: 'admin3', password: P2, _csrf: cn });
    assert.match(newTry.location, /\/dashboard-admin$/);

    // The emailed code is single-use.
    const jar2 = newJar();
    const reset2 = await req(jar2, 'GET', '/dashboard-admin/reset');
    const rc2 = /name="_csrf" value="([^"]*)"/.exec(reset2.text)[1];
    const reuse = await req(jar2, 'POST', '/dashboard-admin/reset', { code: code[1], password: 'Sup3r-Reset-9!', confirm: 'Sup3r-Reset-9!', _csrf: rc2 });
    assert.ok(reuse.status >= 400);
  } finally {
    if (saved.host === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = saved.host;
    if (saved.port === undefined) delete process.env.SMTP_PORT; else process.env.SMTP_PORT = saved.port;
    if (saved.from === undefined) delete process.env.SMTP_FROM; else process.env.SMTP_FROM = saved.from;
    sink.server.close();
  }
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
