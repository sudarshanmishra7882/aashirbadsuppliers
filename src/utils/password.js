const bcrypt = require('bcryptjs');

// bcrypt is a proper, deliberately-slow password hash. The cost factor is
// configurable; 12 is a strong modern default. Passwords are NEVER encrypted
// or stored recoverable — only this one-way hash is persisted.
const BCRYPT_ROUNDS = Math.max(10, Math.min(15, parseInt(process.env.BCRYPT_ROUNDS || '12', 10) || 12));

// Default / very common passwords that must never remain in use.
const COMMON_PASSWORDS = [
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd',
  '12345678', '123456789', '1234567890', '123123123', '11111111', '00000000',
  'qwerty123', 'qwertyuiop', 'admin', 'admin123', 'administrator', 'adminadmin',
  'admin@123', 'admin@12345', 'admin@123456', 'letmein', 'welcome', 'welcome1',
  'changeme', 'change-me', 'iloveyou', 'monkey', 'dragon', 'abc12345',
  'test1234', 'aashirbad', 'aashirbadsuppliers', 'aashirbadsuppliers@123',
  'suppliers', 'supplier', 'password12345'
];

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS);
}

function isBcryptHash(hash) {
  return typeof hash === 'string' && /^\$2[aby]?\$\d{2}\$/.test(hash);
}

async function verifyPassword(plain, hash) {
  if (!isBcryptHash(hash)) return false;
  try {
    return await bcrypt.compare(String(plain), hash);
  } catch (_) {
    return false;
  }
}

// Returns an array of human-readable requirement violations (empty = strong).
function passwordIssues(plain, { username, email, minLength = 8 } = {}) {
  const s = String(plain == null ? '' : plain);
  const issues = [];
  if (s.length < minLength) issues.push(`be at least ${minLength} characters long`);
  if (s.length > 200) issues.push('be at most 200 characters long');
  const low = s.toLowerCase();
  if (COMMON_PASSWORDS.includes(low)) issues.push('not be a commonly used or default password');
  if (username && low === String(username).toLowerCase()) issues.push('not be the same as your username');
  if (email && low === String(email).toLowerCase()) issues.push('not be the same as your email address');
  if (s.length > 0 && /^(.)\1*$/.test(s)) issues.push('not consist of a single repeated character');
  return issues;
}

function isStrongPassword(plain, opts) {
  return passwordIssues(plain, opts).length === 0;
}

module.exports = {
  hashPassword,
  verifyPassword,
  isBcryptHash,
  passwordIssues,
  isStrongPassword,
  BCRYPT_ROUNDS,
  COMMON_PASSWORDS,
};
