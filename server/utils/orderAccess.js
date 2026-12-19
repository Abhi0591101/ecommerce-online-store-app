/**
 * Order list / status authorization (DM-009, DM-027).
 * Phone and client-supplied customerId never widen access.
 * Guests read one order only with a view token minted at checkout.
 */
const crypto = require('crypto');

function hashViewToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function generateViewToken() {
  return crypto.randomBytes(32).toString('hex');
}

function assertStatusActor(user) {
  if (!user) {
    return { ok: false, status: 401, message: 'Authentication required' };
  }
  if (user.role === 'superadmin' || user.role === 'store_owner') {
    return { ok: true };
  }
  return { ok: false, status: 403, message: 'Insufficient permissions' };
}

/** storeOwnerId is the Store.ownerId for this order. Missing owner fails closed. */
function assertStoreOwner(user, storeOwnerId) {
  const actor = assertStatusActor(user);
  if (!actor.ok) return actor;
  if (user.role === 'superadmin') return { ok: true };
  if (!storeOwnerId || String(storeOwnerId) !== String(user._id)) {
    return { ok: false, status: 403, message: 'Not your store order' };
  }
  return { ok: true };
}

/**
 * @returns {{ok:true, filter?:object, mode?:'seller', storeId?:string|null, status?:string|null}
 *   | {ok:false, status:number, message:string}}
 */
function listScope(user, query = {}) {
  if (!user) {
    return { ok: false, status: 401, message: 'Authentication required' };
  }
  const status = query.status ? String(query.status) : null;

  if (user.role === 'customer') {
    const filter = { customerId: user._id };
    if (status) filter.status = status;
    return { ok: true, filter };
  }

  if (user.role === 'superadmin') {
    const filter = {};
    if (query.storeId) filter.storeId = query.storeId;
    if (status) filter.status = status;
    if (query.customerId) filter.customerId = query.customerId;
    if (query.phone) filter.customerPhone = String(query.phone);
    return { ok: true, filter };
  }

  if (user.role === 'store_owner') {
    return {
      ok: true,
      mode: 'seller',
      storeId: query.storeId ? String(query.storeId) : null,
      status
    };
  }

  return { ok: false, status: 403, message: 'Not authorized to list orders' };
}

function viewTokenMatches(storedHash, token) {
  if (!storedHash || !token) return false;
  const given = hashViewToken(token);
  if (given.length !== String(storedHash).length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(String(storedHash)));
}

module.exports = {
  hashViewToken,
  generateViewToken,
  assertStatusActor,
  assertStoreOwner,
  listScope,
  viewTokenMatches
};
