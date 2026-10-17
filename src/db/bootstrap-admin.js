require('dotenv').config();
const { getDb } = require('./db');
const { hashPassword, isBcryptHash, passwordIssues, verifyPassword } = require('../utils/password');

// Known placeholder/example passwords that must never be set as the real admin
// password. They are rejected rather than silently accepted.
const WEAK_DEFAULTS = [
  'admin', 'admin123', 'admin@123', 'admin@12345', 'password', 'password1',
  'changeme', 'change-me', '12345678', '123456789', '1234567890', 'qwerty123',
  'letmein', 'welcome1', 'default', 'secret', 'passw0rd', 'p@ssw0rd',
  'aashirbad', 'aashirbadsuppliers',
];

function isWeakDefault(pw) {
  if (!pw) return true;
  const low = String(pw).trim().toLowerCase();
  if (WEAK_DEFAULTS.includes(low)) return true;
  // default pattern like Admin@12345 / aashirbad@9856064200 with no real entropy
  if (/^(admin|aashirbad|password|welcome)@?\d{0,10}$/i.test(low)) return true;
  return false;
}

async function bootstrap() {
  const db = await getDb();
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || '';
  const email = process.env.ADMIN_EMAIL || 'admin@aashirbadsuppliers.local';

  const existing = await db.get(`SELECT id,username,password_hash FROM admins ORDER BY id LIMIT 1`);
  if (existing) {
    // Never overwrite an existing admin's password. If a legacy plaintext hash
    // is found and it matches the configured ADMIN_PASSWORD, upgrade it to a
    // proper bcrypt hash (once).
    if (existing.password_hash && !isBcryptHash(existing.password_hash)) {
      if (password && existing.password_hash === password) {
        const hash = await hashPassword(password);
        await db.run('UPDATE admins SET password_hash=? WHERE id=?', [hash, existing.id]);
        console.log(`Upgraded legacy plaintext password hash for '${existing.username}' to bcrypt.`);
      } else {
        console.warn(
          `WARNING: admin '${existing.username}' appears to have a non-bcrypt (legacy) password hash. ` +
          `Set ADMIN_PASSWORD to that same password and re-run, or reset it from the admin UI.`
        );
      }
    }
    return;
  }

  if (!password) {
    console.error('ADMIN_PASSWORD is not set. Refusing to create an admin with a default/empty password.');
    process.exit(1);
  }
  if (isWeakDefault(password)) {
    console.error('ADMIN_PASSWORD is a known weak/default value. Choose a strong, unique password (min 12 characters).');
    process.exit(1);
  }
  if (password.length < 12) {
    console.error('ADMIN_PASSWORD must be at least 12 characters for a fresh install.');
    process.exit(1);
  }
  const issues = passwordIssues(password, { username, email, minLength: 12 });
  if (issues.length) {
    console.error('ADMIN_PASSWORD is too weak: ' + issues.join(', ') + '.');
    process.exit(1);
  }
  const hash = await hashPassword(password);
  await db.run(`INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)`, [username, email, hash]);
  console.log(`Bootstrap admin created: ${username} / ${email}`);
}

if (require.main === module) {
  bootstrap().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { bootstrap, isWeakDefault };
