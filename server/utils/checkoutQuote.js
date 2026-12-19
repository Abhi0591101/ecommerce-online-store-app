/**
 * Server-authoritative checkout quote.
 * Never trust client prices, discounts, delivery fees, or grand totals.
 */
const mongoose = require('mongoose');
const Product = require('../models/Product');
const Store = require('../models/Store');
const StoreProductPricing = require('../models/StoreProductPricing');
const Coupon = require('../models/Coupon');
const User = require('../models/User');
const { computeDeliveryFee, resolveDeliveryPolicy } = require('./deliveryFee');
const { distanceKm, resolveNearbyStores } = require('./nearbyStores');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Pure coupon discount math (unit-testable).
 */
function computeCouponDiscount(coupon, itemsTotal) {
  const total = Math.max(0, Number(itemsTotal) || 0);
  if (!coupon || total <= 0) return 0;
  let discount = 0;
  if (coupon.discountType === 'percent') {
    discount = Math.round((total * Number(coupon.discountValue || 0)) / 100);
  } else {
    discount = Number(coupon.discountValue) || 0;
  }
  return round2(Math.min(Math.max(0, discount), total));
}

/**
 * Clamp cart qty to available stock (unit-testable).
 */
function correctQuantity(requested, available) {
  const req = Math.max(0, Math.floor(Number(requested) || 0));
  const avail = Math.max(0, Math.floor(Number(available) || 0));
  if (avail <= 0) return { quantity: 0, corrected: req > 0, unavailable: true };
  if (req > avail) return { quantity: avail, corrected: true, unavailable: false };
  return { quantity: Math.max(1, req), corrected: false, unavailable: false };
}

async function loadStoreOrThrow(storeId) {
  if (!storeId || !mongoose.isValidObjectId(storeId)) {
    const err = new Error('Invalid store');
    err.statusCode = 400;
    throw err;
  }
  const store = await Store.findById(storeId);
  if (!store) {
    const err = new Error('Store not found');
    err.statusCode = 404;
    throw err;
  }
  if (!store.isOnline || store.status !== 'approved' || store.isActive === false) {
    const err = new Error('Store is currently offline or unavailable');
    err.statusCode = 400;
    throw err;
  }
  return store;
}

/**
 * Whether store can deliver to customer location / PIN.
 */
async function assertStoreServiceable(store, { orderType, pincode, city, lat, lng } = {}) {
  if (orderType === 'pickup') {
    if (store.pickupAvailable === false) {
      return {
        ok: false,
        serviceable: false,
        message: 'Store pickup is not available at this store'
      };
    }
    return { ok: true, serviceable: true, reason: 'pickup' };
  }

  const pin = String(pincode || '').trim();
  if (!pin || !/^\d{6}$/.test(pin)) {
    return {
      ok: false,
      serviceable: false,
      message: 'Valid 6-digit delivery PIN code is required'
    };
  }

  const userLat = lat != null && lat !== '' ? Number(lat) : null;
  const userLng = lng != null && lng !== '' ? Number(lng) : null;
  const radius = Number(store.deliveryRadiusKm) > 0 ? Number(store.deliveryRadiusKm) : 5;

  const [sLng, sLat] = store.location?.coordinates || [store.lng, store.lat];
  if (
    userLat != null &&
    userLng != null &&
    Number.isFinite(userLat) &&
    Number.isFinite(userLng) &&
    sLat != null &&
    sLng != null
  ) {
    const d = distanceKm(userLat, userLng, sLat, sLng);
    if (d != null && d <= radius) {
      return { ok: true, serviceable: true, distanceKm: d, reason: 'radius' };
    }
  }

  if (String(store.pincode) === pin) {
    return { ok: true, serviceable: true, reason: 'same_pin' };
  }

  const nearby = await resolveNearbyStores({
    pincode: pin,
    city: city || store.city || '',
    lat: userLat,
    lng: userLng,
    radiusKm: Math.max(radius, 40),
    onlineOnly: false
  });
  const covered = (nearby.stores || []).some((s) => String(s._id) === String(store._id));
  if (covered) {
    return { ok: true, serviceable: true, reason: 'service_area' };
  }

  return {
    ok: false,
    serviceable: false,
    message: `This store does not deliver to PIN ${pin}`
  };
}

/**
 * Validate coupon without mutating usage (read-only).
 */
async function validateCouponForQuote(code, itemsTotal, customerId = null) {
  if (!code) return { ok: true, discount: 0, coupon: null, removed: false };

  const coupon = await Coupon.findOne({ code: String(code).toUpperCase().trim() });
  if (!coupon || !coupon.isActive) {
    return { ok: false, discount: 0, coupon: null, removed: true, message: 'Coupon is invalid' };
  }
  const now = new Date();
  if (coupon.validFrom && now < coupon.validFrom) {
    return { ok: false, discount: 0, coupon: null, removed: true, message: 'Coupon not yet valid' };
  }
  if (coupon.validTo && now > coupon.validTo) {
    return { ok: false, discount: 0, coupon: null, removed: true, message: 'Coupon expired' };
  }
  if (coupon.minOrderValue && itemsTotal < Number(coupon.minOrderValue)) {
    return {
      ok: false,
      discount: 0,
      coupon: null,
      removed: true,
      message: `Minimum order ₹${coupon.minOrderValue} required for coupon`
    };
  }
  if (coupon.usageLimit > 0 && coupon.usageCount >= coupon.usageLimit) {
    return {
      ok: false,
      discount: 0,
      coupon: null,
      removed: true,
      message: 'Coupon usage limit reached'
    };
  }
  if (customerId && Array.isArray(coupon.usedBy)) {
    const used = coupon.usedBy.some((id) => String(id) === String(customerId));
    if (used) {
      return {
        ok: false,
        discount: 0,
        coupon: null,
        removed: true,
        message: 'You have already used this coupon'
      };
    }
  }

  const discount = computeCouponDiscount(coupon, itemsTotal);
  return {
    ok: true,
    discount,
    coupon: {
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue
    },
    removed: false,
    message: ''
  };
}

/**
 * Atomically consume coupon usage (race-safe).
 */
async function consumeCouponAtomic(code, customerId = null, session = null) {
  if (!code) return { ok: true, skipped: true };
  const now = new Date();
  const filter = {
    code: String(code).toUpperCase().trim(),
    isActive: true,
    $and: [
      { $or: [{ validFrom: null }, { validFrom: { $lte: now } }] },
      { $or: [{ validTo: null }, { validTo: { $gte: now } }] },
      {
        $or: [{ usageLimit: 0 }, { usageLimit: null }, { $expr: { $lt: ['$usageCount', '$usageLimit'] } }]
      }
    ]
  };
  if (customerId) {
    filter.usedBy = { $nin: [customerId] };
  }

  const update = { $inc: { usageCount: 1 } };
  if (customerId) update.$addToSet = { usedBy: customerId };

  const opts = session ? { new: true, session } : { new: true };
  const doc = await Coupon.findOneAndUpdate(filter, update, opts);
  if (!doc) {
    return { ok: false, message: 'Coupon could not be applied (expired, limit, or already used)' };
  }
  return { ok: true, coupon: doc };
}

/**
 * Build authoritative checkout quote from DB.
 * @param {object} input
 * @param {boolean} [input.applyStockCorrection=true] — clamp qtys in response (does not mutate DB)
 */
async function buildCheckoutQuote(input = {}) {
  const {
    storeId,
    items = [],
    orderType = 'delivery',
    pincode = '',
    city = '',
    lat = null,
    lng = null,
    couponCode = '',
    walletUsed = 0,
    customerId = null,
    clientPrices = null // optional map productId -> client unit price for change detection
  } = input;

  const store = await loadStoreOrThrow(storeId);
  const service = await assertStoreServiceable(store, {
    orderType,
    pincode,
    city: city || store.city,
    lat,
    lng
  });
  if (!service.ok) {
    return {
      ok: false,
      statusCode: 400,
      message: service.message,
      serviceable: false,
      lines: [],
      itemsTotal: 0,
      deliveryFee: 0,
      discount: 0,
      walletApplied: 0,
      grandTotal: 0,
      minOrderValue: 0,
      minOrderOk: false,
      remainingForMinOrder: 0,
      priceChanges: [],
      stockCorrections: [],
      coupon: null
    };
  }

  if (!Array.isArray(items) || !items.length) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Cart is empty',
      serviceable: true,
      lines: [],
      itemsTotal: 0,
      deliveryFee: 0,
      discount: 0,
      walletApplied: 0,
      grandTotal: 0,
      minOrderValue: 0,
      minOrderOk: false,
      remainingForMinOrder: 0,
      priceChanges: [],
      stockCorrections: [],
      coupon: null
    };
  }

  const { getOrCreateConfig } = require('../controllers/adminController');
  const cfg = await getOrCreateConfig();
  const rules = cfg.deliveryCharges || [];
  const pin = String(pincode || '').trim();
  const cityKey = String(city || store.city || '').trim();
  const policy = resolveDeliveryPolicy(store, { rules, pincode: pin, city: cityKey });

  const lines = [];
  const priceChanges = [];
  const stockCorrections = [];
  let itemsTotal = 0;
  let blocked = null;

  for (const item of items) {
    const productId = item.productId;
    const requestedQty = Math.max(1, Number(item.quantity) || 1);
    const clientPrice = Number(
      (clientPrices && clientPrices[String(productId)]) ?? item.unitPrice ?? item.price
    );

    if (!productId || !mongoose.isValidObjectId(productId)) {
      lines.push({
        productId,
        name: item.name || item.productName || 'Item',
        ok: false,
        reason: 'invalid_product',
        quantity: 0,
        available: 0
      });
      blocked = blocked || { message: 'Invalid product in cart' };
      continue;
    }

    const product = await Product.findById(productId).select(
      'name isActive approvalStatus status unit'
    );
    if (
      !product ||
      product.isActive === false ||
      product.status === 'inactive' ||
      (product.approvalStatus || 'approved') !== 'approved'
    ) {
      lines.push({
        productId,
        name: item.name || item.productName || String(productId),
        ok: false,
        reason: 'unavailable',
        quantity: 0,
        available: 0,
        unavailable: true
      });
      blocked = blocked || {
        message: `Unavailable: ${item.productName || item.name || productId}`
      };
      continue;
    }

    const pricing = await StoreProductPricing.findOne({ storeId, productId });
    const available = Number(pricing?.stockQuantity) || 0;
    const unitPrice = round2(Number(pricing?.price) || 0);

    if (!pricing || pricing.isAvailable === false || available <= 0 || unitPrice <= 0) {
      lines.push({
        productId,
        name: product.name,
        ok: false,
        reason: available <= 0 ? 'out_of_stock' : 'unavailable',
        quantity: 0,
        available,
        unitPrice,
        unavailable: true,
        previousPrice: Number.isFinite(clientPrice) ? clientPrice : null
      });
      stockCorrections.push({
        productId,
        name: product.name,
        requested: requestedQty,
        available: 0,
        quantity: 0
      });
      blocked = blocked || { message: `Out of stock: ${product.name}` };
      continue;
    }

    const corr = correctQuantity(requestedQty, available);
    if (corr.unavailable || corr.quantity <= 0) {
      lines.push({
        productId,
        name: product.name,
        ok: false,
        reason: 'out_of_stock',
        quantity: 0,
        available,
        unitPrice,
        unavailable: true
      });
      stockCorrections.push({
        productId,
        name: product.name,
        requested: requestedQty,
        available,
        quantity: 0
      });
      blocked = blocked || { message: `Out of stock: ${product.name}` };
      continue;
    }

    if (corr.corrected) {
      stockCorrections.push({
        productId,
        name: product.name,
        requested: requestedQty,
        available,
        quantity: corr.quantity
      });
    }

    const priceChanged =
      Number.isFinite(clientPrice) && clientPrice > 0 && Math.abs(clientPrice - unitPrice) >= 0.01;
    if (priceChanged) {
      priceChanges.push({
        productId,
        name: product.name,
        previousPrice: clientPrice,
        currentPrice: unitPrice
      });
    }

    const lineTotal = round2(unitPrice * corr.quantity);
    itemsTotal = round2(itemsTotal + lineTotal);

    lines.push({
      productId,
      name: product.name,
      unitSpec: item.unitSpec || item.unit || product.unit || '1 Unit',
      ok: true,
      quantity: corr.quantity,
      requestedQuantity: requestedQty,
      quantityCorrected: corr.corrected,
      available,
      unitPrice,
      previousPrice: Number.isFinite(clientPrice) ? clientPrice : unitPrice,
      priceChanged,
      totalPrice: lineTotal
    });
  }

  if (blocked) {
    return {
      ok: false,
      statusCode: 409,
      message: blocked.message,
      serviceable: true,
      lines,
      itemsTotal,
      deliveryFee: 0,
      discount: 0,
      walletApplied: 0,
      grandTotal: 0,
      minOrderValue: policy.minOrderValue || 0,
      minOrderOk: false,
      remainingForMinOrder: 0,
      priceChanges,
      stockCorrections,
      coupon: null,
      store: {
        _id: store._id,
        name: store.name,
        deliveryRadiusKm: store.deliveryRadiusKm,
        pincode: store.pincode
      }
    };
  }

  const deliveryFee =
    orderType === 'pickup'
      ? 0
      : computeDeliveryFee(itemsTotal, store, { rules, pincode: pin, city: cityKey });

  const couponResult = await validateCouponForQuote(couponCode, itemsTotal, customerId);
  const discount = couponResult.ok ? couponResult.discount : 0;

  let walletApplied = Math.max(0, round2(walletUsed));
  if (walletApplied > 0 && customerId) {
    const user = await User.findById(customerId).select('walletBalance');
    const bal = round2(user?.walletBalance || 0);
    walletApplied = Math.min(walletApplied, bal);
  }
  const afterDiscount = Math.max(0, round2(itemsTotal + deliveryFee - discount));
  walletApplied = Math.min(walletApplied, afterDiscount);
  const grandTotal = round2(Math.max(0, afterDiscount - walletApplied));

  const minOrderValue = Number(policy.minOrderValue) || 0;
  const minOrderOk = minOrderValue <= 0 || itemsTotal >= minOrderValue;
  const remainingForMinOrder = minOrderOk ? 0 : round2(minOrderValue - itemsTotal);

  const commissionPct = Number(cfg.sellerCommissionPct ?? 1) / 100;
  const gstPct = Number(cfg.defaultGstPct ?? 0);
  const platformFee = round2(itemsTotal * commissionPct);
  const sellerEarning = round2(itemsTotal - platformFee);
  const gstAmount = round2(itemsTotal * (gstPct / 100));

  let message = '';
  if (!minOrderOk) {
    message = `Minimum order value is ₹${minOrderValue}. Add ₹${remainingForMinOrder} more.`;
  } else if (couponResult.removed) {
    message = couponResult.message || 'Coupon removed';
  } else if (stockCorrections.length) {
    message = 'Cart quantities were adjusted to available stock';
  } else if (priceChanges.length) {
    message = 'Some product prices have changed';
  }

  return {
    ok: minOrderOk,
    quoteOk: minOrderOk,
    statusCode: minOrderOk ? 200 : 400,
    message: minOrderOk
      ? message
      : `Minimum order value is ₹${minOrderValue}. Add ₹${remainingForMinOrder} more.`,
    serviceable: true,
    lines,
    itemsTotal,
    deliveryFee: round2(deliveryFee),
    discount,
    walletApplied,
    grandTotal,
    minOrderValue,
    minOrderOk,
    remainingForMinOrder,
    priceChanges,
    stockCorrections,
    coupon: couponResult.ok
      ? { ...couponResult.coupon, discount, valid: true }
      : couponCode
        ? { code: String(couponCode).toUpperCase(), valid: false, message: couponResult.message, removed: true }
        : null,
    platformFee,
    sellerEarning,
    gstAmount,
    gstPct,
    store: {
      _id: store._id,
      name: store.name,
      deliveryRadiusKm: store.deliveryRadiusKm,
      pincode: store.pincode,
      baseDeliveryFee: store.baseDeliveryFee,
      freeDeliveryAbove: store.freeDeliveryAbove
    },
    policy: {
      charge: policy.charge,
      freeDeliveryAbove: policy.freeDeliveryAbove,
      minOrderValue: policy.minOrderValue,
      fromRule: policy.fromRule
    }
  };
}

/** Fix ok flag: quote is OK when min order met and no blocked lines; coupon removal is soft. */
function finalizeQuoteFlags(quote) {
  if (!quote) return quote;
  const hardFail = quote.lines?.some((l) => !l.ok) || quote.serviceable === false;
  quote.ok = !hardFail && quote.minOrderOk !== false;
  quote.quoteOk = quote.ok;
  return quote;
}

async function quoteCheckout(input) {
  return finalizeQuoteFlags(await buildCheckoutQuote(input));
}

module.exports = {
  round2,
  computeCouponDiscount,
  correctQuantity,
  assertStoreServiceable,
  validateCouponForQuote,
  consumeCouponAtomic,
  buildCheckoutQuote,
  quoteCheckout,
  loadStoreOrThrow
};
