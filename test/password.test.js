const test = require('node:test');
const assert = require('node:assert');
const {
  hashPassword,
  verifyPassword,
  isBcryptHash,
  passwordIssues,
  isStrongPassword,
} = require('../src/utils/password');

test('hashPassword produces a bcrypt hash and verifyPassword round-trips', async () => {
  const hash = await hashPassword('Str0ng&Unique-Passphrase!');
  assert.ok(isBcryptHash(hash), 'hash should look like bcrypt');
  assert.match(hash, /^\$2[aby]?\$\d{2}\$/);
  assert.strictEqual(await verifyPassword('Str0ng&Unique-Passphrase!', hash), true);
  assert.strictEqual(await verifyPassword('wrong-password', hash), false);
});

test('verifyPassword rejects non-bcrypt (legacy plaintext) hashes', async () => {
  assert.equal(await verifyPassword('secret', 'plaintext-secret'), false);
  assert.strictEqual(isBcryptHash('secret'), false);
  assert.strictEqual(isBcryptHash(null), false);
});

test('passwordIssues flags short, common and identity passwords', () => {
  assert.ok(passwordIssues('short', { minLength: 8 }).length > 0);
  assert.ok(passwordIssues('password', { minLength: 8 }).length > 0);
  assert.ok(passwordIssues('12345678', { minLength: 8 }).length > 0);
  assert.deepEqual(passwordIssues('admin', { username: 'admin', minLength: 8 }), ['be at least 8 characters long', 'not be a commonly used or default password', 'not be the same as your username']);
});

test('passwordIssues accepts a strong password', () => {
  assert.deepStrictEqual(passwordIssues('Tr0ub4dor&3-tiger-llama', { username: 'admin', email: 'a@b.com' }), []);
  assert.ok(passwordIssues('aaaaaaaA1!', {}).includes('not consist of a single repeated character') === false);
});
