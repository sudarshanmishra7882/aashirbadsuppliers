const crypto = require('crypto');

// Minimal dependency-free TOTP (RFC 6238) used for optional admin 2FA.
// RFC 4226 recommends a 160-bit (20-byte) secret for HMAC-SHA1.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function toBase32(buf) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32ToBuffer(secret) {
  const clean = String(secret || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function hotp(secretBuffer, counter) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000) >>> 0, 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', secretBuffer).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

function generateSecret(bytes = 20) {
  return toBase32(crypto.randomBytes(bytes));
}

function totp(secret, { time = Date.now(), step = 30 } = {}) {
  return hotp(base32ToBuffer(secret), Math.floor(time / 1000 / step));
}

function verifyTotp(secret, token, { window = 1, time = Date.now(), step = 30 } = {}) {
  const clean = String(token == null ? '' : token).replace(/\D/g, '');
  if (clean.length !== 6) return false;
  const key = base32ToBuffer(secret);
  const counter = Math.floor(time / 1000 / step);
  for (let i = -window; i <= window; i++) {
    const expected = Buffer.from(hotp(key, counter + i));
    const got = Buffer.from(clean);
    if (expected.length === got.length && crypto.timingSafeEqual(expected, got)) return true;
  }
  return false;
}

function keyuri(secret, { account, issuer = 'Aashirbad Suppliers' } = {}) {
  const label = encodeURIComponent(`${issuer}:${account || ''}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${params.toString()}`;
}

module.exports = { generateSecret, totp, verifyTotp, keyuri };
