const mongoose = require('mongoose');

const BannerSchema = new mongoose.Schema(
  {
    title: { type: String, default: '' },
    imageUrl: { type: String, required: true },
    linkUrl: { type: String, default: '' },
    width: { type: Number, default: 0 },
    height: { type: Number, default: 0 },
    textPosition: {
      type: String,
      enum: [
        'top-left',
        'top',
        'top-right',
        'left',
        'center',
        'right',
        'bottom-left',
        'bottom',
        'bottom-right'
      ],
      default: 'center'
    },
    imageFit: { type: String, enum: ['contain', 'cover'], default: 'contain' },
    textColor: { type: String, default: '#ffffff' },
    textBackground: { type: String, default: '#0f172a' },
    textBackgroundOn: { type: Boolean, default: true },
    fontSize: { type: Number, default: 20 },
    fontStyle: { type: String, enum: ['normal', 'italic'], default: 'normal' },
    fontFamily: {
      type: String,
      enum: ['arial', 'georgia', 'times', 'verdana', 'trebuchet', 'courier'],
      default: 'arial'
    },
    fontWeight: {
      type: String,
      enum: ['400', '500', '600', '700', '800', '900'],
      default: '800'
    },
    borderRadius: { type: Number, default: 24 },
    borderWidth: { type: Number, default: 1 },
    borderColor: { type: String, default: '#e2e8f0' },
    text: { type: String, default: '' },
    emailSubject: { type: String, default: '' },
    emailContent: { type: String, default: '' },
    city: { type: String, default: '' },
    audience: {
      type: String,
      enum: ['storefront', 'customer', 'seller', 'delivery', 'franchise', 'admin', 'all'],
      default: 'storefront'
    },
    placement: { type: String, enum: ['homepage', 'category', 'checkout'], default: 'homepage' },
    startDate: { type: Date, default: Date.now },
    endDate: { type: Date },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 }
  },
  { timestamps: true }
);

BannerSchema.index({ isActive: 1, placement: 1, city: 1 });

module.exports = mongoose.model('Banner', BannerSchema);
