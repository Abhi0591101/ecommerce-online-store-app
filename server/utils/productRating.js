const mongoose = require('mongoose');
const Product = require('../models/Product');
const ProductReview = require('../models/ProductReview');

/** Recompute product.rating + reviewsCount from approved reviews only */
async function recalcProductRating(productId) {
  if (!productId) return null;
  const oid =
    productId instanceof mongoose.Types.ObjectId
      ? productId
      : new mongoose.Types.ObjectId(String(productId));

  const rows = await ProductReview.aggregate([
    { $match: { productId: oid, approvalStatus: 'approved' } },
    {
      $group: {
        _id: '$productId',
        avg: { $avg: '$rating' },
        count: { $sum: 1 }
      }
    }
  ]);

  const avg = rows[0]?.avg != null ? Math.round(Number(rows[0].avg) * 10) / 10 : 0;
  const count = rows[0]?.count || 0;

  await Product.findByIdAndUpdate(oid, {
    rating: avg,
    reviewsCount: count
  });

  return { rating: avg, reviewsCount: count };
}

module.exports = { recalcProductRating };
