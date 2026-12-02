const mongoose = require('mongoose');

const EmailSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    smtpProvider: { type: String, enum: ['gmail', 'custom'], default: 'custom' },
    adminEmail: { type: String, default: 'admin@japto.in' },
    smtpHost: { type: String, default: 'mail.japto.in' },
    smtpPort: { type: Number, default: 465 },
    smtpUser: { type: String, default: 'admin@japto.in' },
    /** Stored for Admin UI — mailbox / App Password */
    smtpPass: { type: String, default: '' },
    smtpFrom: { type: String, default: 'Japto.in <admin@japto.in>' },
    smtpSecure: { type: Boolean, default: true },
    templates: {
      franchiseApplicant: {
        subject: {
          type: String,
          default: 'Japto.in Franchise — आवेदन प्राप्त ({{applicationId}})'
        },
        html: { type: String, default: '' }
      },
      franchiseAdmin: {
        subject: {
          type: String,
          default: '[Japto] New Franchise Application {{applicationId}}'
        },
        html: { type: String, default: '' }
      },
      sellerApplicant: {
        subject: {
          type: String,
          default: 'Japto.in Seller — registration received ({{storeName}})'
        },
        html: { type: String, default: '' }
      },
      sellerAdmin: {
        subject: {
          type: String,
          default: '[Japto] New Seller Registration — {{storeName}}'
        },
        html: { type: String, default: '' }
      },
      riderApplicant: {
        subject: {
          type: String,
          default: 'Japto.in Delivery Partner — आवेदन प्राप्त ({{applicationId}})'
        },
        html: { type: String, default: '' }
      },
      riderAdmin: {
        subject: {
          type: String,
          default: '[Japto] New Delivery Partner Application {{applicationId}}'
        },
        html: { type: String, default: '' }
      }
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('EmailSettings', EmailSettingsSchema);
