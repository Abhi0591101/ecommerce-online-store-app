/** Seller method buttons and stale dashboard events. No network calls. */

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

export function assignmentLabel(status, assignment) {
  const name = assignment?.driverName ? ` · ${assignment.driverName}` : '';
  if (status === 'offered' || status === 'assigned') return `Pending rider offer${name}`;
  if (status === 'accepted') return `Rider accepted${name}`;
  if (status === 'reached_pickup' || status === 'arrived_at_store') return `Rider at the store${name}`;
  if (status === 'picked_up' || status === 'on_the_way' || status === 'out_for_delivery') {
    return `Out for delivery${name}`;
  }
  if (status === 'reached_customer') return `Rider at the customer${name}`;
  if (status === 'delivered') return `Delivered${name}`;
  if (status === 'cancelled' || status === 'rejected') return 'Rider offer removed';
  return '';
}

export function methodControls(order, assignment) {
  const pickup = order?.orderType === 'pickup' || order?.fulfillmentLock === 'pickup';
  if (pickup) {
    return {
      mode: 'pickup',
      selected: '',
      highlightJapto: false,
      highlightOwn: false,
      disableMethods: false,
      showChange: false,
      changeTo: '',
      lockReason: 'Store pickup does not use a delivery rider',
      assignmentLabel: ''
    };
  }
  const selected =
    order?.fulfillmentSelected === true &&
    (order.deliveryMethod === 'japto' || order.deliveryMethod === 'seller_own')
      ? order.deliveryMethod
      : '';
  const status = assignment?.status || '';
  const riderLocked = RIDER_LOCKED.has(status);
  const manualStarted = selected === 'seller_own' && order?.status === 'out_for_delivery';
  const terminal = ['cancelled', 'rejected', 'completed'].includes(order?.status);
  let lockReason = '';
  if (terminal) lockReason = 'This order is already finished';
  else if (riderLocked) lockReason = 'A rider has accepted this order';
  else if (manualStarted) lockReason = 'Manual delivery has already started';
  const showChange = Boolean(selected) && !terminal && !riderLocked && !manualStarted;
  return {
    mode: 'delivery',
    selected,
    highlightJapto: selected === 'japto',
    highlightOwn: selected === 'seller_own',
    disableMethods: Boolean(selected),
    showChange,
    changeTo: showChange ? (selected === 'japto' ? 'seller_own' : 'japto') : '',
    lockReason,
    assignmentLabel: assignmentLabel(status, assignment)
  };
}

export function isStaleSync(local, incoming) {
  if (!local || !incoming) return false;
  const localEpoch = Number(local.fulfillmentEpoch);
  const incomingEpoch = Number(incoming.fulfillmentEpoch);
  if (Number.isFinite(localEpoch) && Number.isFinite(incomingEpoch) && incomingEpoch < localEpoch) {
    return true;
  }
  const localVersion = Number(local.assignment?.assignmentVersion ?? local.assignmentVersion);
  const incomingVersion = Number(incoming.assignment?.assignmentVersion ?? incoming.assignmentVersion);
  const epochMoved =
    Number.isFinite(incomingEpoch) && Number.isFinite(localEpoch) && incomingEpoch > localEpoch;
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
