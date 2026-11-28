const EmailQueue = require('../models/EmailQueue');
const { getOrCreateEmailSettings } = require('./emailSettingsStore');
const { buildSmtpTransport } = require('./smtpTransport');
const { withJaptoLogo } = require('./emailBrand');

/**
 * Send pending EmailQueue jobs via Admin SMTP settings (BigRock / Gmail etc).
 * Returns { processed, sent, failed, errors, skippedReason? }
 */
const sendQueuedEmails = async ({ limit = 50 } = {}) => {
  const cfg = await getOrCreateEmailSettings();
  let transportBundle;
  try {
    transportBundle = buildSmtpTransport(cfg);
  } catch (err) {
    return {
      processed: 0,
      sent: 0,
      failed: 0,
      errors: [],
      skippedReason: err.message
    };
  }

  const { transport, from, envelope, user } = transportBundle;

  const pending = await EmailQueue.find({ status: { $in: ['queued', 'failed'] } })
    .sort({ createdAt: 1 })
    .limit(limit);

  let sent = 0;
  let failed = 0;
  const errors = [];

  for (const job of pending) {
    job.status = 'sending';
    job.attempts = (job.attempts || 0) + 1;
    await job.save();
    try {
      const to = String(job.to || '')
        .trim()
        .toLowerCase();
      const info = await transport.sendMail(
        withJaptoLogo({
          from,
          envelope: {
            from: envelope.from,
            to: [to].concat(job.cc?.length ? job.cc : [])
          },
          to,
          cc: job.cc?.length ? job.cc : undefined,
          subject: job.subject,
          html: job.html,
          text: job.text || undefined,
          replyTo: user,
          headers: {
            'X-Japto-Mail': job.template || 'queue'
          }
        })
      );
      job.status = 'sent';
      job.sentAt = new Date();
      job.lastError = '';
      job.meta = {
        ...(job.meta || {}),
        messageId: info.messageId,
        accepted: info.accepted,
        rejected: info.rejected,
        response: info.response
      };
      await job.save();
      sent += 1;
    } catch (err) {
      job.status = 'failed';
      job.lastError = err.message || String(err);
      await job.save();
      failed += 1;
      errors.push({ to: job.to, error: job.lastError });
    }
  }

  return {
    processed: pending.length,
    sent,
    failed,
    errors
  };
};

module.exports = { sendQueuedEmails };
