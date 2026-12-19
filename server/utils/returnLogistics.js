const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Store = require('../models/Store');
const User = require('../models/User');
const ReturnRequest = require('../models/ReturnRequest');
const ReturnLogistics = require('../models/ReturnLogistics');

const METHODS = new Set(['japto', 'seller_own', 'dropoff']);
const OPEN_RETURN = new Set(['approved', 'final_approved']);

function logisticsError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function codesMatch(stored, given) {
  const left = Buffer.from(String(stored || ''));
  const right = Buffer.from(String(given || '').trim());
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function withoutCode(doc) {
  const row = doc?.toObject ? doc.toObject() : { ...doc };
  delete row.handoverCode;
  return row;
}

function pickupCharge(method, value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (method !== 'japto') {
    throw logisticsError(400, 'A return pickup charge can be set only for Japto return pickup');
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) !== amount * 100) {
    throw logisticsError(400, 'Return pickup charge must be a non-negative amount');
  }
  return amount;
}

async function owningSeller(user, orderId) {
  if (!user || user.role !== 'store_owner') {
    throw logisticsError(403, 'Only the owning seller can handle this return');
  }
  const order = await Order.findById(orderId).select('storeId status deliveryFee sellerEarning franchiseCommission').lean();
  if (!order) throw logisticsError(404, 'Order not found');
  const store = await Store.findById(order.storeId).select('ownerId').lean();
  if (!store || String(store.ownerId) !== String(user._id)) {
    throw logisticsError(403, 'Only the owning seller can handle this return');
  }
  return order;
}

async function loadOpenReturn(returnId) {
  if (!mongoose.isValidObjectId(returnId)) throw logisticsError(404, 'Return request not found');
  const row = await ReturnRequest.findById(returnId);
  if (!row) throw logisticsError(404, 'Return request not found');
  if (!OPEN_RETURN.has(row.status)) {
    throw logisticsError(409, 'Return logistics starts only after the return is approved');
  }
  return row;
}

async function selectReturnMethod({ actor, returnId, method, returnPickupCharge, now = new Date() }) {
  if (!METHODS.has(method)) throw logisticsError(400, 'Choose Japto pickup, seller pickup, or store drop-off');
  const charge = pickupCharge(method, returnPickupCharge);
  const request = await loadOpenReturn(returnId);
  await owningSeller(actor, request.orderId);
  const handoverCode = String(crypto.randomInt(1000, 10000));
  const created = {
    returnRequestId: request._id,
    orderId: request.orderId,
    method,
    status: 'selected',
    driverId: null,
    assignmentVersion: 0,
    handoverCode,
    statusHistory: [{ status: 'selected', at: now, actorId: actor._id, actorRole: actor.role }]
  };
  if (charge !== undefined) created.returnPickupCharge = charge;
  try {
    const saved = await ReturnLogistics.create(created);
    return withoutCode(saved);
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await ReturnLogistics.findOne({ returnRequestId: request._id });
    if (!existing || existing.method !== method) {
      throw logisticsError(409, 'A different return method is already selected');
    }
    return withoutCode(existing);
  }
}

async function assignReturnRider({ actor, returnId, driverId, now = new Date() }) {
  const request = await loadOpenReturn(returnId);
  await owningSeller(actor, request.orderId);
  if (!mongoose.isValidObjectId(driverId)) throw logisticsError(400, 'Choose an approved rider');
  const rider = await User.findById(driverId).select('role status name').lean();
  if (!rider || rider.role !== 'driver' || rider.status !== 'approved') {
    throw logisticsError(400, 'Choose an approved rider');
  }
  const logistics = await ReturnLogistics.findOne({ returnRequestId: request._id });
  if (!logistics) throw logisticsError(404, 'Select a return method first');
  if (logistics.method !== 'japto') {
    throw logisticsError(409, 'A rider is assigned only for Japto return pickup');
  }
  const updated = await ReturnLogistics.findOneAndUpdate(
    { _id: logistics._id, method: 'japto', status: 'selected', driverId: null },
    {
      $set: { status: 'assigned', driverId: rider._id },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'assigned', at: now, actorId: actor._id, actorRole: actor.role } }
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw logisticsError(409, 'This return already has a rider');
  return withoutCode(updated);
}

async function verifyReturnHandover({ actor, returnId, code, now = new Date() }) {
  const request = await loadOpenReturn(returnId);
  const logistics = await ReturnLogistics.findOne({ returnRequestId: request._id });
  if (!logistics) throw logisticsError(404, 'Select a return method first');
  if (logistics.method === 'dropoff') {
    throw logisticsError(409, 'Store drop-off is confirmed by the seller');
  }
  if (logistics.method === 'japto') {
    if (!actor || actor.role !== 'driver' || String(logistics.driverId) !== String(actor._id)) {
      throw logisticsError(403, 'Only the assigned rider can confirm this handover');
    }
    if (logistics.status !== 'assigned') {
      throw logisticsError(409, 'This handover is no longer available');
    }
  } else {
    await owningSeller(actor, request.orderId);
    if (logistics.status !== 'selected') {
      throw logisticsError(409, 'This handover is no longer available');
    }
  }
  if (!codesMatch(logistics.handoverCode, code)) {
    throw logisticsError(400, 'Handover code does not match');
  }
  const expected = logistics.method === 'japto' ? 'assigned' : 'selected';
  const filter = { _id: logistics._id, method: logistics.method, status: expected };
  if (logistics.method === 'japto') filter.driverId = actor._id;
  const updated = await ReturnLogistics.findOneAndUpdate(
    filter,
    {
      $set: { status: 'handed_over', handoverVerifiedAt: now },
      $push: { statusHistory: { status: 'handed_over', at: now, actorId: actor._id, actorRole: actor.role } }
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw logisticsError(409, 'This handover is no longer available');
  return withoutCode(updated);
}

async function confirmReturnReceipt({ actor, returnId, code, now = new Date() }) {
  const request = await loadOpenReturn(returnId);
  await owningSeller(actor, request.orderId);
  const logistics = await ReturnLogistics.findOne({ returnRequestId: request._id });
  if (!logistics) throw logisticsError(404, 'Select a return method first');
  if (logistics.method === 'dropoff') {
    if (logistics.status !== 'selected') throw logisticsError(409, 'This return is already received');
    if (!codesMatch(logistics.handoverCode, code)) {
      throw logisticsError(400, 'Handover code does not match');
    }
  } else if (logistics.status !== 'handed_over') {
    throw logisticsError(409, 'The return has not been handed over');
  }
  const filter = {
    _id: logistics._id,
    status: logistics.method === 'dropoff' ? 'selected' : 'handed_over'
  };
  const updated = await ReturnLogistics.findOneAndUpdate(
    filter,
    {
      $set: { status: 'received', receivedAt: now, receivedBy: actor._id },
      $push: { statusHistory: { status: 'received', at: now, actorId: actor._id, actorRole: actor.role } }
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw logisticsError(409, 'This return is already received');
  return withoutCode(updated);
}

async function customerLogistics(customer, returnId) {
  if (!customer || customer.role !== 'customer') {
    throw logisticsError(403, 'Only the customer can view this handover code');
  }
  if (!mongoose.isValidObjectId(returnId)) throw logisticsError(404, 'Return request not found');
  const request = await ReturnRequest.findById(returnId).select('customerId').lean();
  if (!request || String(request.customerId) !== String(customer._id)) {
    throw logisticsError(404, 'Return request not found');
  }
  const logistics = await ReturnLogistics.findOne({ returnRequestId: request._id }).lean();
  if (!logistics) throw logisticsError(404, 'Return logistics has not started');
  return logistics;
}

async function sellerLogistics(seller, returnId) {
  if (!mongoose.isValidObjectId(returnId)) throw logisticsError(404, 'Return request not found');
  const request = await ReturnRequest.findById(returnId).select('orderId').lean();
  if (!request) throw logisticsError(404, 'Return request not found');
  await owningSeller(seller, request.orderId);
  const logistics = await ReturnLogistics.findOne({ returnRequestId: request._id }).lean();
  if (!logistics) throw logisticsError(404, 'Return logistics has not started');
  return withoutCode(logistics);
}

module.exports = {
  selectReturnMethod,
  assignReturnRider,
  verifyReturnHandover,
  confirmReturnReceipt,
  customerLogistics,
  sellerLogistics
};
