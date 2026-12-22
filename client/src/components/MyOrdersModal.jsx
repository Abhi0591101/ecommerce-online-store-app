import { useEffect, useState } from 'react';
import { getMyCustomerOrders, getOrderByViewToken, requestOrderCancel } from '../services/api';
import { getSocket } from '../services/socket';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import PrintableInvoice from './PrintableInvoice';
import CustomerOrderDialog from './CustomerOrderDialog';
import ConfirmModal from './ConfirmModal';
import FormField from './FormField';

const STATUS_BADGES = {
  placed: 'is-pending',
  accepted: 'is-approved',
  packing: 'is-pending',
  delivered: 'is-approved',
  completed: 'is-approved',
  out_for_delivery: 'is-pending',
  ready_for_pickup: 'is-pending',
  cancelled: 'is-rejected',
  rejected: 'is-rejected'
};

export default function MyOrdersModal({
  open,
  onClose,
  localOrders = [],
  onTrack,
  onOrdersChange
}) {
  const { user, isAuthenticated } = useAuth();
  const { addToCart, clearCart } = useCart();
  const [orders, setOrders] = useState([]);
  const [invoiceOrder, setInvoiceOrder] = useState(null);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [flash, setFlash] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 3000);
    return () => clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!open) return undefined;

    let cancelled = false;
    setLoading(true);

    const load = async () => {
      try {
        let apiOrders = [];
        if (isAuthenticated && user?.role === 'customer') {
          const res = await getMyCustomerOrders(statusFilter ? { status: statusFilter } : {});
          apiOrders = res?.data || [];
        } else if (!isAuthenticated) {
          const tracked = (localOrders || []).filter((o) => o.orderNumber && o.viewToken);
          const rows = await Promise.all(
            tracked.map(async (o) => {
              try {
                const res = await getOrderByViewToken(o.orderNumber, o.viewToken);
                return { ...(res?.data || o), viewToken: o.viewToken };
              } catch {
                return o;
              }
            })
          );
          apiOrders = rows;
        }
        const mapped = apiOrders.map((o) => ({
          ...o,
          id: o._id,
          storeName: o.storeId?.name || o.storeName || 'Store',
          otp: o.otpCode,
          placedAt: o.createdAt ? new Date(o.createdAt).toLocaleString() : 'Recently',
          items: (o.items || []).map((item) => ({
            ...item,
            name: item.productName || item.name,
            price: item.unitPrice || item.price,
            unit: item.unitSpec || item.unit,
            photoUrl:
              item.photoUrl ||
              'https://images.unsplash.com/photo-1542838132-92c53300491e?w=100'
          }))
        }));
        if (!cancelled) {
          const merged = [...localOrders, ...mapped];
          const unique = [];
          const seen = new Set();
          merged.forEach((o) => {
            const key = o.orderNumber || o.id;
            if (!seen.has(key)) {
              seen.add(key);
              unique.push(o);
            }
          });
          setOrders(unique);
          onOrdersChange?.(unique);
        }
      } catch {
        if (!cancelled) setOrders(localOrders);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    const timer = setInterval(load, 20000);
    const socket = getSocket();
    const onSync = () => load();
    socket.on('connect', onSync);
    socket.on('order:status', onSync);
    socket.on('delivery:assigned', onSync);
    socket.on('delivery:revoked', onSync);
    socket.on('delivery:status', onSync);
    socket.on('order:completed', onSync);
    socket.on('delivery:completed', onSync);
    return () => {
      cancelled = true;
      clearInterval(timer);
      socket.off('connect', onSync);
      socket.off('order:status', onSync);
      socket.off('delivery:assigned', onSync);
      socket.off('delivery:revoked', onSync);
      socket.off('delivery:status', onSync);
      socket.off('order:completed', onSync);
      socket.off('delivery:completed', onSync);
    };
  }, [open, localOrders, onOrdersChange, isAuthenticated, user, statusFilter]);

  if (!open) return null;

  const statusLabel = (status) => String(status || 'placed').replace(/_/g, ' ');

  const reorder = (order) => {
    clearCart();
    (order.items || []).forEach((item) => {
      addToCart(
        {
          _id: item.productId,
          name: item.name || item.productName,
          unit: item.unit || item.unitSpec,
          photoUrl: item.photoUrl,
          mrp: item.price || item.unitPrice
        },
        { _id: order.storeId?._id || order.storeId, name: order.storeName },
        item.price || item.unitPrice
      );
    });
    setFlash({ text: 'Reorder added to cart at current listing — review cart before checkout' });
  };

  const cancelOrder = async () => {
    if (!reason.trim() || sending) return;
    setSending(true);
    try {
      await requestOrderCancel(cancelTarget._id || cancelTarget.id, reason.trim());
      setOrders((rows) => rows.map((row) => (row._id || row.id) === (cancelTarget._id || cancelTarget.id)
        ? { ...row, cancellationRequest: { status: 'pending' } } : row));
      setFlash({ text: 'Cancellation request sent — Admin approval required' });
    } catch (err) {
      setFlash({ text: err.message || 'Cancel failed', error: true });
    } finally {
      setSending(false);
      setCancelTarget(null);
    }
  };

  return (
    <>
      <CustomerOrderDialog
        title="My Orders"
        onClose={onClose}
        overlay={cancelTarget && (
          <ConfirmModal
            open
            title="Request cancellation?"
            message={'Send a cancellation request for order ' + cancelTarget.orderNumber + '?'}
            confirmLabel="Yes"
            cancelLabel="No"
            danger
            busy={sending}
            confirmDisabled={!reason.trim()}
            onNo={() => setCancelTarget(null)}
            onYes={cancelOrder}
          >
            <FormField label="Cancellation reason *">
              <textarea
                autoFocus
                required
                rows={3}
                placeholder=" "
                value={reason}
                disabled={sending}
                onChange={(event) => setReason(event.target.value)}
              />
            </FormField>
          </ConfirmModal>
        )}
      >
        <div className="admin-banner-tabs flex-wrap" aria-label="Order status">
          {['', 'placed', 'accepted', 'packing', 'out_for_delivery', 'completed', 'cancelled'].map((s) => (
            <button
              key={s || 'all'}
              type="button"
              aria-pressed={statusFilter === s}
              onClick={() => setStatusFilter(s)}
              className={statusFilter === s ? 'capitalize is-active' : 'capitalize'}
            >
              {s ? statusLabel(s) : 'All'}
            </button>
          ))}
        </div>

        {flash && <p role="status" className={flash.error ? 'admin-toast is-error' : 'admin-toast is-success'}>{flash.text}</p>}

        <div className="space-y-3">
          {loading ? <p className="text-sm text-slate-500 font-bold">Loading…</p> : null}
          {!loading && !orders.length ? (
            <p className="text-sm text-slate-500 font-bold text-center py-10">No orders yet</p>
          ) : null}
          {orders.map((order) => (
            <div key={order.orderNumber || order.id} className="panel-list-row py-3 space-y-2">
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <p className="font-black text-sm text-slate-900">{order.orderNumber}</p>
                  <p className="text-sm text-slate-500">
                    {order.storeName} · {order.placedAt}
                  </p>
                </div>
                <span className={"admin-status-pill h-fit " + (STATUS_BADGES[order.status] || 'is-pending')}>
                  {statusLabel(order.status)}
                </span>
              </div>
              <p className="text-sm text-slate-700">
                ₹{Number(order.grandTotal || 0).toFixed(0)} · {order.paymentMode && order.paymentMode + ' · '}
                {order.paymentStatus || 'pending'}
              </p>
              {order.cancellationRequest?.status === 'pending' ? (
                <p className="panel-note is-warn">Cancellation pending Admin</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onTrack?.(order)}
                  className="admin-btn admin-btn-primary"
                >
                  Track
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceOrder(order)}
                  className="admin-btn"
                >
                  Invoice
                </button>
                <button
                  type="button"
                  onClick={() => reorder(order)}
                  className="admin-btn"
                >
                  Reorder
                </button>
                {isAuthenticated &&
                user?.role === 'customer' &&
                !['completed', 'cancelled', 'rejected', 'out_for_delivery'].includes(order.status) &&
                order.cancellationRequest?.status !== 'pending' ? (
                  <button
                    type="button"
                    onClick={() => { setReason(''); setCancelTarget(order); }}
                    className="admin-btn"
                  >
                    Request cancel
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </CustomerOrderDialog>

      {invoiceOrder ? (
        <PrintableInvoice open order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />
      ) : null}
    </>
  );
}
