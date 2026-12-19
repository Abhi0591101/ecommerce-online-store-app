const WINDOWS = {
  '24h': { hours: 24, label: '24 hours' },
  '2d': { hours: 48, label: '2 days' },
  '3d': { hours: 72, label: '3 days' },
  '7d': { hours: 168, label: '7 days' }
};

function isBoolean(value) {
  return value === true || value === false;
}

function hasOwn(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Validate a product return-settings write.
 * Omitted keys leave the stored settings unchanged, including products that have none.
 * A perishable product cannot have a normal return window. Damage complaints stay allowed.
 * A seller cannot set or change an admin lock, and cannot edit settings while one is on.
 */
function normalizeReturnSettings(input, { role = '', current = null } = {}) {
  const keys = ['perishable', 'returnEligible', 'returnWindow', 'returnPolicyLocked'];
  const present = keys.filter((key) => hasOwn(input, key));
  if (!present.length) return { ok: true, apply: false };

  if (role !== 'superadmin' && hasOwn(input, 'returnPolicyLocked')) {
    return { ok: false, status: 403, message: 'Only an admin can lock return settings' };
  }
  if (role !== 'superadmin' && current && current.returnPolicyLocked === true) {
    return { ok: false, status: 403, message: 'An admin locked these return settings' };
  }
  if (!isBoolean(input.perishable)) {
    return { ok: false, status: 400, message: 'perishable must be true or false' };
  }
  if (!isBoolean(input.returnEligible)) {
    return { ok: false, status: 400, message: 'returnEligible must be true or false' };
  }

  const window = input.returnWindow == null || input.returnWindow === '' ? '' : String(input.returnWindow);
  if (window && !WINDOWS[window]) {
    return { ok: false, status: 400, message: 'returnWindow must be 24 hours, 2 days, 3 days, or 7 days' };
  }
  if (input.perishable) {
    if (input.returnEligible || window) {
      return {
        ok: false,
        status: 400,
        message: 'Perishable products cannot have a normal return. Damaged, wrong, or defective complaints stay allowed.'
      };
    }
  } else if (input.returnEligible) {
    if (!WINDOWS[window]) {
      return { ok: false, status: 400, message: 'Choose a return window of 24 hours, 2 days, 3 days, or 7 days' };
    }
  } else if (window) {
    return { ok: false, status: 400, message: 'A return window cannot be set when normal returns are off' };
  }

  let locked = current?.returnPolicyLocked === true;
  if (role === 'superadmin' && hasOwn(input, 'returnPolicyLocked')) {
    if (!isBoolean(input.returnPolicyLocked)) {
      return { ok: false, status: 400, message: 'returnPolicyLocked must be true or false' };
    }
    locked = input.returnPolicyLocked;
  }

  return {
    ok: true,
    apply: true,
    value: {
      perishable: input.perishable === true,
      returnEligible: input.perishable ? false : input.returnEligible === true,
      returnWindow: input.perishable || input.returnEligible !== true ? '' : window,
      returnPolicyLocked: locked
    }
  };
}

/**
 * Copy the product's saved return settings onto a new order line.
 * A product with no saved settings stays unset. It is not marked eligible or perishable.
 */
function snapshotReturnPolicy(product, at = new Date()) {
  const known =
    product &&
    isBoolean(product.perishable) &&
    isBoolean(product.returnEligible);
  if (!known) {
    return { policySet: false, capturedAt: at };
  }
  const perishable = product.perishable === true;
  const window = WINDOWS[product.returnWindow] ? product.returnWindow : '';
  const eligible = !perishable && product.returnEligible === true && Boolean(window);
  return {
    policySet: true,
    perishable,
    returnEligible: eligible,
    returnWindow: eligible ? window : '',
    returnWindowHours: eligible ? WINDOWS[window].hours : 0,
    damageComplaintAllowed: true,
    lockedByAdmin: product.returnPolicyLocked === true,
    capturedAt: at
  };
}

function publicReturnFields(product) {
  if (!product || !isBoolean(product.perishable) || !isBoolean(product.returnEligible)) {
    return { returnPolicySet: false };
  }
  const window = WINDOWS[product.returnWindow] ? product.returnWindow : '';
  const perishable = product.perishable === true;
  const eligible = !perishable && product.returnEligible === true && Boolean(window);
  return {
    returnPolicySet: true,
    perishable,
    returnEligible: eligible,
    returnWindow: eligible ? window : '',
    returnWindowHours: eligible ? WINDOWS[window].hours : 0,
    damageComplaintAllowed: true,
    returnPolicyLocked: product.returnPolicyLocked === true
  };
}

module.exports = {
  WINDOWS,
  normalizeReturnSettings,
  snapshotReturnPolicy,
  publicReturnFields
};
