const mongoose = require('mongoose');

/** Reserved return quantity for one order line. Not stock and not a refund. */
const ReturnLineHoldSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    reserved: { type: Number, required: true, min: 0 },
    releasedReturnIds: [{ type: mongoose.Schema.Types.ObjectId }]
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReturnLineHold', ReturnLineHoldSchema);
