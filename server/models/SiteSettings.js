const mongoose = require('mongoose');

const SiteSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    siteName: { type: String, default: 'Japto.in' },
    logoUrl: { type: String, default: '/japto-logo.jpg' },
    bannerUrl: { type: String, default: '' },
    homepageHeadline: { type: String, default: 'Groceries in minutes' },
    homepageSubtext: { type: String, default: 'Hyperlocal delivery near you' },
    /** SEO */
    seoTitle: {
      type: String,
      default: 'Japto.in™ | Local Online Grocery Marketplace & Fast Delivery'
    },
    seoDescription: {
      type: String,
      default:
        'Japto.in — shop groceries, kirana, vegetables & local stores nearby. Compare prices, fast delivery, and support local sellers across India.'
    },
    seoKeywords: {
      type: String,
      default:
        'Japto.in, local grocery delivery, online kirana, hyperlocal marketplace, buy groceries online India'
    },
    googleSiteVerification: { type: String, default: '' },
    googleAnalyticsId: { type: String, default: '' },
    contactPhone: { type: String, default: '' },
    contactEmail: { type: String, default: '' },
    contactAddress: { type: String, default: '' },
    termsHtml: { type: String, default: '' },
    privacyHtml: { type: String, default: '' },
    shippingReturnHtml: { type: String, default: '' },
    razorpayKeyId: { type: String, default: '' },
    razorpayKeySecret: { type: String, default: '' },
    razorpayWebhookSecret: { type: String, default: '' },
    razorpayCompanyName: { type: String, default: 'Japto.in' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('SiteSettings', SiteSettingsSchema);
