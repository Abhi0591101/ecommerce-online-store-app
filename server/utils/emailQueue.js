const EmailQueue = require('../models/EmailQueue');

const queueEmail = async ({ to, cc, subject, html, text, template, meta, attachments }) => {
  if (!to) throw new Error('email "to" required');
  const doc = await EmailQueue.create({
    to: String(to).trim().toLowerCase(),
    cc: Array.isArray(cc) ? cc.filter(Boolean).map((x) => String(x).trim().toLowerCase()) : [],
    subject,
    html,
    text: text || '',
    template: template || '',
    meta: meta || {},
    attachments: Array.isArray(attachments) ? attachments : [],
    status: 'queued'
  });
  return doc;
};

module.exports = { queueEmail };
