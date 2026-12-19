/**
 * Read-only delivery consistency diagnostic.
 * Builds findings and a dry-run repair plan. It does not write.
 */

const ACTIVE_DELIVERY = new Set([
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

const KNOWN_DELIVERY_STATUS = new Set([...ACTIVE_DELIVERY, 'rejected', 'cancelled']);
const KNOWN_ORDER_STATUS = new Set([
  'placed',
  'accepted',
  'packing',
  'out_for_delivery',
  'ready_for_pickup',
  'completed',
  'cancelled',
  'rejected'
]);
const NEEDS_DRIVER = new Set([
  'accepted',
  'reached_pickup',
  'arrived_at_store',
  'picked_up',
  'on_the_way',
  'out_for_delivery',
  'reached_customer',
  'delivered'
]);

function idOf(value) {
  if (!value) return '';
  return String(value._id || value);
}

function isPickup(order) {
  return order.orderType === 'pickup' || order.fulfillmentLock === 'pickup';
}

function isSellerOwn(order) {
  return order.deliveryMethod === 'seller_own' || order.fulfillmentLock === 'seller_own';
}

function plan(finding, proposed) {
  return {
    finding: finding.code,
    orderId: finding.orderId || null,
    deliveryId: finding.deliveryId || null,
    proposed,
    applied: false
  };
}

function conflictingAssignment(order, delivery) {
  if (!order || !ACTIVE_DELIVERY.has(delivery.status)) return '';
  if (isPickup(order)) return 'pickup order still has an active rider assignment';
  if (isSellerOwn(order)) return 'seller-own order still has an active rider assignment';
  if (order.status === 'cancelled' || order.status === 'rejected') {
    return 'cancelled order still has an active rider assignment';
  }
  if (order.status === 'completed') {
    if (isPickup(order) || isSellerOwn(order) || delivery.status !== 'delivered') {
      return 'completed order still has an active rider assignment';
    }
  }
  return '';
}

function buildDeliveryDiagnostic({ orders = [], deliveries = [], users = [], stores = [], financialPostings = [] } = {}) {
  const findings = [];
  const ordersById = new Map(orders.map((order) => [idOf(order), order]));
  const usersById = new Map(users.map((user) => [idOf(user), user]));
  const storesById = new Map(stores.map((store) => [idOf(store), store]));

  for (const delivery of deliveries) {
    const order = ordersById.get(idOf(delivery.orderId));
    if (!order) {
      findings.push({
        code: 'orphan_delivery',
        deliveryId: idOf(delivery),
        orderId: idOf(delivery.orderId),
        status: delivery.status || '',
        detail: 'Delivery has no matching order'
      });
    }
    if (!KNOWN_DELIVERY_STATUS.has(delivery.status)) {
      findings.push({
        code: 'invalid_delivery_status',
        deliveryId: idOf(delivery),
        orderId: idOf(delivery.orderId),
        status: delivery.status || '',
        detail: 'Delivery status is not a known value'
      });
    }
    if (NEEDS_DRIVER.has(delivery.status) && !delivery.driverId) {
      findings.push({
        code: 'invalid_assignment_owner',
        deliveryId: idOf(delivery),
        orderId: idOf(delivery.orderId),
        status: delivery.status,
        detail: 'Active rider status has no driver'
      });
    }
    if (delivery.driverId) {
      const driver = usersById.get(idOf(delivery.driverId));
      if (!driver) {
        findings.push({
          code: 'invalid_assignment_owner',
          deliveryId: idOf(delivery),
          orderId: idOf(delivery.orderId),
          driverId: idOf(delivery.driverId),
          detail: 'Assigned driver does not exist'
        });
      } else if (driver.role !== 'driver') {
        findings.push({
          code: 'invalid_assignment_owner',
          deliveryId: idOf(delivery),
          orderId: idOf(delivery.orderId),
          driverId: idOf(delivery.driverId),
          detail: `Assigned user role is ${driver.role || 'empty'}`
        });
      }
    }
    if (order) {
      const why = conflictingAssignment(order, delivery);
      if (why) {
        findings.push({
          code: 'conflicting_active_assignment',
          deliveryId: idOf(delivery),
          orderId: idOf(order),
          orderNumber: order.orderNumber || '',
          status: delivery.status,
          orderStatus: order.status,
          deliveryMethod: order.deliveryMethod || '',
          detail: why
        });
      }
    }
  }

  for (const order of orders) {
    if (!KNOWN_ORDER_STATUS.has(order.status)) {
      findings.push({
        code: 'invalid_order_status',
        orderId: idOf(order),
        orderNumber: order.orderNumber || '',
        status: order.status || '',
        detail: 'Order status is not a known value'
      });
    }
    const storeId = idOf(order.storeId);
    if (!storeId || !storesById.has(storeId)) {
      findings.push({
        code: 'invalid_store_owner',
        orderId: idOf(order),
        orderNumber: order.orderNumber || '',
        storeId,
        detail: 'Order store is missing'
      });
    } else if (!storesById.get(storeId).ownerId) {
      findings.push({
        code: 'invalid_store_owner',
        orderId: idOf(order),
        orderNumber: order.orderNumber || '',
        storeId,
        detail: 'Store has no owner'
      });
    }
    const lock = order.fulfillmentLock;
    const method = order.deliveryMethod;
    if (order.fulfillmentSelected && lock && lock !== 'none' && method && method !== 'unselected' && lock !== 'pickup' && lock !== method) {
      findings.push({
        code: 'invalid_fulfillment_state',
        orderId: idOf(order),
        orderNumber: order.orderNumber || '',
        detail: `fulfillmentLock ${lock} does not match deliveryMethod ${method}`
      });
    }
    if (order.deliveryMethod === 'japto' && order.fulfillmentSelected !== true) {
      findings.push({
        code: 'legacy_default_japto',
        orderId: idOf(order),
        orderNumber: order.orderNumber || '',
        status: order.status,
        detail: 'deliveryMethod is japto without an explicit fulfillment confirmation'
      });
    }
  }

  const byKey = new Map();
  const byKind = new Map();
  for (const posting of financialPostings) {
    const key = String(posting.idempotencyKey || '');
    if (key) {
      const group = byKey.get(key) || [];
      group.push(idOf(posting));
      byKey.set(key, group);
    }
    const kindKey = `${posting.kind || ''}:${idOf(posting.orderId)}`;
    const kindGroup = byKind.get(kindKey) || [];
    kindGroup.push(idOf(posting));
    byKind.set(kindKey, kindGroup);
  }
  for (const [key, ids] of byKey) {
    if (ids.length < 2) continue;
    findings.push({
      code: 'duplicate_financial_posting',
      idempotencyKey: key,
      postingIds: ids,
      detail: 'More than one financial posting uses this idempotency key'
    });
  }
  for (const [kindKey, ids] of byKind) {
    if (ids.length < 2) continue;
    const [kind, orderId] = kindKey.split(':');
    findings.push({
      code: 'duplicate_financial_posting',
      orderId,
      kind,
      postingIds: ids,
      detail: 'More than one financial posting of this kind exists for the order'
    });
  }

  const repairPlan = findings.map((finding) => {
    if (finding.code === 'conflicting_active_assignment') {
      return plan(finding, 'After approval, cancel only this active assignment and notify the rider once. Do not refund or restock from this plan.');
    }
    if (finding.code === 'orphan_delivery') {
      return plan(finding, 'After approval, review the delivery row. Do not delete it automatically.');
    }
    if (finding.code === 'legacy_default_japto') {
      return plan(finding, 'Leave the order unchanged until someone confirms Japto or seller delivery. Do not create or cancel an offer from this plan.');
    }
    if (finding.code === 'duplicate_financial_posting') {
      return plan(finding, 'Export the duplicate rows and resolve them manually. Do not delete a financial posting from this plan.');
    }
    return plan(finding, 'Review the row manually. This diagnostic does not change status, ownership, or payment.');
  });

  const counts = {};
  for (const finding of findings) counts[finding.code] = (counts[finding.code] || 0) + 1;

  return {
    writes: false,
    findingCount: findings.length,
    counts,
    findings,
    repairPlan
  };
}

async function loadDeliveryDiagnostic() {
  const Order = require('../models/Order');
  const Delivery = require('../models/Delivery');
  const User = require('../models/User');
  const Store = require('../models/Store');
  const FinancialPosting = require('../models/FinancialPosting');

  const [orders, deliveries, financialPostings] = await Promise.all([
    Order.find({}).select('orderNumber status orderType deliveryMethod fulfillmentSelected fulfillmentLock storeId').lean(),
    Delivery.find({}).select('orderId status driverId').lean(),
    FinancialPosting.find({}).select('idempotencyKey kind orderId').lean()
  ]);
  const driverIds = [...new Set(deliveries.map((row) => idOf(row.driverId)).filter(Boolean))];
  const storeIds = [...new Set(orders.map((row) => idOf(row.storeId)).filter(Boolean))];
  const [users, stores] = await Promise.all([
    driverIds.length ? User.find({ _id: { $in: driverIds } }).select('role').lean() : [],
    storeIds.length ? Store.find({ _id: { $in: storeIds } }).select('ownerId').lean() : []
  ]);
  return buildDeliveryDiagnostic({ orders, deliveries, users, stores, financialPostings });
}

module.exports = {
  buildDeliveryDiagnostic,
  loadDeliveryDiagnostic
};
