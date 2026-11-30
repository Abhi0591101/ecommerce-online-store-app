const EmailQueue = require('../models/EmailQueue');
const { getOrCreateEmailSettings } = require('./emailSettingsStore');
const { buildSmtpTransport } = require('./smtpTransport');
const { withJaptoLogo } = require('./emailBrand');
const { toNodemailerAttachments } = require('./paymentProofMail');
const { logEmailAttempt, logEmailOk, logEmailFail, summarizeErr } = require('./emailLog');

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
    logEmailFail({
      kind: 'queue-transport',
      to: '—',
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      provider: cfg.smtpProvider,
      err,
      extra: { note: 'SMTP transport could not be built (missing host/user/pass?)' }
    });
    return {
      processed: 0,
      sent: 0,
      failed: 0,
      errors: [],
      skippedReason: err.message
    };
  }

  const { transport, from, envelope, user, host, port, provider } = transportBundle;

  const pending = await EmailQueue.find({ status: { $in: ['queued', 'failed'] } })
    .sort({ createdAt: 1 })
    .limit(limit);

  if (!pending.length) {
    console.log(`[EMAIL ${new Date().toISOString()}] QUEUE empty — nothing to send`);
  }

  let sent = 0;
  let failed = 0;
  const errors = [];

  for (const job of pending) {
    const to = String(job.to || '')
      .trim()
      .toLowerCase();
    job.status = 'sending';
    job.attempts = (job.attempts || 0) + 1;
    await job.save();

    logEmailAttempt({
      kind: `queue:${job.template || 'email'}`,
      to,
      host,
      port,
      provider,
      from: envelope.from
    });

    try {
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
          attachments: toNodemailerAttachments(job.attachments),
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
      logEmailOk({
        kind: `queue:${job.template || 'email'}`,
        to,
        host,
        port,
        messageId: info.messageId,
        response: info.response
      });
    } catch (err) {
      const detail = summarizeErr(err);
      job.status = 'failed';
      job.lastError = [
        detail.message,
        detail.code && `code=${detail.code}`,
        detail.responseCode && `smtp=${detail.responseCode}`,
        detail.address && `addr=${detail.address}:${detail.port || ''}`
      ]
        .filter(Boolean)
        .join(' | ');
      await job.save();
      failed += 1;
      errors.push({ to: job.to, error: job.lastError, detail });
      logEmailFail({
        kind: `queue:${job.template || 'email'}`,
        to,
        host,
        port,
        provider,
        err,
        extra: { jobId: String(job._id), attempts: job.attempts, subject: job.subject }
      });
    }
  }

  console.log(
    `[EMAIL ${new Date().toISOString()}] QUEUE done processed=${pending.length} sent=${sent} failed=${failed}`
  );

  return {
    processed: pending.length,
    sent,
    failed,
    errors
  };
};

/** Fire-and-forget — never blocks HTTP response / form submit */
const flushEmailQueueInBackground = ({ limit = 20 } = {}) => {
  setImmediate(() => {
    Promise.resolve()
      .then(() => sendQueuedEmails({ limit }))
      .catch((err) => {
        console.error(
          `[EMAIL ${new Date().toISOString()}] background flush failed:`,
          err?.message || err
        );
      });
  });
};

module.exports = { sendQueuedEmails, flushEmailQueueInBackground };
