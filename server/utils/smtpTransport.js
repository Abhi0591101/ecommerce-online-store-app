const nodemailer = require('nodemailer');

/**
 * Build nodemailer transport + normalized From from Admin EmailSettings (DB only).
 * BigRock/cPanel: prefer authenticating as the mailbox and using that as envelope sender.
 */
const buildSmtpTransport = (cfg = {}) => {
  const user = String(cfg.smtpUser || '').trim();
  const pass = String(cfg.smtpPass || '');
  const host = String(cfg.smtpHost || '').trim();
  const provider = cfg.smtpProvider || (host === 'smtp.gmail.com' ? 'gmail' : 'custom');
  const port = Number(
    cfg.smtpPort || (provider === 'gmail' || host === 'smtp.gmail.com' ? 587 : 465)
  );
  const secure = port === 465 || !!cfg.smtpSecure;

  if (!user || !pass || !host) {
    const err = new Error(
      'SMTP not set in Admin Panel → Email (host/user/password). .env SMTP is ignored.'
    );
    err.code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    // Force IPv4 — some VPS hosts hang on IPv6 → ETIMEDOUT even when openssl IPv4 works
    family: 4,
    auth: { user, pass },
    // Help TLS when host is mail.japto.in / server hostname
    tls: {
      // BigRock shared certs sometimes mismatch brand hostnames
      rejectUnauthorized: false,
      servername: host.includes('.') ? host : undefined
    },
    requireTLS: !secure && (port === 587 || port === 25),
    connectionTimeout: 25000,
    greetingTimeout: 25000,
    socketTimeout: 40000,
    name: host.includes('gmail') ? undefined : 'japto.in'
  });

  const rawFrom = String(cfg.smtpFrom || '').trim() || `Japto.in <${user}>`;
  let fromName = 'Japto.in';
  let fromAddress = user;
  const m = rawFrom.match(/^(.*)<([^>]+)>$/);
  if (m) {
    fromName = m[1].replace(/["']/g, '').trim() || 'Japto.in';
    fromAddress = m[2].trim();
  } else if (rawFrom.includes('@')) {
    fromAddress = rawFrom;
  }

  // Envelope must be the authenticated mailbox for BigRock remote relay
  const from = { name: fromName, address: fromAddress };
  const envelope = { from: fromAddress };

  return { transport, from, envelope, user, host, port, provider, secure };
};

module.exports = { buildSmtpTransport };
