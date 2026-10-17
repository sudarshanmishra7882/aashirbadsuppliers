const rateLimit = require('express-rate-limit');

// Shared rate limiters. Keys default to the client IP (correctly resolved when
// `trust proxy` is configured for the deployment).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again later.' },
});

// Tighter limit for sensitive actions: forgot / reset / change-password / 2FA.
const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again later.' },
});

module.exports = { loginLimiter, sensitiveLimiter };
