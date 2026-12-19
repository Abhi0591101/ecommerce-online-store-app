const SellerNotification = require('../models/SellerNotification');

const createSellerNotification = async ({
  userId,
  storeId,
  type,
  title,
  body,
  meta = {}
}) => {
  if (!userId || !storeId) return null;
  try {
    return await SellerNotification.create({
      userId,
      storeId,
      type,
      title,
      body,
      read: false,
      meta
    });
  } catch (err) {
    console.error('createSellerNotification failed:', err.message);
    return null;
  }
};

const notifyNewOrder = async (order, store) => {
  if (!store?.ownerId) return;
  await createSellerNotification({
    userId: store.ownerId,
    storeId: store._id,
    type: 'order_new',
    title: 'New order received',
    body: `Order ${order.orderNumber} — ₹${order.grandTotal}`,
    meta: { orderId: order._id, orderNumber: order.orderNumber }
  });
};

const notifyOrderCancel = async (order, store) => {
  if (!store?.ownerId) return;
  await createSellerNotification({
    userId: store.ownerId,
    storeId: store._id,
    type: 'order_cancel',
    title: 'Order cancelled',
    body: `Order ${order.orderNumber} was cancelled`,
    meta: { orderId: order._id, orderNumber: order.orderNumber }
  });
};

const notifyProductApproval = async (product, storeId, ownerId, approvalStatus) => {
  if (!ownerId || !storeId) return;
  const approved = approvalStatus === 'approved';
  await createSellerNotification({
    userId: ownerId,
    storeId,
    type: 'product_approval',
    title: approved ? 'Product approved' : 'Product update',
    body: approved
      ? `"${product.name}" is now live on Japto`
      : `"${product.name}" was ${approvalStatus}`,
    meta: { productId: product._id, approvalStatus }
  });
};

const SUPPORT_LABELS = {
  profile: 'Profile change',
  contact: 'Contact change',
  address: 'Address change',
  promoters: 'Promoter change',
  bank: 'Bank details',
  document: 'Document update',
  it_listing: 'IT listing',
  other: 'Support request'
};

const notifySupportDecision = async ({
  sellerId,
  storeId,
  supportType,
  status,
  adminNote,
  requestId
}) => {
  if (!sellerId || !storeId) return null;
  const approved = status === 'resolved';
  const label = SUPPORT_LABELS[supportType] || 'Support request';
  const note = String(adminNote || '').trim();
  return createSellerNotification({
    userId: sellerId,
    storeId,
    type: 'support_decision',
    title: approved ? `${label} approved` : `${label} rejected`,
    body:
      note ||
      (approved
        ? 'Admin approved your request and updated the store.'
        : 'Admin rejected your request. Store details were not changed.'),
    meta: { supportRequestId: requestId, status, supportType }
  });
};

module.exports = {
  createSellerNotification,
  notifyNewOrder,
  notifyOrderCancel,
  notifyProductApproval,
  notifySupportDecision
};