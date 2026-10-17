const nodemailer = require('nodemailer');

// Email delivery. IMPORTANT: this module never logs the message body, reset
// links, verification codes or credentials — not even in development. If SMTP
// is not configured or delivery fails, it throws a typed error and the caller
// shows a clear message to the user. Console output is NEVER a delivery path.
const EMAIL_ENV_HINT =
  'Email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM in the server .env file.';

class EmailNotConfiguredError extends Error {
  constructor() {
    super(EMAIL_ENV_HINT);
    this.name = 'EmailNotConfiguredError';
    this.code = 'EMAIL_NOT_CONFIGURED';
  }
}

class EmailDeliveryError extends Error {
  constructor(cause) {
    super('The email could not be delivered. Please try again later or contact support.');
    this.name = 'EmailDeliveryError';
    this.code = 'EMAIL_SEND_FAILED';
    this.cause = cause;
  }
}

function getTransporter() {
  if (!process.env.SMTP_HOST) return null;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

function isConfigured() {
  return !!process.env.SMTP_HOST;
}

async function sendEmail(to, subject, html, text) {
  const transporter = getTransporter();
  if (!transporter) throw new EmailNotConfiguredError();
  try {
    return await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@aashirbadsuppliers.local',
      to,
      subject,
      html,
      text,
    });
  } catch (cause) {
    // Log only a non-sensitive reason code — never the recipient body or links.
    console.error('[email] delivery failed:', cause && cause.code ? cause.code : 'send_error');
    throw new EmailDeliveryError(cause);
  }
}

module.exports = { sendEmail, getTransporter, isConfigured, EmailNotConfiguredError, EmailDeliveryError, EMAIL_ENV_HINT };
