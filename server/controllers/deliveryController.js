const mongoose = require('mongoose');
const Order = require('../models/Order');
const Delivery = require('../models/Delivery');
const { emitOrderSync } = require('../utils/deliverySync');

const LOCATION_ACTIVE = new Set([
  'accepted',
  'assigned',
  'reached_pickup',
  'arrived_at_store',
  'picked_up',
  'on_the_way',
  'out_for_delivery',
  'reached_customer'
]);

function coordinate(value, min, max) {
  if (typeof value === 'boolean' || value === null || Array.isArray(value)) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

// GET /api/delivery/track/:orderNumber
const trackDelivery = async (req, res, next) => {
  try {
    const { orderNumber } = req.params;

    const order = await Order.findOne({ orderNumber })
      .populate('storeId', 'name photoUrl address pincode city location phone rating');

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const delivery = await Delivery.findOne({ orderId: order._id }).populate(
      'driverId',
      'name phone avatarUrl vehicleType vehicleModel plateNumber'
    );

    if (!delivery) {
      return res.status(404).json({ success: false, message: 'Delivery record not found' });
    }

    const [storeLng, storeLat] = order.storeId?.location?.coordinates || [];
    const driver = delivery.driverId;
    const hasDriver = Boolean(delivery.driverId || String(delivery.driverName || '').trim());
    const vehicleFromUser = driver
      ? [
          driver.vehicleType,
          driver.vehicleModel,
          driver.plateNumber ? `(${driver.plateNumber})` : ''
        ]
          .map((s) => String(s || '').trim())
          .filter(Boolean)
          .join(' ')
      : '';

    // OTP must never be exposed on public tracking
    res.json({
      success: true,
      data: {
        orderNumber: order.orderNumber,
        orderStatus: order.status,
        orderType: order.orderType,
        store: order.storeId
          ? {
              _id: order.storeId._id,
              name: order.storeId.name,
              photoUrl: order.storeId.photoUrl,
              address: order.storeId.address,
              phone: order.storeId.phone,
              lat: storeLat ?? null,
              lng: storeLng ?? null
            }
          : null,
        delivery: {
          _id: delivery._id,
          status: delivery.status,
          hasDriver,
          driverName: delivery.driverName || driver?.name || '',
          driverPhone: delivery.driverPhone || driver?.phone || '',
          driverVehicle: delivery.driverVehicle || vehicleFromUser || '',
          driverAvatar: driver?.avatarUrl || '',
          currentLat: delivery.currentLat ?? null,
          currentLng: delivery.currentLng ?? null,
          etaMins: delivery.etaMins ?? null,
          distanceRemainingKm: delivery.distanceRemainingKm ?? null,
          lastPingAt: delivery.lastPingAt || null
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/delivery/update-location — rider-authenticated only
const updateLocation = async (req, res, next) => {
  try {
    // Rider must be authenticated and own the assignment
    if (!req.user || !req.user.role || !['driver', 'superadmin'].includes(req.user.role)) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const { orderId, orderNumber, lat, lng, etaMins, distanceKm } = req.body;
    const nextLat = coordinate(lat, -90, 90);
    const nextLng = coordinate(lng, -180, 180);
    if (nextLat === null || nextLng === null) {
      return res.status(400).json({ success: false, message: 'lat and lng must be valid coordinates' });
    }
    let nextEta;
    let nextDistance;
    if (etaMins !== undefined) {
      nextEta = coordinate(etaMins, 0, 24 * 60);
      if (nextEta === null) {
        return res.status(400).json({ success: false, message: 'etaMins must be a valid number of minutes' });
      }
    }
    if (distanceKm !== undefined) {
      nextDistance = coordinate(distanceKm, 0, 20000);
      if (nextDistance === null) {
        return res.status(400).json({ success: false, message: 'distanceKm must be a valid distance' });
      }
    }

    let order = null;
    if (orderId && mongoose.isValidObjectId(orderId)) {
      order = await Order.findById(orderId);
    }
    if (!order && orderNumber) {
      order = await Order.findOne({ orderNumber });
    }
    if (!orderId && !orderNumber) {
      return res.status(400).json({ success: false, message: 'orderId or orderNumber is required' });
    }
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    let delivery = await Delivery.findOne({ orderId: order._id });
    if (!delivery) {
      return res.status(404).json({ success: false, message: 'Delivery record not found' });
    }

    if (!delivery.driverId || String(delivery.driverId) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Not your assignment' });
    }
    if (
      !LOCATION_ACTIVE.has(delivery.status) ||
      ['cancelled', 'rejected', 'completed'].includes(order.status)
    ) {
      return res.status(409).json({
        success: false,
        message: 'Location updates are not allowed for this assignment'
      });
    }

    delivery.currentLat = nextLat;
    delivery.currentLng = nextLng;
    if (nextEta !== undefined) delivery.etaMins = nextEta;
    if (nextDistance !== undefined) delivery.distanceRemainingKm = nextDistance;
    delivery.lastPingAt = new Date();
    await delivery.save();

    const locationPayload = {
      orderId: delivery.orderId,
      lat: delivery.currentLat,
      lng: delivery.currentLng,
      etaMins: delivery.etaMins,
      distanceRemainingKm: delivery.distanceRemainingKm,
      status: delivery.status,
      lastPingAt: delivery.lastPingAt
    };

    const io = req.app.get('io');
    if (io) {
      emitOrderSync(io, order, 'delivery:location', locationPayload);
      emitOrderSync(io, order, 'driver:location', locationPayload);
    }

    res.json({
      success: true,
      data: {
        orderId: delivery.orderId,
        currentLat: delivery.currentLat,
        currentLng: delivery.currentLng,
        etaMins: delivery.etaMins,
        distanceRemainingKm: delivery.distanceRemainingKm,
        status: delivery.status,
        lastPingAt: delivery.lastPingAt
      }
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/delivery/verify-otp — rider-authenticated only, idempotent
const verifyOtp = async (req, res, next) => {
  try {
    if (!req.user || !['driver', 'superadmin'].includes(req.user.role)) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const { orderNumber, orderId, otpCode, otp } = req.body;
    const code = otpCode || otp;

    if ((!orderNumber && !orderId) || !code) {
      return res.status(400).json({ success: false, message: 'orderNumber and otpCode are required' });
    }

    let order = null;
    if (orderNumber) order = await Order.findOne({ orderNumber });
    if (!order && orderId) order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const delivery = await Delivery.findOne({ orderId: order._id });
    if (!delivery) {
      return res.status(404).json({ success: false, message: 'Delivery record not found' });
    }

    if (
      order.status === 'cancelled' ||
      order.status === 'rejected' ||
      delivery.status === 'cancelled' ||
      delivery.status === 'rejected'
    ) {
      return res.status(409).json({ success: false, message: 'Cannot complete a cancelled order' });
    }
    if (String(delivery.driverId) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Not your assignment' });
    }

    if (order.otpCode !== String(code)) {
      return res.status(400).json({ success: false, message: 'Invalid OTP' });
    }

    const { completeAssignedDelivery } = require('../utils/fulfillmentExclusive');
    const claimed = await completeAssignedDelivery({
      deliveryId: delivery._id,
      riderId: req.user._id
    });
    if (!claimed.ok) {
      return res.status(claimed.status).json({ success: false, message: claimed.message });
    }
    order = claimed.order;
    delivery.status = claimed.delivery.status;
    delivery.otpVerified = true;
    delivery.otpVerifiedAt = claimed.delivery.otpVerifiedAt;

    const { postDeliveryFinancials } = require('../utils/financialPosting');
    await postDeliveryFinancials({ order, delivery: claimed.delivery });
    if (claimed.already) {
      return res.json({
        success: true,
        message: 'Delivery already completed',
        data: {
          orderNumber: claimed.order.orderNumber,
          status: claimed.order.status,
          deliveryStatus: 'delivered'
        }
      });
    }

    const completedPayload = {
      orderId: order._id,
      orderNumber: order.orderNumber,
      storeId: order.storeId,
      status: order.status,
      deliveryStatus: delivery.status,
      otpVerified: true
    };

    const io = req.app.get('io');
    if (io) {
      emitOrderSync(io, order, 'delivery:completed', completedPayload);
      emitOrderSync(io, order, 'order:completed', completedPayload);
      io.to('riders').emit('delivery:completed', completedPayload);
    }

    res.json({
      success: true,
      message: 'Delivery completed successfully',
      data: {
        orderNumber: order.orderNumber,
        status: order.status,
        deliveryStatus: delivery.status
      }
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { trackDelivery, updateLocation, verifyOtp };
