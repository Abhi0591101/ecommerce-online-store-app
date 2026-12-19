const mongoose = require('mongoose');

const ReturnEvidenceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    url: { type: String, required: true, unique: true },
    filename: { type: String, required: true },
    usedOn: { type: mongoose.Schema.Types.ObjectId, ref: 'ReturnRequest', default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReturnEvidence', ReturnEvidenceSchema);
