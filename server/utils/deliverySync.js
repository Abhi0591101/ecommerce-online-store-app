/**
 * Room names, join rules, and stale-event checks for delivery dashboards.
 * No database calls.
 */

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

function orderRoom(orderId) {
  if (!orderId) return '';
  return `order_${orderId}`;
}

function storeRoom(storeId) {
  if (!storeId) return '';
  return `store_${storeId}`;
}

function userRoom(userId) {
  if (!userId) return '';
  return `user_${userId}`;
}

const RIDERS_ROOM = 'riders';
const ADMINS_ROOM = 'admins';

function roomsForOrder(order, extra = {}) {
  if (!order) return [];
  const rooms = [];
  if (order._id) rooms.push(orderRoom(order._id));
  const storeId = order.storeId?._id || order.storeId;
  if (storeId) rooms.push(storeRoom(storeId));
  const customerId = order.customerId?._id || order.customerId;
  if (customerId) rooms.push(userRoom(customerId));
  const driverId = extra.driverId || order.driverId?._id || order.driverId;
  if (driverId && String(driverId) !== String(customerId || '')) rooms.push(userRoom(driverId));
  rooms.push(ADMINS_ROOM);
  return rooms;
}

function emitOrderSync(io, order, event, payload) {
  if (!io || !order) return;
  const body = {
    ...(payload || {}),
    orderId: order._id,
    orderNumber: order.orderNumber,
    fulfillmentEpoch: order.fulfillmentEpoch
  };
  for (const room of roomsForOrder(order, { driverId: payload?.driverId })) {
    io.to(room).emit(event, body);
  }
}

function isStaleSync(local, incoming) {
  if (!local || !incoming) return false;
  const localEpoch = Number(local.fulfillmentEpoch);
  const incomingEpoch = Number(incoming.fulfillmentEpoch);
  if (Number.isFinite(localEpoch) && Number.isFinite(incomingEpoch) && incomingEpoch < localEpoch) {
    return true;
  }
  const localVersion = Number(local.assignment?.assignmentVersion ?? local.assignmentVersion);
  const incomingVersion = Number(incoming.assignment?.assignmentVersion ?? incoming.assignmentVersion);
  const epochMoved = Number.isFinite(incomingEpoch) && Number.isFinite(localEpoch) && incomingEpoch > localEpoch;
  if (
    Number.isFinite(localVersion) &&
    Number.isFinite(incomingVersion) &&
    incomingVersion < localVersion &&
    !epochMoved
  ) {
    return true;
  }
  return false;
}

function canJoinStore(user, store) {
  if (!user || !store) return false;
  if (user.role === 'superadmin') return true;
  return user.role === 'store_owner' && String(store.ownerId) === String(user._id);
}

function canJoinRiders(user) {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  return user.role === 'driver' && user.status === 'approved';
}

function canJoinAdmins(user) {
  return Boolean(user && user.role === 'superadmin');
}

function canJoinOrder({ user, order, delivery, viewTokenOk }) {
  if (!order) return false;
  if (viewTokenOk) return true;
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  const customerId = order.customerId?._id || order.customerId;
  if (user.role === 'customer' && customerId && String(customerId) === String(user._id)) return true;
  const ownerId = order.storeOwnerId || order.storeId?.ownerId;
  if (user.role === 'store_owner' && ownerId && String(ownerId) === String(user._id)) return true;
  if (user.role === 'driver' && delivery?.driverId && String(delivery.driverId) === String(user._id)) {
    return true;
  }
  return false;
}

function assignmentLocked(status) {
  return RIDER_LOCKED.has(status);
}

module.exports = {
  RIDER_LOCKED,
  RIDERS_ROOM,
  ADMINS_ROOM,
  orderRoom,
  storeRoom,
  userRoom,
  roomsForOrder,
  emitOrderSync,
  isStaleSync,
  canJoinStore,
  canJoinRiders,
  canJoinAdmins,
  canJoinOrder,
  assignmentLocked
};
