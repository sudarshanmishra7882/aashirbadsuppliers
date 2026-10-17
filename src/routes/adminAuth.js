const express = require('express');
const path = require('path');
const ejs = require('ejs');
const { getDb } = require('../db/db');
const { sendEmail, isConfigured: emailConfigured, EMAIL_ENV_HINT } = require('../utils/email');
const { hashPassword, verifyPassword, passwordIssues } = require('../utils/password');
const {
  createReset,
  verifyResetCode,
  consumeReset,
  invalidateAdminSessions,
} = require('../utils/resetTokens');
const { verifyTotp } = require('../utils/totp');

const router = express.Router();

const LOCKOUT_MINUTES = parseInt(process.env.LOCKOUT_MINUTES || '60', 10);
const LOCKOUT_MS = LOCKOUT_MINUTES * 60 * 1000;
const ADMIN_SESSION_MINUTES = parseInt(process.env.ADMIN_SESSION_MINUTES || '480', 10); // 8h default
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_2FA_ATTEMPTS = 5;

// A valid bcrypt hash of a random value, used as a decoy so the "unknown user"
// path performs the same comparison work as the "known user" path.
const DUMMY_BCRYPT_HASH = '$2a$12$DODNlB7hcYdD0JFdR7p3PuD9hBeHKbKuw9/Z1OxbT3JSgCDroqGy.';

const { loginLimiter, sensitiveLimiter } = require('../middleware/rateLimits');

function csrf(req) {
  return (req.session && req.session.csrfToken) || '';
}
function ipOf(req) {
  return String(req.headers['x-forwarded-for'] || req.ip || '').slice(0, 45);
}
const VIEWS = path.join(__dirname, '../../views/admin');
function renderLogin(req, { error = null, success = null } = {}) {
  return ejs.renderFile(path.join(VIEWS, 'login.ejs'), {
    error,
    success,
    username: '',
    csrfToken: csrf(req),
  });
}
function renderForgot({ msg = null, error = null, csrfToken = '' } = {}) {
  return ejs.renderFile(path.join(VIEWS, 'forgot.ejs'), { msg, error, csrfToken });
}
function renderReset({ error = null, csrfToken = '' } = {}) {
  return ejs.renderFile(path.join(VIEWS, 'reset.ejs'), { error, csrfToken });
}
function renderTwoFactor(req, { error = null } = {}) {
  return ejs.renderFile(path.join(VIEWS, 'two_factor.ejs'), { error, csrfToken: csrf(req) });
}

// Only called after credentials (and 2FA, if enabled) are fully verified.
function finalizeLogin(req, res, admin) {
  const adminId = admin.id;
  const adminUsername = admin.username;
  req.session.regenerate((err) => {
    if (err) {
      req.session.flash = { type: 'danger', msg: 'Login failed, please try again.' };
      return res.redirect('/dashboard-admin/login');
    }
    req.session.adminId = adminId;
    req.session.adminUsername = adminUsername;
    req.session.adminVersion = Number(admin.session_version || 0);
    req.session.cookie.maxAge = ADMIN_SESSION_MINUTES * 60 * 1000;
    delete req.session.pending2fa;
    res.redirect('/dashboard-admin');
  });
}

// ---------------------------------------------------------------- login
router.get('/login', async (req, res, next) => {
  try {
    if (req.session.adminId) return res.redirect('/dashboard-admin');
    const flash = res.locals.flash || null;
    res.send(await renderLogin(req, { error: flash ? flash.msg : null, success: flash && flash.type === 'success' ? flash.msg : null }));
  } catch (e) { next(e); }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { username, password } = req.body;
    const db = await getDb();
    const ip = ipOf(req);
    const generic = 'Invalid username or password.';
    const fail = () => {
      req.session.flash = { type: 'danger', msg: generic };
      return res.redirect('/dashboard-admin/login');
    };
    if (!username || !password || String(username).trim().length < 2 || String(password).length > 200) {
      return fail();
    }
    const admin = await db.get('SELECT * FROM admins WHERE username=? OR email=?', [String(username).trim(), String(username).trim()]);
    // Always run a real hash comparison (never re-hash the candidate) so response
    // timing does not reveal whether the username exists.
    const hashToCheck = admin ? admin.password_hash : DUMMY_BCRYPT_HASH;
    const ok = await verifyPassword(password, hashToCheck);

    if (!admin || Number(admin.is_active) === 0) {
      await db.run('INSERT INTO login_attempts(username,ip,success) VALUES(?,?,0)', [String(username).slice(0, 120), ip]);
      return fail();
    }
    if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
      await db.run('INSERT INTO login_attempts(username,ip,success) VALUES(?,?,0)', [admin.username, ip]);
      req.session.flash = { type: 'danger', msg: 'Too many failed attempts. Please try again later.' };
      return res.redirect('/dashboard-admin/login');
    }
    if (!ok) {
      const attempts = Number(admin.failed_attempts || 0) + 1;
      if (attempts >= MAX_LOGIN_ATTEMPTS) {
        const until = new Date(Date.now() + LOCKOUT_MS).toISOString();
        await db.run('UPDATE admins SET failed_attempts=?, locked_until=? WHERE id=?', [attempts, until, admin.id]);
        await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'account_locked', 'admins', `locked after ${attempts}`, ip]);
      } else {
        await db.run('UPDATE admins SET failed_attempts=? WHERE id=?', [attempts, admin.id]);
      }
      await db.run('INSERT INTO login_attempts(username,ip,success) VALUES(?,?,0)', [admin.username, ip]);
      return fail();
    }

    // Password verified. If 2FA is enabled, do not log in yet.
    if (Number(admin.totp_enabled) === 1 && admin.totp_secret) {
      req.session.pending2fa = { adminId: admin.id, attempts: 0 };
      return res.redirect('/dashboard-admin/2fa');
    }

    await db.run('UPDATE admins SET failed_attempts=0, locked_until=NULL WHERE id=?', [admin.id]);
    await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'login', 'admins', 'login success', ip]);
    await db.run('INSERT INTO login_attempts(username,ip,success) VALUES(?,?,1)', [admin.username, ip]);
    return finalizeLogin(req, res, admin);
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------- 2FA (login step 2)
router.get('/2fa', async (req, res, next) => {
  try {
    if (!req.session.pending2fa) return res.redirect('/dashboard-admin/login');
    res.send(await renderTwoFactor(req, {}));
  } catch (e) { next(e); }
});

router.post('/2fa', loginLimiter, async (req, res, next) => {
  try {
    const pending = req.session.pending2fa;
    if (!pending) return res.redirect('/dashboard-admin/login');
    const db = await getDb();
    const admin = await db.get('SELECT * FROM admins WHERE id=?', [pending.adminId]);
    if (!admin || Number(admin.is_active) === 0 || Number(admin.totp_enabled) !== 1 || !admin.totp_secret) {
      delete req.session.pending2fa;
      return res.redirect('/dashboard-admin/login');
    }
    const code = (req.body && req.body.code) || '';
    if (verifyTotp(admin.totp_secret, code)) {
      await db.run('UPDATE admins SET failed_attempts=0, locked_until=NULL WHERE id=?', [admin.id]);
      await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'login', 'admins', 'login success (2FA)', ipOf(req)]);
      return finalizeLogin(req, res, admin);
    }
    pending.attempts = Number(pending.attempts || 0) + 1;
    if (pending.attempts >= MAX_2FA_ATTEMPTS) {
      delete req.session.pending2fa;
      await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'login_failed_2fa', 'admins', 'too many 2FA attempts', ipOf(req)]);
      req.session.flash = { type: 'danger', msg: 'Too many invalid codes. Please sign in again.' };
      return res.redirect('/dashboard-admin/login');
    }
    res.send(await renderTwoFactor(req, { error: 'Invalid verification code.' }));
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------- logout
router.post('/logout', (req, res) => { req.session.destroy(() => res.redirect('/dashboard-admin/login')); });
router.get('/logout', (req, res) => { req.session.destroy(() => res.redirect('/dashboard-admin/login')); });

// ---------------------------------------------------------------- forgot
function forgotView(req, args) {
  return renderForgot({ ...args, csrfToken: csrf(req) });
}

// Sends a reset link + code to the administrator's configured email address.
// The email is never entered by the user and never displayed, so this page
// cannot be used to discover or change which address receives the reset.
async function issueAdminReset(req) {
  if (!emailConfigured()) {
    return { status: 503, error: EMAIL_ENV_HINT };
  }
  const successMsg =
    'A single-use 6-digit verification code has been sent to the administrator email address. It expires in 5 minutes.';
  try {
    const db = await getDb();
    let admin = null;
    const configuredEmail = process.env.ADMIN_EMAIL;
    if (configuredEmail) {
      admin = await db.get('SELECT * FROM admins WHERE email=? AND is_active=1', [configuredEmail]);
    }
    if (!admin) {
      admin = await db.get('SELECT * FROM admins WHERE is_active=1 ORDER BY id LIMIT 1');
    }
    if (admin && admin.email) {
      const { code } = await createReset(db, admin.id);
      const base = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      const resetUrl = `${base}/dashboard-admin/reset`;
      const subject = 'Aashirbad Suppliers: password reset code';
      const html =
        `<p>Hello,</p>` +
        `<p>A password reset was requested for your Aashirbad Suppliers admin account.</p>` +
        `<p>Your single-use verification code is:</p>` +
        `<p style="font-size:26px;font-weight:bold;letter-spacing:4px">${code}</p>` +
        `<p>Enter this code at <a href="${resetUrl}">${resetUrl}</a> together with your new password. The code expires in 5 minutes and can only be used once.</p>` +
        `<p>If you did not request this, you can safely ignore this email.</p>`;
      const text =
        `Your Aashirbad Suppliers password reset code is: ${code}\n` +
        `Enter it at ${resetUrl} with your new password. It expires in 5 minutes and can be used once.`;
      await sendEmail(admin.email, subject, html, text);
      await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'password_reset_requested', 'admins', 'reset code emailed', ipOf(req)]);
    }
  } catch (e) {
    // Never echo the token/code/link. Log a non-sensitive reason only.
    console.error('[adminAuth] forgot-password handling error:', e && e.code ? e.code : (e && e.message) || 'error');
  }
  return { status: 200, msg: successMsg };
}

router.get('/forgot', sensitiveLimiter, async (req, res, next) => {
  try {
    const result = await issueAdminReset(req);
    const body = await forgotView(req, { msg: result.msg || null, error: result.error || null });
    // Replace the URL with a clean confirmation so a refresh does not resend
    // immediately; the link on the page can be used to request another.
    res.status(result.status || 200).send(body);
  } catch (e) { next(e); }
});

router.post('/forgot', sensitiveLimiter, async (req, res, next) => {
  try {
    const result = await issueAdminReset(req);
    res.status(result.status || 200).send(await forgotView(req, { msg: result.msg || null, error: result.error || null }));
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------- reset
// The page never carries a token: the user proves control of the account with
// the 6-digit code that was emailed to the administrator address.
router.get('/reset', async (req, res, next) => {
  try {
    res.send(await renderReset({ error: null, csrfToken: csrf(req) }));
  } catch (e) { next(e); }
});

router.post('/reset', sensitiveLimiter, async (req, res, next) => {
  try {
    const { code, password, confirm } = req.body || {};
    const db = await getDb();
    const fail = (error) => renderReset({ error, csrfToken: csrf(req) });
    const genericInvalid = 'The verification code is invalid or has expired. Please request a new reset.';

    if (!password || !confirm) return res.send(await fail('Please enter and confirm your new password.'));
    if (password !== confirm) return res.send(await fail('The two passwords do not match.'));

    const result = await verifyResetCode(db, code);
    if (!result.ok) return res.status(400).send(await fail(genericInvalid));

    const admin = await db.get('SELECT * FROM admins WHERE id=?', [result.row.admin_id]);
    if (!admin || Number(admin.is_active) === 0) return res.status(400).send(await fail(genericInvalid));

    const issues = passwordIssues(password, { username: admin.username, email: admin.email, minLength: 8 });
    if (issues.length) return res.send(await fail('Your new password must ' + issues.join(', ') + '.'));

    const hash = await hashPassword(password);
    await db.run('UPDATE admins SET password_hash=?, failed_attempts=0, locked_until=NULL, password_changed_at=datetime(\'now\') WHERE id=?', [hash, admin.id]);
    await consumeReset(db, result.row.id);
    const newVersion = await invalidateAdminSessions(db, admin.id);
    await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'password_reset', 'admins', 'reset via emailed OTP', ipOf(req)]);

    // The resetting browser has no admin session yet; make sure it can't keep
    // any stale one either.
    if (req.session) {
      req.session.adminId = undefined;
      req.session.adminVersion = newVersion;
      delete req.session.pending2fa;
    }
    res.send(
      '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Password updated</title>' +
      '<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet"></head>' +
      '<body class="bg-light d-flex align-items-center justify-content-center" style="min-height:100vh">' +
      '<div class="card shadow" style="max-width:420px;width:100%"><div class="card-body p-4 text-center">' +
      '<h5>Password updated</h5><p class="small text-muted">Your password has been changed and all previous sessions were signed out.</p>' +
      '<a class="btn btn-primary w-100" href="/dashboard-admin/login">Continue to login</a></div></div></body></html>'
    );
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------- change password (logged in)
router.post('/change-password', sensitiveLimiter, async (req, res, next) => {
  try {
    if (!req.session || !req.session.adminId) return res.status(401).json({ error: 'Unauthorized' });
    const { current, next: newPassword } = req.body || {};
    const db = await getDb();
    const admin = await db.get('SELECT * FROM admins WHERE id=?', [req.session.adminId]);
    if (!admin || Number(admin.is_active) === 0) return res.status(401).json({ error: 'Unauthorized' });
    if (Number(req.session.adminVersion || 0) !== Number(admin.session_version || 0)) {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    const ok = await verifyPassword(current || '', admin.password_hash);
    if (!ok) return res.status(400).json({ error: 'Current password is incorrect.' });
    const issues = passwordIssues(newPassword, { username: admin.username, email: admin.email, minLength: 8 });
    if (issues.length) return res.status(400).json({ error: 'Your new password must ' + issues.join(', ') + '.' });

    const hash = await hashPassword(newPassword);
    await db.run('UPDATE admins SET password_hash=?, password_changed_at=datetime(\'now\') WHERE id=?', [hash, admin.id]);
    // Invalidate every other session; keep this one signed in.
    const newVersion = await invalidateAdminSessions(db, admin.id);
    req.session.adminVersion = newVersion;
    await db.run('INSERT INTO audit_logs(admin_id,action,entity,details,ip) VALUES(?,?,?,?,?)', [admin.id, 'password_change', 'admins', 'changed', ipOf(req)]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
