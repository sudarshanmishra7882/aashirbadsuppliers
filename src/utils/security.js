const crypto = require('crypto');

// Strings that indicate a placeholder / example secret that must never be used
// in production.
const PLACEHOLDER_MARKERS = [
  'change-me', 'changeme', 'change me', 'changethis', 'change this',
  'devsecret', 'dev-secret', 'dev_secret', 'devsecret', 'placeholder',
  'your-secret', 'your_secret', 'yoursecret', 'secret-key', 'secretkey',
  'supersecret', 'super-secret', 'supersecretkey', 'example', 'sample',
  'test-secret', 'testsecret', 'mysecret', 'topsecret', 'default',
  'password', 'aashirbad', 'please-change',
];

function isStrongSecret(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (v.length < 32) return false;
  const low = v.toLowerCase();
  if (/^(.)\1+$/.test(v)) return false;          // a single repeated character
  if (new Set(v).size < 10) return false;        // too little character variety
  // Only treat a placeholder marker as disqualifying when it IS the secret
  // (or dominates it) — not when it merely appears inside a long random value.
  for (const p of PLACEHOLDER_MARKERS) {
    if (low === p || low.startsWith(p) || low.endsWith(p)) return false;
    if (p.length >= low.length * 0.5) return false;
  }
  return true;
}

// Returns the session secret to use. In production a missing/weak secret is a
// hard startup error. In development a strong random secret is generated so the
// app stays usable without ever weakening production.
function resolveSessionSecret(provided, isProduction) {
  if (isStrongSecret(provided)) return { secret: provided, generated: false };
  if (isProduction) {
    throw new Error(
      'SESSION_SECRET is missing or too weak. Set a cryptographically random value of at least 32 characters in .env before running in production.'
    );
  }
  return { secret: require('crypto').randomBytes(48).toString('hex'), generated: true };
}

module.exports = { isStrongSecret, resolveSessionSecret };
