// Security hardening migration (part 4). Non-destructive: only ADDs columns.
// Idempotent — safe to run on every startup for both SQLite and Postgres.
// - admins.session_version      : bumped on password change/reset to invalidate
//                                 all existing admin sessions.
// - admins.password_changed_at  : audit stamp.
// - admins.totp_secret / _enabled: optional admin 2FA (off by default).
// - password_resets.code_hash   : HMAC hash of the emailed verification code
//                                 (the raw code is never stored).
// - password_resets.attempts    : wrong-code attempts, to stop brute force.
// The existing `token` column now stores the HMAC hash of the reset token
// instead of plaintext (existing rows simply fail to match and expire).
async function migratePart4(db) {
  if (!db) db = await require('./db').getDb();

  const addColumn = async (table, column, type) => {
    try {
      await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    } catch (e) {
      // Column already exists (SQLite/Postgres) — ignore.
    }
  };

  await addColumn('admins', 'session_version', 'INTEGER DEFAULT 0');
  await addColumn('admins', 'password_changed_at', 'TEXT');
  await addColumn('admins', 'totp_secret', 'TEXT');
  await addColumn('admins', 'totp_enabled', 'INTEGER DEFAULT 0');
  await addColumn('password_resets', 'code_hash', 'TEXT');
  await addColumn('password_resets', 'attempts', 'INTEGER DEFAULT 0');

  return db;
}
module.exports = { migratePart4 };
