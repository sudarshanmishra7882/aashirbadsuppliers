const test = require('node:test');
const assert = require('node:assert');
const { isStrongSecret, resolveSessionSecret } = require('../src/utils/security');

test('isStrongSecret rejects short, placeholder and low-entropy secrets', () => {
  assert.strictEqual(isStrongSecret(''), false);
  assert.strictEqual(isStrongSecret('short'), false);
  assert.strictEqual(isStrongSecret('x'.repeat(64)), false);
  assert.strictEqual(isStrongSecret('change-me-to-a-long-random-string-min-32-chars'), false);
  assert.strictEqual(isStrongSecret('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), false);
  assert.strictEqual(isStrongSecret('your-secret-your-secret-your-secret-00'), false);
});

test('isStrongSecret accepts a real random secret', () => {
  const good = require('crypto').randomBytes(48).toString('hex');
  assert.strictEqual(isStrongSecret(good), true);
});

test('resolveSessionSecret never weakens production', () => {
  assert.throws(() => resolveSessionSecret('', true), /SESSION_SECRET/);
  assert.throws(() => resolveSessionSecret('devsecret', true), /SESSION_SECRET/);
  assert.throws(() => resolveSessionSecret('x'.repeat(64), true), /SESSION_SECRET/);
});

test('resolveSessionSecret keeps a strong provided secret', () => {
  const good = require('crypto').randomBytes(48).toString('hex');
  const r = resolveSessionSecret(good, true);
  assert.strictEqual(r.secret, good);
  assert.strictEqual(r.generated, false);
});

test('resolveSessionSecret generates a safe temporary secret only in dev', () => {
  const r = resolveSessionSecret('weak', false);
  assert.strictEqual(r.generated, true);
  assert.strictEqual(r.secret.length >= 64, true);
});
