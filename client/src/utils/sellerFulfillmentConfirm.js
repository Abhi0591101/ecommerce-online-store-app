/** Seller fulfillment confirmation copy and one-shot gate. No network calls. */

export function confirmAction(source, busy) {
  if (busy) return 'ignore';
  if (source === 'yes') return 'mutate';
  if (source === 'no' || source === 'escape' || source === 'backdrop' || source === 'close') return 'dismiss';
  return 'ignore';
}

export function fulfillmentIntent(order, method) {
  const current = order?.deliveryMethod;
  const explicit = order?.fulfillmentSelected === true;
  if (explicit && current === method) return null;
  if (explicit && current && current !== 'unselected' && current !== method) return 'change';
  return method === 'japto' ? 'japto' : 'manual';
}

export function isCashCollectionOrder(order) {
  const mode = String(order?.paymentMode || '').toUpperCase();
  if (mode !== 'COD') return false;
  if (order?.paymentStatus === 'paid' || order?.paymentStatus === 'refunded') return false;
  if (order?.razorpayPaymentId) return false;
  return true;
}

export function cashPayableAmount(order) {
  const amount = Number(order?.grandTotal);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100) / 100;
}

export function buildFulfillmentConfirm(order, intent) {
  if (!intent) return null;
  const title = 'Are you sure?';
  if (intent === 'cash') {
    const amount = cashPayableAmount(order);
    if (amount == null) return null;
    return {
      title: 'Cash received?',
      message: `Cash received? Collect ₹${amount} for this order.`,
      success: `Cash recorded for ${order?.orderNumber || 'order'}`
    };
  }
  if (intent === 'japto') {
    return {
      title,
      message: 'Are you sure you want to request a Japto Delivery Rider for this order?',
      success: `Japto delivery requested for ${order?.orderNumber || 'order'}`
    };
  }
  if (intent === 'manual') {
    return {
      title,
      message: 'Are you sure you want to deliver this order yourself?',
      success: `Own delivery selected for ${order?.orderNumber || 'order'}`
    };
  }
  if (intent === 'picked_up') {
    return {
      title,
      message: 'Are you sure you want to mark this order as picked up by the customer?',
      success: `${order?.orderNumber || 'Order'} marked picked up`
    };
  }
  if (intent === 'change') {
    const leavingJapto = order?.deliveryMethod === 'japto' || order?.fulfillmentLock === 'japto';
    return {
      title,
      message: leavingJapto
        ? 'Are you sure you want to change the delivery method? The pending Japto rider offer will be cancelled.'
        : 'Are you sure you want to change the delivery method to a Japto Delivery Rider?',
      success: `Delivery method updated for ${order?.orderNumber || 'order'}`
    };
  }
  return null;
}

export function snapshotOrder(order) {
  return {
    id: String(order?._id || order?.orderNumber || ''),
    status: order?.status || '',
    deliveryMethod: order?.deliveryMethod || 'unselected',
    fulfillmentLock: order?.fulfillmentLock || 'none',
    fulfillmentSelected: order?.fulfillmentSelected === true
  };
}

export function isStaleConfirm(snapshot, live) {
  if (!snapshot || !live) return true;
  const now = snapshotOrder(live);
  return (
    now.status !== snapshot.status ||
    now.deliveryMethod !== snapshot.deliveryMethod ||
    now.fulfillmentLock !== snapshot.fulfillmentLock ||
    now.fulfillmentSelected !== snapshot.fulfillmentSelected
  );
}

/**
 * In-memory gate used by the seller panel and by tests.
 * dismiss never calls mutate. A second yes while busy is ignored.
 */
export function createFulfillmentGate({ mutate, refresh, findLive }) {
  let pending = null;
  let busy = false;
  return {
    get pending() {
      return pending;
    },
    get busy() {
      return busy;
    },
    open(order, intent, status, extra) {
      if (busy) return null;
      const copy = buildFulfillmentConfirm(order, intent);
      if (!copy) return null;
      pending = { ...copy, status, extra: extra || {}, snapshot: snapshotOrder(order), order };
      return pending;
    },
    dismiss() {
      if (busy) return false;
      pending = null;
      return true;
    },
    async yes() {
      if (!pending || busy) return { ran: false };
      const current = pending;
      busy = true;
      try {
        const live = findLive ? findLive(current.snapshot) : current.order;
        if (current.extra?.collectCash) {
          const cancelled = !live || live.status === 'cancelled' || live.status === 'rejected';
          const methodChanged =
            live &&
            ((live.deliveryMethod || 'unselected') !== current.snapshot.deliveryMethod ||
              (live.fulfillmentLock || 'none') !== current.snapshot.fulfillmentLock);
          if (cancelled || methodChanged) {
            if (refresh) await refresh();
            pending = null;
            return { ran: false, stale: true };
          }
          if (String(live.paymentStatus || '') === 'paid') {
            if (refresh) await refresh();
            pending = null;
            return { ran: true, success: current.success };
          }
        } else if (isStaleConfirm(current.snapshot, live)) {
          if (refresh) await refresh();
          pending = null;
          return { ran: false, stale: true };
        }
        await mutate({ ...current, order: live });
        if (refresh) await refresh();
        pending = null;
        return { ran: true, success: current.success };
      } catch (error) {
        if (refresh) await refresh();
        return { ran: true, error: error?.message || 'Request failed' };
      } finally {
        busy = false;
      }
    }
  };
}
