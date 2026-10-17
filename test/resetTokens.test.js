const os = require('node:os');
const path = require('node:path');

// Environment must be set before any app module is required.
process.env.DB_TYPE = 'sqlite';
process.env.DB_PATH = path.join(os.tmpdir(), `aashirbad-reset-${process.pid}-${Date.now()}.db`);
process.env.SESSION_SECRET = require('crypto').randomBytes(48).toString('hex');
process.env.RESET_SECRET = require('crypto').randomBytes(48).toString('hex');

const test = require('node:test');
const assert = require('node:assert');
const { getDb } = require('../src/db/db');
const mod = require('../src/utils/resetTokens');

let adminId;

test.before(async () => {
  await require('../src/db/migrate').migrate();
  const db = await getDb();
  await db.run('INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)', ['resetuser', 'r@x.com', '$2a$12$abc']);
  adminId = (await db.get('SELECT id FROM admins WHERE username=?', ['resetuser'])).id;
});

test('the OTP is 6 digits and stored only as a hash with a 5-minute TTL', async () => {
  const db = await getDb();
  const { code, ttlMs } = await mod.createReset(db, adminId);
  assert.match(code, /^\d{6}$/);
  assert.strictEqual(ttlMs, 5 * 60 * 1000);
  const row = await db.get('SELECT * FROM password_resets WHERE admin_id=? ORDER BY id DESC LIMIT 1', [adminId]);
  assert.notStrictEqual(row.code_hash, code);
  assert.strictEqual(String(row.code_hash).length, 64);
  // The internal `token` column must never equal the visible code.
  assert.notStrictEqual(row.token, code);
});

test('verifyResetCode accepts the correct code and rejects a wrong one', async () => {
  const db = await getDb();
  const { code } = await mod.createReset(db, adminId);
  assert.strictEqual((await mod.verifyResetCode(db, '000000' === code ? '111111' : '000000')).ok, false);
  const good = await mod.verifyResetCode(db, code);
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.row.admin_id, adminId);
});

test('wrong codes burn the reset after the attempt cap', async () => {
  const db = await getDb();
  const { code } = await mod.createReset(db, adminId);
  for (let i = 0; i < mod.MAX_CODE_ATTEMPTS; i++) {
    await mod.verifyResetCode(db, '000001');
  }
  const good = await mod.verifyResetCode(db, code);
  assert.strictEqual(good.ok, false);
});

test('a new code invalidates the previous one', async () => {
  const db = await getDb();
  const a = await mod.createReset(db, adminId);
  const b = await mod.createReset(db, adminId);
  assert.strictEqual((await mod.verifyResetCode(db, a.code)).ok, false);
  assert.strictEqual((await mod.verifyResetCode(db, b.code)).ok, true);
});

test('an expired code is rejected', async () => {
  const db = await getDb();
  const { code } = await mod.createReset(db, adminId);
  await db.run('UPDATE password_resets SET expires_at=? WHERE used=0 AND admin_id=?', [
    new Date(Date.now() - 1000).toISOString(),
    adminId,
  ]);
  assert.strictEqual((await mod.verifyResetCode(db, code)).ok, false);
});

test('consumeReset makes a code single-use', async () => {
  const db = await getDb();
  const { code } = await mod.createReset(db, adminId);
  const first = await mod.verifyResetCode(db, code);
  assert.strictEqual(first.ok, true);
  await mod.consumeReset(db, first.row.id);
  assert.strictEqual((await mod.verifyResetCode(db, code)).ok, false);
});

test('invalidateAdminSessions bumps the version used to reject old sessions', async () => {
  const db = await getDb();
  const before = (await db.get('SELECT session_version FROM admins WHERE id=?', [adminId])).session_version;
  const v = await mod.invalidateAdminSessions(db, adminId);
  assert.strictEqual(v, Number(before || 0) + 1);
});
