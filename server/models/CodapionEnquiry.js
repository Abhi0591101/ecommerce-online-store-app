const mongoose = require('mongoose');

const CodapionEnquirySchema = new mongoose.Schema(
  {
    enquiryId: { type: String, required: true, unique: true, index: true },
    companyName: { type: String, required: true, trim: true },
    contactPerson: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    whatsapp: { type: String, default: '', trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    companyAddress: { type: String, default: '', trim: true },
    requirements: { type: [String], default: [] },
    otherRequirement: { type: String, default: '', trim: true },
    projectName: { type: String, required: true, trim: true },
    projectDescription: { type: String, required: true, trim: true },
    pagesModules: { type: String, default: '', trim: true },
    referenceWebsite: { type: String, default: '', trim: true },
    mobileResponsive: { type: String, enum: ['yes', 'no'], required: true },
    paymentGateway: { type: String, enum: ['yes', 'no'], required: true },
    userLogin: { type: String, enum: ['yes', 'no'], required: true },
    mobileApp: { type: String, enum: ['yes', 'no'], required: true },
    budget: { type: String, required: true, trim: true },
    timeline: { type: String, required: true, trim: true },
    additionalRequirements: { type: String, default: '', trim: true },
    enquiryStatus: { type: String, default: 'New' },
    enquiryStatuses: { type: [String], default: [] },
    enquiryDate: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('CodapionEnquiry', CodapionEnquirySchema);
