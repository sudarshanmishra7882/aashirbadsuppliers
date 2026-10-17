const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { saveImage, usingRemoteStorage } = require('../src/utils/storage');

const KEYS = ['NODE_ENV', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VERCEL'];
const FILE = { buffer: Buffer.from('png-bytes'), originalname: 'pixel.png', mimetype: 'image/png' };

function snapshot() {
  const saved = {};
  for (const k of KEYS) saved[k] = process.env[k];
  return saved;
}
function restore(saved) {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
}

test('saveImage never writes to disk in production without remote storage configured', async () => {
  const saved = snapshot();
  process.env.NODE_ENV = 'production';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    await assert.rejects(() => saveImage(FILE), /persistent image storage/i);
  } finally {
    restore(saved);
  }
});

test('saveImage falls back to the local uploads directory in development', async () => {
  const saved = snapshot();
  process.env.NODE_ENV = 'development';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.VERCEL;
  let written;
  try {
    assert.strictEqual(usingRemoteStorage(), false);
    const p = await saveImage(FILE);
    assert.match(p, /^\/uploads\//);
    written = path.join(__dirname, '..', p.replace(/^\//, ''));
    assert.ok(fs.existsSync(written));
  } finally {
    if (written && fs.existsSync(written)) fs.unlinkSync(written);
    restore(saved);
  }
});
