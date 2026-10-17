const { getDb } = require('../db/db');

function deny(req, res) {
  if ((req.path || '').startsWith('/api/')) {
    return res.status(403).json({ error: 'Unauthorized' });
  }
  return res.redirect('/dashboard-admin/login');
}

// Verifies, on the server, that the request carries a valid admin session:
//  - an admin id exists in the session,
//  - the admin still exists and is active,
//  - the session's version matches the admin's current session_version
//    (bumped on every password change/reset => old sessions are rejected).
async function requireAdmin(req, res, next) {
  if (!req.session || !req.session.adminId) return deny(req, res);
  try {
    const db = await getDb();
    const admin = await db.get(
      'SELECT id,username,email,is_active,session_version FROM admins WHERE id=?',
      [req.session.adminId]
    );
    if (!admin || Number(admin.is_active) === 0) {
      return req.session.destroy(() => deny(req, res));
    }
    if (Number(req.session.adminVersion || 0) !== Number(admin.session_version || 0)) {
      return req.session.destroy(() => deny(req, res));
    }
    req.admin = admin;
    return next();
  } catch (_) {
    return deny(req, res);
  }
}

module.exports = { requireAdmin };
