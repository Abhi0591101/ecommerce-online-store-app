const Store = require('../models/Store');
const Product = require('../models/Product');
const Service = require('../models/Service');
const ProductReview = require('../models/ProductReview');
const { recalcProductRating } = require('./productRating');

/**
 * One-shot: remove legacy invented ★ / review counts.
 * Stores & services never had real review aggregation — zero them.
 * Products: keep ★ only when approved ProductReview rows exist.
 */
async function scrubFakeRatings() {
  const storeRes = await Store.updateMany(
    {},
    { $set: { rating: 0, reviewsCount: 0 } }
  );

  const serviceRes = await Service.updateMany(
    {},
    { $set: { rating: 0, reviews: 0 } }
  );

  const approvedProductIds = await ProductReview.distinct('productId', {
    approvalStatus: 'approved'
  });
  const approvedSet = new Set(approvedProductIds.map((id) => String(id)));

  const productRes = await Product.updateMany(
    approvedSet.size
      ? { _id: { $nin: approvedProductIds } }
      : {},
    { $set: { rating: 0, reviewsCount: 0 } }
  );

  for (const id of approvedProductIds) {
    await recalcProductRating(id);
  }

  console.log(
    `scrubFakeRatings: stores=${storeRes.modifiedCount}, services=${serviceRes.modifiedCount}, productsZeroed=${productRes.modifiedCount}, productsRecalc=${approvedProductIds.length}`
  );
}

module.exports = { scrubFakeRatings };
