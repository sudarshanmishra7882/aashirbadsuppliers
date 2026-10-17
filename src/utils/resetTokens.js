const crypto = require('crypto');

// Password-reset verification codes (OTP) are ONLY stored as keyed HMAC-SHA256
// hashes. Even if the database leaks, the raw 6-digit code cannot be recovered
// or brute-forced offline (the key lives in the environment). The reset row's
// `token` column holds an internal random value (also hashed) purely to satisfy
// the table's uniqueness constraint — it is never exposed anywhere.
const RESET_TTL_MS = 5 * 60 * 1000;      // code is valid for exactly 5 minutes
const MAX_CODE_ATTEMPTS = 5;             // wrong codes allowed before the reset is burned
const CODE_LENGTH = 6;

function resetKey() {
  const base = process.env.RESET_SECRET || process.env.SESSION_SECRET || '';
  if (!base || base.length < 16) {
    throw new Error('RESET_SECRET (or SESSION_SECRET) must be set to a strong value to hash reset codes.');
  }
  return crypto.createHash('sha256').update('aashirbad-reset-key::' + base).digest();
}

function hashResetValue(value) {
  return crypto.createHmac('sha256', resetKey()).update(String(value)).digest('hex');
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length || ba.length === 0) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch (_) { return false; }
}

function generateCode() {
  return String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
}

// Creates a fresh single-use OTP. Any previous unused reset for this admin is
// invalidated first, so only the most recently issued code can work. Returns the
// raw code (to be emailed) — it is never stored, logged, or returned to a client.
async function createReset(db, adminId) {
  const code = generateCode();
  const expiresAt = new Date(Date.now() + RESET_TTL_MS).toISOString();
  const internalId = crypto.randomBytes(32).toString('hex');

  await db.run('UPDATE password_resets SET used=1 WHERE admin_id=? AND used=0', [adminId]);
  await db.run(
    'INSERT INTO password_resets(admin_id,token,code_hash,expires_at,used,attempts) VALUES(?,?,?,?,0,0)',
    [adminId, hashResetValue(internalId), hashResetValue(code), expiresAt]
  );
  return { code, expiresAt, ttlMs: RESET_TTL_MS };
}

// Verifies a raw 6-digit code against all currently active resets. On success
// returns {ok:true, row}. On failure it increments the attempt counter for every
// active reset and burns any that reach the cap. Returns {ok:false, reason}.
async function verifyResetCode(db, rawCode) {
  const clean = String(rawCode == null ? '' : rawCode).replace(/\D/g, '');
  if (clean.length !== CODE_LENGTH) return { ok: false, reason: 'invalid_or_expired' };

  const target = hashResetValue(clean);
  const rows = await db.all('SELECT * FROM password_resets WHERE used=0 ORDER BY created_at DESC');
  const now = Date.now();
  const active = rows.filter((r) => new Date(r.expires_at).getTime() >= now);

  // Compare against every active row (no early exit) to keep timing uniform.
  let match = null;
  for (const r of active) {
    if (timingSafeEqualStr(target, r.code_hash || '')) match = r;
  }
  if (match) return { ok: true, row: match };

  for (const r of active) {
    const attempts = Number(r.attempts || 0) + 1;
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await db.run('UPDATE password_resets SET attempts=?, used=1 WHERE id=?', [attempts, r.id]);
    } else {
      await db.run('UPDATE password_resets SET attempts=? WHERE id=?', [attempts, r.id]);
    }
  }
  return { ok: false, reason: 'invalid_or_expired' };
}

async function consumeReset(db, rowId) {
  await db.run('UPDATE password_resets SET used=1 WHERE id=?', [rowId]);
}

// Bumps the admin's session_version so every previously-issued admin session is
// rejected on its next request. Returns the new version.
async function invalidateAdminSessions(db, adminId) {
  await db.run('UPDATE admins SET session_version=COALESCE(session_version,0)+1 WHERE id=?', [adminId]);
  const row = await db.get('SELECT session_version FROM admins WHERE id=?', [adminId]);
  return Number((row && row.session_version) || 0);
}

module.exports = {
  RESET_TTL_MS,
  MAX_CODE_ATTEMPTS,
  CODE_LENGTH,
  hashResetValue,
  timingSafeEqualStr,
  generateCode,
  createReset,
  verifyResetCode,
  consumeReset,
  invalidateAdminSessions,
};
