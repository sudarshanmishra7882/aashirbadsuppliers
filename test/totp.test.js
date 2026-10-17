const test = require('node:test');
const assert = require('node:assert');
const { generateSecret, totp, verifyTotp, keyuri } = require('../src/utils/totp');

// RFC 6238 test seed: ASCII "12345678901234567890" (base32 below).
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

// The RFC publishes 8-digit SHA-1 vectors; a 6-digit TOTP is the low 6 digits,
// i.e. value % 1_000_000.
const VECTORS = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

test('totp matches RFC 6238 SHA-1 vectors', () => {
  for (const [t, expected] of VECTORS) {
    assert.strictEqual(totp(SECRET, { time: t * 1000 }), expected, `t=${t}`);
  }
});

test('verifyTotp accepts the current step and neighbours within the window', () => {
  const t = 1_700_000_000_000;
  const code = totp(SECRET, { time: t });
  assert.strictEqual(verifyTotp(SECRET, code, { time: t }), true);
  assert.strictEqual(verifyTotp(SECRET, code, { time: t + 30_000 }), true);
  assert.strictEqual(verifyTotp(SECRET, code, { time: t - 30_000 }), true);
  assert.strictEqual(verifyTotp(SECRET, code, { time: t + 120_000 }), false);
});

test('verifyTotp rejects malformed input', () => {
  assert.strictEqual(verifyTotp(SECRET, '12345'), false);
  assert.strictEqual(verifyTotp(SECRET, 'abcdef'), false);
  assert.strictEqual(verifyTotp(SECRET, ''), false);
  assert.strictEqual(verifyTotp(SECRET, null), false);
});

test('generateSecret returns a usable base32 secret and keyuri is well formed', () => {
  const s = generateSecret();
  assert.match(s, /^[A-Z2-7]+$/);
  const uri = keyuri(s, { account: 'admin@x.com' });
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /secret=/);
  assert.match(uri, /issuer=/);
  assert.strictEqual(verifyTotp(s, totp(s)), true);
});
