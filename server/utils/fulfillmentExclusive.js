/**
 * One active fulfillment method per order.
 * `deliveryMethod: 'unselected'` is not Japto. Legacy orders may still be `japto`
 * without fulfillmentSelected; those keep existing Delivery rows but do not get new offers.
 */
const Delivery = require('../models/Delivery');
const Order = require('../models/Order');

const OPEN_OFFER = new Set(['offered', 'assigned']);
const LIVE_ASSIGNMENT = new Set([
  'offered',
  'assigned',
  'accepted',
  'reached_pickup',
  'arrived_at_store',
  'picked_up',
  'on_the_way',
  'out_for_delivery',
  'reached_customer',
  'delivered'
]);

function isExplicitJapto(order) {
  return Boolean(
    order &&
      order.orderType !== 'pickup' &&
      order.fulfillmentSelected === true &&
      order.fulfillmentLock === 'japto' &&
      order.deliveryMethod === 'japto'
  );
}

/** New rider offer. Dispatch-ready means the seller marked the order ready after confirming Japto. */
function canCreateRiderOffer(order) {
  if (!isExplicitJapto(order)) return false;
  return order.status === 'ready_for_pickup';
}

function selectionChanged(order, method) {
  if (!order) return true;
  return (
    order.fulfillmentSelected !== true ||
    order.fulfillmentLock !== method ||
    order.deliveryMethod !== method
  );
}

function riderOfferAllowed(order) {
  if (!order) return false;
  if (order.orderType === 'pickup' || order.fulfillmentLock === 'pickup') return false;
  if (order.deliveryMethod === 'seller_own' || order.fulfillmentLock === 'seller_own') return false;
  if (order.deliveryMethod === 'unselected' || !order.deliveryMethod) return false;
  if (['cancelled', 'rejected', 'completed'].includes(order.status)) return false;
  return order.deliveryMethod === 'japto';
}

/**
 * Create or reopen the single Delivery row only when the seller explicitly confirmed Japto
 * and the order is ready for dispatch. Active rows are left unchanged.
 */
const RIDER_SEQUENCE = [
  'offered',
  'accepted',
  'reached_pickup',
  'picked_up',
  'on_the_way',
  'reached_customer',
  'delivered'
];
const ORDER_FORWARD = ['placed', 'accepted', 'packing', 'ready_for_pickup'];

function canonicalDeliveryStatus(status, delivery) {
  if (status === 'assigned') return delivery?.driverId ? 'accepted' : 'offered';
  if (status === 'arrived_at_store') return 'reached_pickup';
  if (status === 'out_for_delivery') return 'on_the_way';
  return status || '';
}

function nextRiderStatus(status, delivery) {
  const canonical = canonicalDeliveryStatus(status, delivery);
  const index = RIDER_SEQUENCE.indexOf(canonical);
  if (index < 0 || index >= RIDER_SEQUENCE.length - 1) return null;
  return RIDER_SEQUENCE[index + 1];
}

function statusesMatching(canonical) {
  if (canonical === 'offered') return ['offered', 'assigned'];
  if (canonical === 'accepted') return ['accepted', 'assigned'];
  if (canonical === 'reached_pickup') return ['reached_pickup', 'arrived_at_store'];
  if (canonical === 'on_the_way') return ['on_the_way', 'out_for_delivery'];
  return [canonical];
}

/**
 * Seller/admin completion. Japto is already OTP-complete. Seller-own and
 * customer pickup do not use the rider OTP path.
 */
function completionBlock(order, delivery) {
  if (!order) return { status: 404, message: 'Order not found' };
  if (order.status === 'completed') return { already: true };
  if (order.status === 'cancelled' || order.status === 'rejected') {
    return { status: 409, message: 'Cannot complete a cancelled order' };
  }
  if (order.orderType === 'pickup' || order.fulfillmentLock === 'pickup') {
    if (order.status !== 'ready_for_pickup') {
      return { status: 409, message: 'Customer pickup is confirmed only when the order is ready' };
    }
    return null;
  }
  if (order.deliveryMethod === 'seller_own' || order.fulfillmentLock === 'seller_own') {
    if (order.status !== 'out_for_delivery') {
      return {
        status: 409,
        message: 'Seller delivery is completed only after it is out for delivery'
      };
    }
    return null;
  }
  if (order.deliveryMethod === 'japto' || order.fulfillmentLock === 'japto') {
    if (!delivery || canonicalDeliveryStatus(delivery.status, delivery) !== 'delivered' || !delivery.otpVerified) {
      return {
        status: 409,
        message: 'Japto delivery requires rider OTP verification before completion.'
      };
    }
    return null;
  }
  return { status: 409, message: 'Choose a delivery method before completing this order' };
}

const TERMINAL_ORDER = new Set(['cancelled', 'rejected', 'completed']);
const PRE_PICKUP = new Set(['offered', 'assigned', 'accepted', 'reached_pickup', 'arrived_at_store']);
const POST_PICKUP = new Set([
  'picked_up',
  'on_the_way',
  'out_for_delivery',
  'reached_customer',
  'delivered'
]);
const RIDER_LOCKED = new Set([
  'accepted',
  'reached_pickup',
  'arrived_at_store',
  'picked_up',
  'on_the_way',
  'out_for_delivery',
  'reached_customer',
  'delivered'
]);

function switchBlockReason(order, delivery, toMethod) {
  if (!order) return { status: 404, message: 'Order not found' };
  if (TERMINAL_ORDER.has(order.status)) {
    return { status: 400, message: 'Cannot change delivery method on a terminal order' };
  }
  if (delivery && RIDER_LOCKED.has(delivery.status)) {
    return {
      status: 409,
      message: 'Delivery method is locked — a rider has accepted or fulfillment has commenced.'
    };
  }
  const fromManual = order.deliveryMethod === 'seller_own' || order.fulfillmentLock === 'seller_own';
  if (toMethod === 'japto' && fromManual && order.status === 'out_for_delivery') {
    return { status: 409, message: 'Manual delivery has already started' };
  }
  return null;
}

/**
 * Cancel an offered/assigned job and bump assignmentVersion.
 * A rider who already accepted makes this return locked — the order method must not change.
 */
async function revokeOpenOffer(orderId) {
  const delivery = await Delivery.findOne({ orderId });
  if (!delivery) return { state: 'none' };
  if (!OPEN_OFFER.has(delivery.status)) {
    if (delivery.status === 'cancelled' || delivery.status === 'rejected') {
      return { state: 'already_revoked', delivery };
    }
    return { state: 'locked', delivery };
  }
  const previousDriverId = delivery.driverId;
  const version = delivery.assignmentVersion ?? 0;
  const revoked = await Delivery.findOneAndUpdate(
    {
      _id: delivery._id,
      status: { $in: ['offered', 'assigned'] },
      ...(version === 0
        ? { $or: [{ assignmentVersion: 0 }, { assignmentVersion: { $exists: false } }] }
        : { assignmentVersion: version })
    },
    {
      $set: {
        status: 'cancelled',
        driverId: null,
        driverName: '',
        driverPhone: '',
        driverVehicle: ''
      },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'cancelled', at: new Date() } }
    },
    { new: true }
  );
  if (!revoked) {
    const latest = await Delivery.findById(delivery._id).lean();
    if (!latest || latest.status === 'cancelled' || latest.status === 'rejected') {
      return { state: 'already_revoked', delivery: latest };
    }
    return { state: 'locked', delivery: latest };
  }
  return { state: 'revoked', delivery: revoked, previousDriverId };
}

/**
 * Revoke a pending Japto offer and tell riders before the order becomes seller_own.
 * Manual → Japto is refused once the seller has marked the order out for delivery
 * or a rider assignment is already live.
 */
async function commitMethodSwitch(order, toMethod, { onRevoked } = {}) {
  if (!selectionChanged(order, toMethod)) return { ok: true, unchanged: true, order };
  const existing = await Delivery.findOne({ orderId: order._id }).lean();
  const blocked = switchBlockReason(order, existing, toMethod);
  if (blocked) return { ok: false, ...blocked };

  const leavingJapto =
    toMethod === 'seller_own' &&
    (order.deliveryMethod === 'japto' ||
      order.fulfillmentLock === 'japto' ||
      order.deliveryMethod === 'unselected' ||
      order.fulfillmentLock === 'none' ||
      !order.fulfillmentLock);

  if (leavingJapto) {
    const revoked = await revokeOpenOffer(order._id);
    if (revoked.state === 'locked' || revoked.state === 'lost') {
      return {
        ok: false,
        status: 409,
        message: 'Delivery method is locked — a rider has accepted or fulfillment has commenced.'
      };
    }
    if (revoked.state === 'revoked' && onRevoked) {
      await onRevoked(revoked);
    }
  }

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status },
    {
      $set: {
        deliveryMethod: toMethod,
        fulfillmentLock: toMethod,
        fulfillmentSelected: true
      },
      $push: {
        fulfillmentHistory: { method: toMethod, at: new Date(), fromStatus: order.status }
      },
      $inc: { fulfillmentEpoch: 1 }
    },
    { new: true }
  );
  if (!updated) {
    return { ok: false, status: 409, message: 'Order status changed concurrently — refresh and retry' };
  }
  return { ok: true, order: updated };
}

async function acceptOfferAtomic({ deliveryId, rider, expectedVersion }) {
  const filter = {
    _id: deliveryId,
    status: 'offered',
    $or: [{ driverId: null }, { driverId: { $exists: false } }]
  };
  if (expectedVersion != null && expectedVersion !== '') {
    filter.assignmentVersion = Number(expectedVersion);
  }
  const accepted = await Delivery.findOneAndUpdate(
    filter,
    {
      $set: {
        driverId: rider._id,
        driverName: rider.name || '',
        driverPhone: rider.phone || '',
        driverVehicle: rider.driverVehicle || '',
        status: 'accepted'
      },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'accepted', at: new Date() } }
    },
    { new: true }
  );
  if (!accepted) {
    const existing = await Delivery.findById(deliveryId).lean();
    if (!existing) return { ok: false, status: 404, message: 'Not found' };
    if (
      expectedVersion != null &&
      expectedVersion !== '' &&
      Number(existing.assignmentVersion || 0) !== Number(expectedVersion)
    ) {
      return { ok: false, status: 409, message: 'Stale assignment version' };
    }
    return { ok: false, status: 409, message: 'Assignment no longer available' };
  }

  const order = await Order.findById(accepted.orderId);
  const ineligible =
    !order ||
    order.orderType === 'pickup' ||
    order.deliveryMethod !== 'japto' ||
    order.fulfillmentLock === 'seller_own' ||
    order.fulfillmentLock === 'pickup' ||
    TERMINAL_ORDER.has(order.status);
  if (ineligible) {
    await Delivery.updateOne(
      { _id: accepted._id, status: 'accepted', driverId: rider._id, assignmentVersion: accepted.assignmentVersion },
      {
        $set: { status: 'cancelled', driverId: null, driverName: '', driverPhone: '', driverVehicle: '' },
        $inc: { assignmentVersion: 1 },
        $push: { statusHistory: { status: 'cancelled', at: new Date() } }
      }
    );
    return { ok: false, status: 409, message: 'This order is not open for Japto rider assignment' };
  }
  if (order.status === 'placed') {
    const moved = await Order.findOneAndUpdate(
      { _id: order._id, status: 'placed' },
      { $set: { status: 'accepted' }, $inc: { fulfillmentEpoch: 1 } },
      { new: true }
    );
    if (moved) return { ok: true, delivery: accepted, order: moved };
  }
  return { ok: true, delivery: accepted, order };
}

async function syncOrderForward(orderId) {
  return Order.findOneAndUpdate(
    { _id: orderId, status: { $in: ORDER_FORWARD } },
    { $set: { status: 'out_for_delivery' }, $inc: { fulfillmentEpoch: 1 } },
    { new: true }
  );
}

async function advanceRiderStatus({ deliveryId, riderId, requestedStatus, expectedVersion }) {
  const current = await Delivery.findById(deliveryId);
  if (!current) return { ok: false, status: 404, message: 'Not found' };
  if (!current.driverId || String(current.driverId) !== String(riderId)) {
    return { ok: false, status: 404, message: 'Not found' };
  }
  const canonical = canonicalDeliveryStatus(current.status, current);
  if (canonical === 'delivered' || current.status === 'delivered') {
    return { ok: false, status: 409, message: 'Delivered orders cannot be reopened' };
  }
  if (canonical === 'cancelled' || current.status === 'cancelled' || current.status === 'rejected') {
    return { ok: false, status: 409, message: 'Cannot update delivery on a terminal order' };
  }
  const order = await Order.findById(current.orderId).lean();
  if (!order) return { ok: false, status: 404, message: 'Order not found' };
  if (order.status === 'cancelled' || order.status === 'rejected') {
    return { ok: false, status: 409, message: 'Cannot update delivery on a terminal order' };
  }
  if (order.status === 'completed') {
    return { ok: false, status: 409, message: 'Delivered orders cannot be reopened' };
  }
  const requested = canonicalDeliveryStatus(requestedStatus, current);
  if (requested === 'delivered') {
    return { ok: false, status: 400, message: 'Use OTP verify to complete delivery' };
  }
  if (!RIDER_SEQUENCE.includes(requested) || requested === 'offered' || requested === 'accepted') {
    return { ok: false, status: 400, message: 'Invalid status' };
  }
  const expected = nextRiderStatus(current.status, current);
  if (requested !== expected) {
    return { ok: false, status: 409, message: `Invalid transition ${canonical} → ${requested}` };
  }
  const filter = {
    _id: deliveryId,
    driverId: riderId,
    status: { $in: statusesMatching(canonical) }
  };
  if (expectedVersion != null && expectedVersion !== '') {
    filter.assignmentVersion = Number(expectedVersion);
  }
  const updated = await Delivery.findOneAndUpdate(
    filter,
    {
      $set: {
        status: requested,
        ...(requested === 'picked_up' ? { pickupConfirmedAt: new Date() } : {})
      },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: requested, at: new Date() } }
    },
    { new: true }
  );
  if (!updated) return { ok: false, status: 409, message: `Invalid transition ${canonical} → ${requested}` };
  let nextOrder = order;
  if (requested === 'picked_up' || requested === 'on_the_way' || requested === 'reached_customer') {
    const moved = await syncOrderForward(order._id);
    if (moved) nextOrder = moved;
  }
  return { ok: true, delivery: updated, order: nextOrder };
}

async function confirmPickupAtomic({ deliveryId, riderId, expectedVersion }) {
  const current = await Delivery.findById(deliveryId);
  if (!current) return { ok: false, status: 404, message: 'Not found' };
  if (!current.driverId || String(current.driverId) !== String(riderId) || current.status === 'cancelled') {
    return { ok: false, status: 409, message: 'Pickup is no longer available' };
  }
  const canonical = canonicalDeliveryStatus(current.status, current);
  if (canonical !== 'reached_pickup') {
    return {
      ok: false,
      status: 409,
      message: `Invalid transition ${canonical} → picked_up`
    };
  }
  const filter = {
    _id: deliveryId,
    driverId: riderId,
    status: { $in: statusesMatching('reached_pickup') }
  };
  if (expectedVersion != null && expectedVersion !== '') {
    filter.assignmentVersion = Number(expectedVersion);
  } else {
    filter.assignmentVersion = current.assignmentVersion || 0;
  }
  const picked = await Delivery.findOneAndUpdate(
    filter,
    {
      $set: { status: 'picked_up', pickupConfirmedAt: new Date() },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'picked_up', at: new Date() } }
    },
    { new: true }
  );
  if (!picked) return { ok: false, status: 409, message: 'Pickup is no longer available' };

  const order = await Order.findById(picked.orderId);
  if (!order || TERMINAL_ORDER.has(order.status)) {
    await Delivery.updateOne(
      { _id: picked._id, driverId: riderId, assignmentVersion: picked.assignmentVersion },
      {
        $set: { status: 'cancelled', driverId: null, driverName: '', driverPhone: '' },
        $inc: { assignmentVersion: 1 },
        $push: { statusHistory: { status: 'cancelled', at: new Date() } }
      }
    );
    return { ok: false, status: 409, message: 'Cannot pickup on a terminal order' };
  }
  const moved = await syncOrderForward(order._id);
  return { ok: true, delivery: picked, order: moved || order };
}

function versionFilter(version) {
  if (version === 0) {
    return { $or: [{ assignmentVersion: 0 }, { assignmentVersion: { $exists: false } }] };
  }
  return { assignmentVersion: version };
}

/**
 * Cancel a pre-pickup offer or assignment and bump assignmentVersion.
 * A pickup that already won returns post_pickup so the order is left unchanged.
 */
async function revokeEligibleAssignment(orderId) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const delivery = await Delivery.findOne({ orderId });
    if (!delivery) return { state: 'none' };
    if (POST_PICKUP.has(delivery.status)) return { state: 'post_pickup', delivery };
    if (delivery.status === 'cancelled' || delivery.status === 'rejected') {
      return {
        state: 'already_revoked',
        delivery,
        previousDriverId: delivery.revokedRiderId || null
      };
    }
    if (!PRE_PICKUP.has(delivery.status)) return { state: 'locked', delivery };
    const previousDriverId = delivery.driverId;
    const version = delivery.assignmentVersion ?? 0;
    const revoked = await Delivery.findOneAndUpdate(
      {
        _id: delivery._id,
        status: { $in: [...PRE_PICKUP] },
        ...versionFilter(version)
      },
      {
        $set: {
          status: 'cancelled',
          driverId: null,
          driverName: '',
          driverPhone: '',
          driverVehicle: '',
          ...(previousDriverId ? { revokedRiderId: previousDriverId } : {})
        },
        $inc: { assignmentVersion: 1 },
        $push: { statusHistory: { status: 'cancelled', at: new Date() } }
      },
      { new: true }
    );
    if (revoked) return { state: 'revoked', delivery: revoked, previousDriverId };
  }
  const latest = await Delivery.findOne({ orderId }).lean();
  if (!latest) return { state: 'none' };
  if (POST_PICKUP.has(latest.status)) return { state: 'post_pickup', delivery: latest };
  if (latest.status === 'cancelled' || latest.status === 'rejected') {
    return { state: 'already_revoked', delivery: latest, previousDriverId: latest.revokedRiderId || null };
  }
  return { state: 'lost', delivery: latest };
}

async function ensureCancellationNotice({ riderId, order, delivery }) {
  if (!riderId || !delivery || !order) return null;
  const RiderNotification = require('../models/RiderNotification');
  const dedupeKey = `cancel:${delivery._id}:${delivery.assignmentVersion}`;
  const existing = await RiderNotification.findOne({ 'meta.dedupeKey': dedupeKey });
  if (existing) return existing;
  try {
    return await RiderNotification.create({
      riderId,
      type: 'cancellation',
      title: 'Delivery cancelled',
      body: `Order ${order.orderNumber} was cancelled`,
      meta: {
        orderId: order._id,
        deliveryId: delivery._id,
        assignmentVersion: delivery.assignmentVersion,
        dedupeKey
      }
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return RiderNotification.findOne({ 'meta.dedupeKey': dedupeKey });
    }
    throw err;
  }
}

const POST_PICKUP_MESSAGE =
  'Cancellation after pickup is not available. No return policy is approved.';

/**
 * Revoke a pre-pickup job, notify that rider once, then cancel and restore stock.
 * Pickup that already happened blocks the order change. Repeating a finished cancel
 * does not restock or notify again.
 */
async function cancelWithFulfillment({
  orderId,
  toStatus = 'cancelled',
  actorType = 'system',
  actorId = null,
  reason = '',
  adminNote = '',
  onRevoked
} = {}) {
  const { cancelOrderAndRestore } = require('./orderCancelService');
  const order = await Order.findById(orderId);
  if (!order) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  if (order.status === 'out_for_delivery') {
    const err = new Error(POST_PICKUP_MESSAGE);
    err.statusCode = 409;
    throw err;
  }

  const delivery = await Delivery.findOne({ orderId: order._id }).lean();
  if (delivery && POST_PICKUP.has(delivery.status)) {
    const err = new Error(POST_PICKUP_MESSAGE);
    err.statusCode = 409;
    throw err;
  }

  if (order.status !== 'cancelled' && order.status !== 'rejected') {
    const revoked = await revokeEligibleAssignment(order._id);
    if (revoked.state === 'post_pickup' || revoked.state === 'locked' || revoked.state === 'lost') {
      const err = new Error(
        revoked.state === 'post_pickup'
          ? POST_PICKUP_MESSAGE
          : 'Delivery changed concurrently — refresh and retry'
      );
      err.statusCode = 409;
      throw err;
    }
    const riderId = revoked.previousDriverId;
    if (riderId && revoked.delivery) {
      await ensureCancellationNotice({ riderId, order, delivery: revoked.delivery });
    }
    if ((revoked.state === 'revoked' || revoked.state === 'already_revoked') && onRevoked) {
      await onRevoked(revoked);
    }
  }

  return cancelOrderAndRestore({
    orderId: order._id,
    toStatus,
    actorType,
    actorId,
    reason,
    adminNote
  });
}

/** After the order is cancelled or rejected, invalidate a pre-pickup assignment only. */
async function sealAssignmentForTerminalOrder(orderId) {
  const order = await Order.findById(orderId).select('status').lean();
  if (!order || !TERMINAL_ORDER.has(order.status) || order.status === 'completed') return null;
  const current = await Delivery.findOne({ orderId });
  if (!current || !PRE_PICKUP.has(current.status)) return current;
  const previousDriverId = current.driverId;
  return Delivery.findOneAndUpdate(
    { _id: current._id, status: { $in: [...PRE_PICKUP] } },
    {
      $set: {
        status: 'cancelled',
        driverId: null,
        driverName: '',
        driverPhone: '',
        driverVehicle: '',
        ...(previousDriverId ? { revokedRiderId: previousDriverId } : {})
      },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'cancelled', at: new Date() } }
    },
    { new: true }
  );
}

async function completeAssignedDelivery({ deliveryId, riderId }) {
  const current = await Delivery.findById(deliveryId);
  if (!current) return { ok: false, status: 404, message: 'Not found' };
  const order = await Order.findById(current.orderId);
  if (!order) return { ok: false, status: 404, message: 'Order not found' };
  if (
    order.status === 'cancelled' ||
    order.status === 'rejected' ||
    current.status === 'cancelled' ||
    current.status === 'rejected'
  ) {
    return { ok: false, status: 409, message: 'Cannot complete a cancelled order' };
  }
  if (!current.driverId || String(current.driverId) !== String(riderId)) {
    return { ok: false, status: 404, message: 'Not found' };
  }
  if (order.orderType === 'pickup' || order.fulfillmentLock === 'pickup' || order.fulfillmentLock === 'seller_own' || order.deliveryMethod === 'seller_own') {
    return { ok: false, status: 409, message: 'This order is not completed by a Japto rider' };
  }
  if (current.status === 'delivered' && current.otpVerified) {
    if (order.status === 'completed' || order.status === 'cancelled' || order.status === 'rejected') {
      return { ok: true, already: true, delivery: current, order };
    }
    const completed = await Order.findOneAndUpdate(
      { _id: order._id, status: { $nin: ['cancelled', 'rejected', 'completed'] } },
      { $set: { status: 'completed' } },
      { new: true }
    );
    if (!completed) {
      const fresh = await Order.findById(order._id);
      if (fresh?.status === 'completed') return { ok: true, already: true, delivery: current, order: fresh };
      return { ok: false, status: 409, message: 'Cannot complete a cancelled order' };
    }
    return { ok: true, delivery: current, order: completed };
  }
  if (current.status === 'delivered' || order.status === 'completed') {
    return { ok: false, status: 409, message: 'Delivered orders cannot be reopened' };
  }
  if (canonicalDeliveryStatus(current.status, current) !== 'reached_customer') {
    return {
      ok: false,
      status: 409,
      message: `Invalid transition ${canonicalDeliveryStatus(current.status, current)} → delivered`
    };
  }

  const delivered = await Delivery.findOneAndUpdate(
    {
      _id: deliveryId,
      driverId: riderId,
      status: 'reached_customer'
    },
    {
      $set: { status: 'delivered', otpVerified: true, otpVerifiedAt: new Date() },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'delivered', at: new Date() } }
    },
    { new: true }
  );
  if (!delivered) return { ok: false, status: 409, message: 'Cannot complete a cancelled order' };

  const completed = await Order.findOneAndUpdate(
    { _id: order._id, status: { $nin: ['cancelled', 'rejected', 'completed'] } },
    { $set: { status: 'completed' } },
    { new: true }
  );
  if (!completed) {
    await Delivery.updateOne(
      { _id: delivered._id, status: 'delivered', assignmentVersion: delivered.assignmentVersion },
      {
        $set: { status: 'cancelled', otpVerified: false, driverId: null, driverName: '', driverPhone: '' },
        $inc: { assignmentVersion: 1 },
        $push: { statusHistory: { status: 'cancelled', at: new Date() } }
      }
    );
    return { ok: false, status: 409, message: 'Cannot complete a cancelled order' };
  }
  return { ok: true, delivery: delivered, order: completed };
}

async function ensureJaptoOffer(order) {
  if (!canCreateRiderOffer(order)) return { created: false, delivery: null };
  const existing = await Delivery.findOne({ orderId: order._id });
  if (existing && LIVE_ASSIGNMENT.has(existing.status)) {
    return { created: false, delivery: existing };
  }
  if (existing) {
    existing.status = 'offered';
    existing.driverId = undefined;
    existing.driverName = '';
    existing.driverPhone = '';
    existing.driverVehicle = '';
    existing.assignmentVersion = (existing.assignmentVersion || 0) + 1;
    existing.statusHistory = [...(existing.statusHistory || []), { status: 'offered', at: new Date() }];
    await existing.save();
    return { created: true, delivery: existing };
  }
  const delivery = await Delivery.create({
    orderId: order._id,
    status: 'offered',
    assignmentVersion: 0,
    deliveryCharge: order.deliveryFee || 0,
    packageCount: order.items?.length || 1,
    statusHistory: [{ status: 'offered', at: new Date() }]
  });
  return { created: true, delivery };
}

module.exports = {
  OPEN_OFFER,
  LIVE_ASSIGNMENT,
  isExplicitJapto,
  canCreateRiderOffer,
  selectionChanged,
  riderOfferAllowed,
  ensureJaptoOffer,
  switchBlockReason,
  revokeOpenOffer,
  commitMethodSwitch,
  RIDER_SEQUENCE,
  canonicalDeliveryStatus,
  nextRiderStatus,
  completionBlock,
  advanceRiderStatus,
  acceptOfferAtomic,
  confirmPickupAtomic,
  sealAssignmentForTerminalOrder,
  revokeEligibleAssignment,
  ensureCancellationNotice,
  cancelWithFulfillment,
  completeAssignedDelivery,
  POST_PICKUP
};
