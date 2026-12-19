/**
 * Authorized realtime rooms:
 *  - store_{storeId}  seller who owns the store, or superadmin
 *  - order_{orderId}  customer, owning seller, assigned rider, superadmin, or a valid view token
 *  - user_{userId}    joined automatically for the authenticated user
 *  - riders           approved drivers or superadmin
 *  - admins           superadmin
 */
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Order = require('../models/Order');
const Store = require('../models/Store');
const Delivery = require('../models/Delivery');
const { JWT_SECRET } = require('../middleware/auth');
const { viewTokenMatches } = require('../utils/orderAccess');
const {
  orderRoom,
  storeRoom,
  userRoom,
  RIDERS_ROOM,
  ADMINS_ROOM,
  canJoinStore,
  canJoinRiders,
  canJoinAdmins,
  canJoinOrder
} = require('../utils/deliverySync');

async function loadSocketUser(socket) {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token || '';
  if (!token) return null;
  const decoded = jwt.verify(token, JWT_SECRET);
  const user = await User.findById(decoded.id).select('-password');
  if (!user || user.status === 'suspended') {
    const err = new Error('unauthorized');
    err.data = { status: 401 };
    throw err;
  }
  return user;
}

async function findOrder(orderId) {
  if (!orderId) return null;
  let order = null;
  if (String(orderId).match(/^[a-f0-9]{24}$/i)) {
    order = await Order.findById(orderId).select('customerId storeId viewTokenHash orderNumber').lean();
  }
  if (!order) {
    order = await Order.findOne({ orderNumber: String(orderId) })
      .select('customerId storeId viewTokenHash orderNumber')
      .lean();
  }
  return order;
}

const setupTrackingSocket = (io) => {
  io.use(async (socket, next) => {
    try {
      socket.data.user = await loadSocketUser(socket);
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    if (user?._id) socket.join(userRoom(user._id));

    socket.on('join:store', async (storeId) => {
      if (!storeId) return;
      const store = await Store.findById(storeId).select('ownerId').lean();
      if (!canJoinStore(user, store)) return;
      socket.join(storeRoom(storeId));
    });

    socket.on('join:stores', async (storeIds = []) => {
      for (const id of Array.isArray(storeIds) ? storeIds : []) {
        if (!id) continue;
        const store = await Store.findById(id).select('ownerId').lean();
        if (canJoinStore(user, store)) socket.join(storeRoom(id));
      }
    });

    socket.on('join:order', async (payload) => {
      const orderId = typeof payload === 'string' ? payload : payload?.orderId;
      const viewToken = typeof payload === 'object' ? payload?.viewToken : '';
      const order = await findOrder(orderId);
      if (!order) return;
      const delivery = await Delivery.findOne({ orderId: order._id }).select('driverId').lean();
      let storeOwnerId = null;
      if (order.storeId) {
        const store = await Store.findById(order.storeId).select('ownerId').lean();
        storeOwnerId = store?.ownerId;
      }
      const allowed = canJoinOrder({
        user,
        order: { ...order, storeOwnerId },
        delivery,
        viewTokenOk: Boolean(viewToken && viewTokenMatches(order.viewTokenHash, viewToken))
      });
      if (!allowed) return;
      socket.join(orderRoom(order._id));
    });

    socket.on('leave:order', async (payload) => {
      const orderId = typeof payload === 'string' ? payload : payload?.orderId;
      const order = await findOrder(orderId);
      if (order) socket.leave(orderRoom(order._id));
    });

    socket.on('join:riders', () => {
      if (canJoinRiders(user)) socket.join(RIDERS_ROOM);
    });

    socket.on('leave:riders', () => {
      socket.leave(RIDERS_ROOM);
    });

    socket.on('rider:duty', ({ onDuty } = {}) => {
      if (!canJoinRiders(user)) return;
      if (onDuty) socket.join(RIDERS_ROOM);
      else socket.leave(RIDERS_ROOM);
    });

    socket.on('join:admins', () => {
      if (canJoinAdmins(user)) socket.join(ADMINS_ROOM);
    });
  });
};

module.exports = setupTrackingSocket;
