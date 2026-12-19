/**
 * DM-004 / DM-006 / DM-007 — simultaneous HTTP switch and accept.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { JWT_SECRET } = require('../middleware/auth');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

function tokenFor(user) {
  return jwt.sign(
    { id: user._id, role: user.role, phone: user.phone, name: user.name },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function request(port, method, path, token, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode, body: json });
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function post(port, path, token, body) {
  return request(port, 'POST', path, token, body);
}

function patch(port, path, token, body) {
  return request(port, 'PATCH', path, token, body);
}

describe('fulfillment switch and accept races', { concurrency: false }, () => {
  let connected = false;
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let Delivery;
  let RiderNotification;
  const created = { users: [], stores: [], orders: [] };

  before(async () => {
    try {
      await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
      connected = true;
      User = require('../models/User');
      Store = require('../models/Store');
      Order = require('../models/Order');
      Delivery = require('../models/Delivery');
      RiderNotification = require('../models/RiderNotification');
      const app = express();
      app.use(express.json());
      app.use('/api/orders', require('../routes/orderRoutes'));
      app.use('/api/delivery-boy', require('../routes/deliveryBoyRoutes'));
      app.use((err, req, res, next) => {
        res.status(err.statusCode || 500).json({ success: false, message: err.message });
      });
      await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          port = server.address().port;
          resolve();
        });
      });
    } catch (err) {
      console.warn('[fulfillment-race] skipped:', err.message);
    }
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (!connected) return;
    const orders = created.orders;
    const StoreProductPricing = require('../models/StoreProductPricing');
    const InventoryLedger = require('../models/InventoryLedger');
    await StoreProductPricing.deleteMany({ storeId: { $in: created.stores } });
    await InventoryLedger.deleteMany({ referenceId: { $in: orders.map(String) } });
    await Delivery.deleteMany({ orderId: { $in: orders } });
    await RiderNotification.deleteMany({ 'meta.orderId': { $in: orders } });
    await Order.deleteMany({ _id: { $in: orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function fixture(tag) {
    const seller = await User.create({
      name: `Race Seller ${tag}`,
      phone: `7${Date.now().toString().slice(-8)}${tag}`,
      role: 'store_owner'
    });
    const riderA = await User.create({
      name: `Race A ${tag}`,
      phone: `6${Date.now().toString().slice(-8)}${tag}`,
      role: 'driver',
      status: 'approved'
    });
    const riderB = await User.create({
      name: `Race B ${tag}`,
      phone: `5${Date.now().toString().slice(-8)}${tag}`,
      role: 'driver',
      status: 'approved'
    });
    created.users.push(seller._id, riderA._id, riderB._id);
    const store = await Store.create({
      name: `Race Store ${tag}`,
      ownerId: seller._id,
      phone: '7000000099',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    return { seller, riderA, riderB, store };
  }

  function orderBody(storeId, extra) {
    return {
      orderNumber: `ORD-RC${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 9)}`,
      storeId,
      orderType: 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000088',
      deliveryAddress: 'Home',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Rice',
          unitSpec: '1kg',
          quantity: 1,
          unitPrice: 40,
          totalPrice: 40
        }
      ],
      itemsTotal: 40,
      grandTotal: 40,
      status: 'ready_for_pickup',
      otpCode: '9090',
      deliveryMethod: 'japto',
      fulfillmentSelected: true,
      fulfillmentLock: 'japto',
      ...extra
    };
  }

  it('lets only one rider accept and rejects a stale version', async () => {
    if (!connected) return;
    const fx = await fixture('a');
    const order = await Order.create(orderBody(fx.store._id));
    created.orders.push(order._id);
    const job = await Delivery.create({ orderId: order._id, status: 'offered', assignmentVersion: 0 });
    const [first, second] = await Promise.all([
      post(port, `/api/delivery-boy/deliveries/${job._id}/accept`, tokenFor(fx.riderA), { assignmentVersion: 0 }),
      post(port, `/api/delivery-boy/deliveries/${job._id}/accept`, tokenFor(fx.riderB), { assignmentVersion: 0 })
    ]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const saved = await Delivery.findById(job._id);
    assert.equal(saved.status, 'accepted');
    assert.equal([String(fx.riderA._id), String(fx.riderB._id)].includes(String(saved.driverId)), true);

    const stale = await post(
      port,
      `/api/delivery-boy/deliveries/${job._id}/accept`,
      tokenFor(fx.riderB),
      { assignmentVersion: 0 }
    );
    assert.equal(stale.status, 409);
  });

  it('switches Japto to manual only while the offer is pending, and blocks a live rider', async () => {
    if (!connected) return;
    const fx = await fixture('b');
    const pending = await Order.create(orderBody(fx.store._id));
    created.orders.push(pending._id);
    const pendingJob = await Delivery.create({
      orderId: pending._id,
      status: 'offered',
      assignmentVersion: 0,
      driverId: fx.riderA._id
    });
    const switched = await patch(
      port,
      `/api/orders/${pending._id}/status`,
      tokenFor(fx.seller),
      { status: 'ready_for_pickup', deliveryMethod: 'seller_own' }
    );
    assert.equal(switched.status, 200);
    assert.equal(switched.body.data.deliveryMethod, 'seller_own');
    const pendingAfter = await Delivery.findById(pendingJob._id);
    assert.equal(pendingAfter.status, 'cancelled');
    assert.ok(pendingAfter.assignmentVersion >= 1);
    const note = await RiderNotification.findOne({ riderId: fx.riderA._id, type: 'cancellation' });
    assert.ok(note);

    const live = await Order.create(orderBody(fx.store._id));
    created.orders.push(live._id);
    const liveJob = await Delivery.create({
      orderId: live._id,
      status: 'accepted',
      assignmentVersion: 1,
      driverId: fx.riderA._id
    });
    const blocked = await patch(
      port,
      `/api/orders/${live._id}/status`,
      tokenFor(fx.seller),
      { status: 'ready_for_pickup', deliveryMethod: 'seller_own' }
    );
    assert.equal(blocked.status, 409);
    assert.equal((await Order.findById(live._id)).deliveryMethod, 'japto');
    assert.equal((await Delivery.findById(liveJob._id)).status, 'accepted');

    const manual = await Order.create(
      orderBody(fx.store._id, {
        deliveryMethod: 'seller_own',
        fulfillmentLock: 'seller_own',
        status: 'out_for_delivery'
      })
    );
    created.orders.push(manual._id);
    const back = await patch(
      port,
      `/api/orders/${manual._id}/status`,
      tokenFor(fx.seller),
      { status: 'out_for_delivery', deliveryMethod: 'japto' }
    );
    assert.equal(back.status, 409);
    assert.equal((await Order.findById(manual._id)).fulfillmentLock, 'seller_own');
  });

  it('keeps switch-versus-accept races in one consistent state', async () => {
    if (!connected) return;
    const fx = await fixture('c');
    for (let i = 0; i < 8; i += 1) {
      const order = await Order.create(orderBody(fx.store._id));
      created.orders.push(order._id);
      const job = await Delivery.create({ orderId: order._id, status: 'offered', assignmentVersion: 0 });
      await Promise.all([
        patch(port, `/api/orders/${order._id}/status`, tokenFor(fx.seller), {
          status: 'ready_for_pickup',
          deliveryMethod: 'seller_own'
        }),
        post(port, `/api/delivery-boy/deliveries/${job._id}/accept`, tokenFor(fx.riderA), {
          assignmentVersion: 0
        })
      ]);
      const savedOrder = await Order.findById(order._id).lean();
      const savedJob = await Delivery.findById(job._id).lean();
      const manual = savedOrder.deliveryMethod === 'seller_own';
      const accepted = savedJob.status === 'accepted' && savedJob.driverId;
      if (manual) {
        assert.notEqual(savedJob.status, 'accepted');
        assert.equal(savedJob.status, 'cancelled');
      } else if (accepted) {
        assert.equal(savedOrder.deliveryMethod, 'japto');
      } else {
        assert.fail(`inconsistent race result ${savedOrder.deliveryMethod} / ${savedJob.status}`);
      }
    }
  });

  it('rejects pickup after the order is cancelled', async () => {
    if (!connected) return;
    const fx = await fixture('d');
    const order = await Order.create(orderBody(fx.store._id, { status: 'accepted' }));
    created.orders.push(order._id);
    const job = await Delivery.create({
      orderId: order._id,
      status: 'accepted',
      assignmentVersion: 1,
      driverId: fx.riderA._id
    });
    const cancelled = await patch(
      port,
      `/api/orders/${order._id}/status`,
      tokenFor(fx.seller),
      { status: 'cancelled' }
    );
    assert.equal(cancelled.status, 200);
    const pickup = await post(
      port,
      `/api/delivery-boy/deliveries/${job._id}/pickup`,
      tokenFor(fx.riderA),
      { assignmentVersion: 1 }
    );
    assert.equal(pickup.status, 409);
    assert.notEqual((await Delivery.findById(job._id)).status, 'picked_up');
  });

  it('keeps cancel-versus-accept in one state and notifies once', async () => {
    if (!connected) return;
    const fx = await fixture('e');
    for (let i = 0; i < 8; i += 1) {
      const order = await Order.create(orderBody(fx.store._id));
      created.orders.push(order._id);
      const job = await Delivery.create({
        orderId: order._id,
        status: 'offered',
        assignmentVersion: 0,
        driverId: fx.riderA._id
      });
      const [cancelled, accepted] = await Promise.all([
        patch(port, `/api/orders/${order._id}/status`, tokenFor(fx.seller), { status: 'cancelled' }),
        post(port, `/api/delivery-boy/deliveries/${job._id}/accept`, tokenFor(fx.riderA), {
          assignmentVersion: 0
        })
      ]);
      const savedOrder = await Order.findById(order._id).lean();
      const savedJob = await Delivery.findById(job._id).lean();
      assert.equal(savedOrder.status, 'cancelled');
      assert.equal(savedJob.status, 'cancelled');
      assert.equal(savedJob.driverId, null);
      assert.ok(savedJob.assignmentVersion >= 1);
      assert.equal(cancelled.status, 200);
      assert.ok([200, 409].includes(accepted.status));
      const notes = await RiderNotification.countDocuments({
        riderId: fx.riderA._id,
        type: 'cancellation',
        'meta.orderId': order._id
      });
      assert.equal(notes, 1);
      const again = await patch(port, `/api/orders/${order._id}/status`, tokenFor(fx.seller), {
        status: 'cancelled'
      });
      assert.equal(again.status, 200);
      const notesAfter = await RiderNotification.countDocuments({
        riderId: fx.riderA._id,
        type: 'cancellation',
        'meta.orderId': order._id
      });
      assert.equal(notesAfter, 1);
    }
  });

  it('keeps cancel-versus-pickup exclusive and blocks post-pickup cancel', async () => {
    if (!connected) return;
    const fx = await fixture('f');
    const StoreProductPricing = require('../models/StoreProductPricing');
    for (let i = 0; i < 8; i += 1) {
      const productId = new mongoose.Types.ObjectId();
      await StoreProductPricing.create({
        storeId: fx.store._id,
        productId,
        price: 40,
        stockQuantity: 2
      });
      const order = await Order.create(
        orderBody(fx.store._id, {
          status: 'accepted',
          items: [
            {
              productId,
              productName: 'Rice',
              unitSpec: '1kg',
              quantity: 1,
              unitPrice: 40,
              totalPrice: 40
            }
          ]
        })
      );
      created.orders.push(order._id);
      const job = await Delivery.create({
        orderId: order._id,
        status: 'reached_pickup',
        assignmentVersion: 1,
        driverId: fx.riderA._id
      });
      const [cancelled, pickup] = await Promise.all([
        patch(port, `/api/orders/${order._id}/status`, tokenFor(fx.seller), { status: 'cancelled' }),
        post(port, `/api/delivery-boy/deliveries/${job._id}/pickup`, tokenFor(fx.riderA), {
          assignmentVersion: 1
        })
      ]);
      const savedOrder = await Order.findById(order._id).lean();
      const savedJob = await Delivery.findById(job._id).lean();
      const stock = await StoreProductPricing.findOne({ storeId: fx.store._id, productId }).lean();
      const cancelWon = savedOrder.status === 'cancelled';
      const pickupWon = savedJob.status === 'picked_up';
      assert.equal(cancelWon && pickupWon, false);
      if (cancelWon) {
        assert.equal(savedJob.status, 'cancelled');
        assert.equal(pickup.status, 409);
        assert.equal(cancelled.status, 200);
        assert.equal(savedOrder.inventoryRestoreStatus, 'restored');
        assert.equal(stock.stockQuantity, 3);
      } else {
        assert.equal(savedOrder.status, 'out_for_delivery');
        assert.equal(pickup.status, 200);
        assert.equal(cancelled.status, 409);
        assert.equal(savedOrder.inventoryRestoreStatus, 'none');
        assert.equal(stock.stockQuantity, 2);
      }
      const repeat = await patch(port, `/api/orders/${order._id}/status`, tokenFor(fx.seller), {
        status: 'cancelled'
      });
      const after = await Order.findById(order._id).lean();
      const stockAfter = await StoreProductPricing.findOne({
        storeId: fx.store._id,
        productId
      }).lean();
      if (cancelWon) {
        assert.equal(repeat.status, 200);
        assert.equal(after.inventoryRestoreStatus, 'restored');
        assert.equal(stockAfter.stockQuantity, 3);
      } else {
        assert.equal(repeat.status, 409);
        assert.equal(after.status, 'out_for_delivery');
        assert.equal(stockAfter.stockQuantity, 2);
      }
    }

    const shipped = await Order.create(orderBody(fx.store._id, { status: 'ready_for_pickup' }));
    created.orders.push(shipped._id);
    const shippedJob = await Delivery.create({
      orderId: shipped._id,
      status: 'picked_up',
      assignmentVersion: 2,
      driverId: fx.riderA._id
    });
    const blocked = await patch(port, `/api/orders/${shipped._id}/status`, tokenFor(fx.seller), {
      status: 'cancelled'
    });
    assert.equal(blocked.status, 409);
    assert.equal((await Order.findById(shipped._id)).status, 'ready_for_pickup');
    assert.equal((await Delivery.findById(shippedJob._id)).status, 'picked_up');

    const cancelled = await Order.create(orderBody(fx.store._id, { status: 'accepted' }));
    created.orders.push(cancelled._id);
    const cancelledJob = await Delivery.create({
      orderId: cancelled._id,
      status: 'accepted',
      assignmentVersion: 1,
      driverId: fx.riderA._id
    });
    const ok = await patch(port, `/api/orders/${cancelled._id}/status`, tokenFor(fx.seller), {
      status: 'cancelled'
    });
    assert.equal(ok.status, 200);
    const lateAccept = await post(
      port,
      `/api/delivery-boy/deliveries/${cancelledJob._id}/accept`,
      tokenFor(fx.riderB),
      {}
    );
    const latePickup = await post(
      port,
      `/api/delivery-boy/deliveries/${cancelledJob._id}/pickup`,
      tokenFor(fx.riderA),
      {}
    );
    const lateComplete = await post(
      port,
      `/api/delivery-boy/deliveries/${cancelledJob._id}/verify-otp`,
      tokenFor(fx.riderA),
      { otp: '9090' }
    );
    assert.equal(lateAccept.status, 409);
    assert.equal(latePickup.status, 409);
    assert.equal(lateComplete.status, 409);
    assert.equal((await Order.findById(cancelled._id)).status, 'cancelled');
    assert.notEqual((await Delivery.findById(cancelledJob._id)).status, 'delivered');
  });
});
