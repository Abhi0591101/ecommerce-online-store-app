/**
 * Policy-independent COD safety.
 * No collector is approved for Japto, seller delivery, or pickup.
 * This module refuses collection and payment rewrites. It does not assign a collector.
 */

const COLLECTOR_APPROVAL =
  'COD collector is not approved for Japto delivery, seller manual delivery, or store pickup.';

function paymentModeOf(order) {
  return String(order?.paymentMode || '').toUpperCase();
}

function isOnlinePaid(order) {
  if (!order) return false;
  const mode = paymentModeOf(order);
  if (mode === 'COD') return false;
  if (order.paymentStatus === 'paid') return true;
  return Boolean(order.razorpayPaymentId);
}

function isUnpaidCod(order) {
  if (!order) return false;
  if (paymentModeOf(order) !== 'COD') return false;
  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') return false;
  if (order.razorpayPaymentId) return false;
  return true;
}

function fulfillmentMethod(order) {
  if (order?.orderType === 'pickup' || order?.fulfillmentLock === 'pickup') return 'pickup';
  if (order?.deliveryMethod === 'seller_own' || order?.fulfillmentLock === 'seller_own') return 'seller_own';
  if (order?.deliveryMethod === 'japto' || order?.fulfillmentLock === 'japto') return 'japto';
  return 'unselected';
}

/** Who may confirm cash. Completion never collects by itself. */
function approvedCodCollector(method) {
  if (method === 'japto') return 'driver';
  if (method === 'seller_own' || method === 'pickup') return 'store_owner';
  return null;
}

function codCollectionOnComplete(order) {
  if (isOnlinePaid(order)) return { collect: false, reason: 'online_paid' };
  if (!isUnpaidCod(order)) return { collect: false, reason: 'not_unpaid_cod' };
  const method = fulfillmentMethod(order);
  const collector = approvedCodCollector(method);
  if (!collector) {
    return {
      collect: false,
      needsApproval: true,
      reason: 'collector_undefined',
      method,
      message: COLLECTOR_APPROVAL
    };
  }
  return { collect: false, reason: 'confirmation_required', method, collector };
}

/**
 * Reject payment rewrites from fulfillment or a generic order update.
 * Identical values are ignored so a status change can still proceed.
 */
function guardPaymentPatch(order, patch = {}) {
  const nextMode = patch.paymentMode != null ? String(patch.paymentMode).toUpperCase() : '';
  const currentMode = paymentModeOf(order);
  if (nextMode && nextMode !== currentMode) {
    return {
      ok: false,
      status: 409,
      message: 'Payment method cannot be changed during fulfillment.'
    };
  }
  if (
    patch.paymentTxnId != null &&
    String(patch.paymentTxnId) !== String(order.paymentTxnId || order.razorpayPaymentId || '')
  ) {
    return {
      ok: false,
      status: 409,
      message: 'Payment reference cannot be changed from an order update.'
    };
  }
  if (patch.paymentStatus == null || String(patch.paymentStatus) === String(order.paymentStatus || '')) {
    return { ok: true };
  }
  if (isOnlinePaid(order) || (currentMode !== 'COD' && order.paymentStatus === 'paid')) {
    return {
      ok: false,
      status: 409,
      message: 'Online-paid orders cannot be treated as unpaid COD orders.'
    };
  }
  if (currentMode === 'COD' && String(patch.paymentStatus) === 'paid') {
    return {
      ok: false,
      status: 409,
      needsApproval: true,
      message: COLLECTOR_APPROVAL
    };
  }
  return {
    ok: false,
    status: 409,
    message: 'Payment status cannot be changed from fulfillment or a generic order update.'
  };
}

module.exports = {
  COLLECTOR_APPROVAL,
  isOnlinePaid,
  isUnpaidCod,
  fulfillmentMethod,
  approvedCodCollector,
  codCollectionOnComplete,
  guardPaymentPatch
};
