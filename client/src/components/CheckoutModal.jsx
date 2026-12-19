import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getCustomerAddresses,
  getCustomerWallet,
  getPaymentAttempt,
  placeOrder,
  quoteOrderCheckout,
  releaseOrderReservation,
  reserveOrderStock,
  validateCoupon
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { usePlatform } from '../context/PlatformContext';
import MobileInput from './MobileInput';
import { sanitizeIndianPincode } from '../utils/inputSanitize';
import {
  clearPaymentAttempt,
  clearCheckoutSession,
  clearCodIdempotency,
  loadCheckoutSession,
  loadCodIdempotency,
  loadPaymentAttempt,
  persistCheckoutSession,
  persistCodIdempotency,
  persistPaymentAttempt
} from '../utils/offlineStore';
import PaymentModal from './PaymentModal';

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `cod_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function cartFingerprint(cart, storeId) {
  const items = (cart || [])
    .map((i) => `${i.productId}:${i.quantity}`)
    .sort()
    .join('|');
  return `${storeId || ''}|${items}`;
}

export default function CheckoutModal({
  open,
  onClose,
  location,
  onOrderPlaced
}) {
  const {
    cart,
    selectedStore,
    fulfillmentMode,
    selectedTimeSlot,
    totals,
    buildCheckoutPayload,
    clearCart,
    applyServerQuote
  } = useCart();
  const { stores } = usePlatform();
  const { user, isAuthenticated } = useAuth();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pincode, setPincode] = useState(location?.pincode || '');
  const [address, setAddress] = useState('');
  const [paymentMode, setPaymentMode] = useState('COD');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [pendingOrder, setPendingOrder] = useState(null);
  const [step, setStep] = useState('form'); // form | review
  const [addresses, setAddresses] = useState([]);
  const [couponCode, setCouponCode] = useState('');
  const [discount, setDiscount] = useState(0);
  const [couponMsg, setCouponMsg] = useState('');
  const [useWallet, setUseWallet] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [reservationId, setReservationId] = useState('');
  const [checkoutToken, setCheckoutToken] = useState('');
  const [serverQuote, setServerQuote] = useState(null);
  const [paymentAttemptId, setPaymentAttemptId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const quoteReqId = useRef(0);
  const codIdemRef = useRef('');

  const releaseHold = async (id = reservationId, token = checkoutToken) => {
    if (!id) return;
    try {
      await releaseOrderReservation({
        reservationId: id,
        checkoutToken: token || undefined,
        customerId:
          isAuthenticated && user?.role === 'customer' ? user._id || user.id : undefined
      });
    } catch {
      /* best-effort */
    }
    if (id === reservationId) {
      setReservationId('');
      setCheckoutToken('');
      clearCheckoutSession();
    }
  };

  const checkoutBooted = useRef(false);

  useEffect(() => {
    if (!open) {
      checkoutBooted.current = false;
      return;
    }
    if (checkoutBooted.current) return;
    checkoutBooted.current = true;
    setStep('form');
    setError('');
    setReservationId('');
    setCheckoutToken('');
    const saved = loadCheckoutSession();
    if (saved?.reservationId && saved?.checkoutToken) {
      setReservationId(saved.reservationId);
      setCheckoutToken(saved.checkoutToken);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (user?.role === 'customer') {
      setName(user.name || '');
      setPhone(user.phone || '');
      getCustomerAddresses()
        .then((r) => {
          const list = r.data || [];
          setAddresses(list);
          const def = list.find((a) => a.isDefault) || list[0];
          if (def) {
            setAddress(
              [def.flatBuilding, def.streetArea, def.city].filter(Boolean).join(', ')
            );
            setPincode(def.pincode || location?.pincode || '');
          }
        })
        .catch(() => {});
      getCustomerWallet()
        .then((r) => setWalletBalance(r.data?.balance || 0))
        .catch(() => {});
    } else {
      setName('');
      setPhone('');
      setAddress(
        `Flat / Tower, ${location?.area || location?.city || 'your area'}`
      );
      setPincode(location?.pincode || '');
    }
  }, [open, user, location]);

  const walletUseAmt = useMemo(() => {
    if (!useWallet) return 0;
    const base =
      serverQuote?.grandTotal != null
        ? serverQuote.itemsTotal + serverQuote.deliveryFee - (serverQuote.discount || 0)
        : Math.max(0, totals.grandTotal - discount);
    return Math.min(walletBalance, Math.max(0, base));
  }, [useWallet, walletBalance, totals.grandTotal, discount, serverQuote]);

  const displayDeliveryFee =
    serverQuote?.deliveryFee != null ? serverQuote.deliveryFee : totals.deliveryFee;
  const displayDiscount =
    serverQuote?.discount != null ? serverQuote.discount : discount;
  const displayItemsTotal =
    serverQuote?.itemsTotal != null ? serverQuote.itemsTotal : totals.itemsTotal;
  const payable = Math.max(
    0,
    (serverQuote?.grandTotal != null
      ? serverQuote.grandTotal
      : displayItemsTotal + displayDeliveryFee - displayDiscount) -
      (serverQuote ? 0 : walletUseAmt)
  );

  const sellerLabel = selectedStore?.name || cart[0]?.storeName || 'Seller';

  // Recover pending payment attempt after refresh
  useEffect(() => {
    if (!open) return undefined;
    const saved = loadPaymentAttempt();
    if (!saved?.paymentAttemptId || !saved?.accessToken) return undefined;
    let cancelled = false;
    getPaymentAttempt(saved.paymentAttemptId, saved.accessToken)
      .then((res) => {
        if (cancelled) return;
        const data = res?.data || res;
        if (!data || data.status === 'placed' || data.status === 'expired') {
          clearPaymentAttempt();
          return;
        }
        setPaymentAttemptId(String(data._id));
        setAccessToken(saved.accessToken);
        if (data.reservationId) setReservationId(String(data.reservationId));
        if (data.status === 'paid' || data.status === 'pending_payment') {
          setPaymentMode('ONLINE');
          setPayOpen(true);
          setPendingOrder({
            paymentMode: 'ONLINE',
            paymentStatus: data.status,
            customerName: data.customerName || name,
            customerPhone: data.customerPhone || phone,
            grandTotal: data.grandTotal
          });
        }
      })
      .catch(() => {
        clearPaymentAttempt();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Recalc delivery / serviceability when PIN changes (stale-response safe)
  useEffect(() => {
    if (!open || !cart.length) return undefined;
    const storeId = selectedStore?._id || cart[0]?.storeId;
    if (!storeId) return undefined;
    const req = ++quoteReqId.current;
    const t = setTimeout(() => {
      quoteOrderCheckout({
        storeId,
        items: cart.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.price,
          price: item.price,
          name: item.name,
          productName: item.name
        })),
        orderType: fulfillmentMode,
        pincode,
        city: location?.city || '',
        lat: location?.lat,
        lng: location?.lng,
        couponCode: discount > 0 ? couponCode : '',
        walletUsed: walletUseAmt,
        customerId:
          isAuthenticated && user?.role === 'customer' ? user._id || user.id : undefined,
        clientPrices: Object.fromEntries(
          cart.map((i) => [String(i.productId), Number(i.price)])
        )
      })
        .then((res) => {
          if (req !== quoteReqId.current) return;
          const q = res?.data || res;
          setServerQuote(q);
          if (q?.coupon?.removed || q?.coupon?.valid === false) {
            setDiscount(0);
            setCouponMsg(q.coupon.message || 'Coupon removed');
          } else if (q?.coupon?.valid && q.discount != null) {
            setDiscount(q.discount);
          }
        })
        .catch((err) => {
          if (req !== quoteReqId.current) return;
          setServerQuote(null);
          if (err?.status === 400 || err?.status === 409) {
            setError(err.message || 'Checkout unavailable for this address');
          }
        });
    }, 350);
    return () => clearTimeout(t);
  }, [
    open,
    cart,
    selectedStore,
    fulfillmentMode,
    pincode,
    location?.city,
    location?.lat,
    location?.lng,
    couponCode,
    discount,
    walletUseAmt,
    isAuthenticated,
    user
  ]);

  if (!open && !payOpen) return null;

  const isPickup = fulfillmentMode === 'pickup';

  const buildLocalOrder = (payMeta = {}) => {
    const storeId = selectedStore?._id || cart[0]?.storeId;
    const storeDoc = stores.find((s) => String(s._id) === String(storeId));
    return {
      storeId,
      storeName: selectedStore?.name || cart[0]?.storeName || storeDoc?.name,
      storeLat: selectedStore?.lat ?? storeDoc?.lat ?? null,
      storeLng: selectedStore?.lng ?? storeDoc?.lng ?? null,
      customerLat: location?.lat ?? null,
      customerLng: location?.lng ?? null,
      customerName: name,
      customerPhone: phone,
      deliveryAddress: isPickup
        ? selectedStore?.address || address || 'Store Pickup'
        : address,
      pincode,
      paymentMode: payMeta.paymentMode || paymentMode,
      paymentStatus: payMeta.paymentStatus || (paymentMode === 'COD' ? 'PENDING' : 'PENDING'),
      orderType: fulfillmentMode,
      timeSlot: selectedTimeSlot,
      items: [...cart],
      itemsTotal: totals.itemsTotal,
      deliveryFee: totals.deliveryFee,
      savings: totals.savings,
      grandTotal: totals.grandTotal,
      placedAt: new Date().toLocaleString()
    };
  };

  const finalizeOrder = async (payMeta = {}) => {
    const holdId = payMeta.reservationId || reservationId;
    const payload = buildCheckoutPayload({
      name,
      phone,
      pincode,
      address: isPickup
        ? selectedStore?.address || address || 'Store Pickup'
        : address,
      paymentMode: payMeta.paymentMode || paymentMode,
      customerId: isAuthenticated && user?.role === 'customer' ? user._id || user.id : undefined,
      couponCode: displayDiscount > 0 ? couponCode : '',
      discountAmount: 0, // server recalculates — never trust client
      walletUsed: walletUseAmt,
      paymentTxnId: payMeta.paymentTxnId || '',
      razorpayOrderId: payMeta.razorpayOrderId || '',
      razorpayPaymentId: payMeta.razorpayPaymentId || '',
      reservationId: holdId || '',
      checkoutToken:
        payMeta.checkoutToken ||
        checkoutToken ||
        loadCheckoutSession()?.checkoutToken ||
        undefined,
      paymentAttemptId: payMeta.paymentAttemptId || paymentAttemptId || '',
      city: location?.city || '',
      lat: location?.lat,
      lng: location?.lng
    });

    const baseMeta = buildLocalOrder(payMeta);
    const storeId = selectedStore?._id || cart[0]?.storeId;
    const fp = cartFingerprint(cart, storeId);
    const mode = String(payMeta.paymentMode || paymentMode || 'COD').toUpperCase();
    let idempotencyKey = '';
    if (mode === 'COD') {
      const saved = loadCodIdempotency();
      const scope =
        isAuthenticated && user?.role === 'customer'
          ? `c:${user._id || user.id}`
          : `g:${checkoutToken || 'anon'}`;
      if (saved?.key && saved.fingerprint === fp && saved.scope === scope) {
        idempotencyKey = saved.key;
      } else {
        idempotencyKey = newIdempotencyKey();
        persistCodIdempotency({ key: idempotencyKey, fingerprint: fp, scope });
      }
      codIdemRef.current = idempotencyKey;
    }

    try {
      const res = await placeOrder({
        ...payload,
        paymentStatus: payMeta.paymentStatus || undefined,
        ...(idempotencyKey ? { idempotencyKey } : {})
      });
      const data = res?.data || res;
      setReservationId('');
      setCheckoutToken('');
      setPaymentAttemptId('');
      clearPaymentAttempt();
      clearCheckoutSession();
      clearCodIdempotency();
      clearCart();
      onOrderPlaced({
        ...baseMeta,
        orderNumber: data.orderNumber,
        otpCode: data.otpCode,
        grandTotal: data.grandTotal ?? payable,
        status: data.status || 'placed',
        orderId: data.orderId || data._id,
        viewToken: data.viewToken || '',
        paymentMode: data.paymentMode || payMeta.paymentMode || baseMeta.paymentMode,
        paymentStatus: data.paymentStatus || payMeta.paymentStatus || baseMeta.paymentStatus,
        paymentTxnId: data.paymentTxnId || payMeta.paymentTxnId || ''
      });
    } catch (err) {
      setError(err.message || 'Order failed');
      throw err;
    }
  };

  const applyCoupon = async () => {
    setCouponMsg('');
    try {
      const res = await validateCoupon({
        code: couponCode,
        orderValue: displayItemsTotal || totals.itemsTotal
      });
      setDiscount(res.data?.discount || 0);
      setCouponMsg(`Applied −₹${res.data?.discount || 0}`);
    } catch (err) {
      setDiscount(0);
      setCouponMsg(err.message || 'Invalid coupon');
    }
  };

  const cartStockItems = () =>
    cart.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      name: item.name,
      productName: item.name,
      unitPrice: item.price,
      price: item.price
    }));

  /** Server quote + confirm price/stock changes before payment */
  const runCheckoutQuoteAndConfirm = async () => {
    const storeId = selectedStore?._id || cart[0]?.storeId;
    const res = await quoteOrderCheckout({
      storeId,
      items: cartStockItems(),
      orderType: fulfillmentMode,
      pincode,
      city: location?.city || '',
      lat: location?.lat,
      lng: location?.lng,
      couponCode: discount > 0 || displayDiscount > 0 ? couponCode : '',
      walletUsed: walletUseAmt,
      customerId:
        isAuthenticated && user?.role === 'customer' ? user._id || user.id : undefined,
      clientPrices: Object.fromEntries(
        cart.map((i) => [String(i.productId), Number(i.price)])
      )
    });
    const q = res?.data || res;
    setServerQuote(q);

    if (q?.coupon?.removed || q?.coupon?.valid === false) {
      setDiscount(0);
      setCouponMsg(q.coupon?.message || 'Coupon removed');
    }

    const needsConfirm =
      (q.priceChanges && q.priceChanges.length > 0) ||
      (q.stockCorrections && q.stockCorrections.length > 0);

    if (needsConfirm) {
      const priceLines = (q.priceChanges || [])
        .map(
          (p) =>
            `• ${p.name}: ₹${p.previousPrice} → ₹${p.currentPrice}`
        )
        .join('\n');
      const stockLines = (q.stockCorrections || [])
        .map(
          (s) =>
            `• ${s.name}: qty ${s.requested} → ${s.quantity} (stock ${s.available})`
        )
        .join('\n');
      const msg = [
        'Cart updated before payment. Please confirm:',
        priceLines && `\nPrice changes:\n${priceLines}`,
        stockLines && `\nStock corrections:\n${stockLines}`,
        `\n\nNew items total: ₹${q.itemsTotal}`,
        `\nDelivery: ₹${q.deliveryFee}`,
        `\nPayable: ₹${q.grandTotal}`
      ]
        .filter(Boolean)
        .join('');
      const ok = window.confirm(msg);
      if (!ok) {
        const err = new Error('Checkout cancelled — cart changes not accepted');
        err.cancelled = true;
        throw err;
      }
      applyServerQuote(q);
    } else if (q.minOrderOk === false) {
      throw new Error(q.message || 'Minimum order value not met');
    }

    return q;
  };

  /** Atomic ~10 min hold — only at checkout pay start, never on Add to Cart */
  const holdStock = async () => {
    const storeId = selectedStore?._id || cart[0]?.storeId;
    const res = await reserveOrderStock({
      storeId,
      items: cartStockItems(),
      customerPhone: phone,
      customerId:
        isAuthenticated && user?.role === 'customer' ? user._id || user.id : undefined,
      checkoutToken: checkoutToken || undefined,
      previousReservationId: reservationId || undefined
    });
    const data = res?.data || res;
    const id = data?.reservationId || data?._id || '';
    if (!id) throw new Error('Could not reserve stock');
    const token = data?.checkoutToken || checkoutToken || '';
    setReservationId(id);
    if (token) setCheckoutToken(token);
    persistCheckoutSession({
      reservationId: id,
      checkoutToken: token,
      storeId,
      expiresAt: data?.expiresAt
    });
    return id;
  };

  const handleSubmit = async () => {
    if (!name.trim() || !phone.trim()) {
      setError('Name and phone are required');
      return;
    }
    if (!isPickup && !address.trim()) {
      setError('Delivery address is required');
      return;
    }
    setError('');
    if (step === 'form') {
      setStep('review');
      return;
    }

    setSubmitting(true);
    let holdId = '';
    try {
      await runCheckoutQuoteAndConfirm();
      holdId = await holdStock();
    } catch (err) {
      if (!err.cancelled) {
        setError(err.message || 'Stock unavailable — update cart and try again');
      }
      setSubmitting(false);
      return;
    }

    if (paymentMode === 'ONLINE') {
      setPendingOrder(buildLocalOrder({ paymentMode: 'ONLINE', paymentStatus: 'pending' }));
      setPayOpen(true);
      setSubmitting(false);
      return;
    }

    try {
      await finalizeOrder({
        paymentMode: 'COD',
        paymentStatus: 'pending',
        reservationId: holdId
      });
      onClose();
    } catch {
      await releaseHold(holdId);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOnlinePaid = async (payMeta) => {
    setSubmitting(true);
    setError('');
    try {
      await finalizeOrder({
        paymentMode: payMeta.paymentMode || 'ONLINE',
        paymentStatus: 'paid',
        reservationId,
        paymentAttemptId,
        ...payMeta
      });
      setPayOpen(false);
      setPendingOrder(null);
      onClose();
    } catch (err) {
      setError(err?.message || 'Order failed after payment. Contact support with txn id.');
      throw err;
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckoutClose = async () => {
    await releaseHold();
    onClose();
  };

  const handlePayClose = async () => {
    // Keep attempt in localStorage for refresh recovery; release stock hold
    await releaseHold();
    setPayOpen(false);
    setPendingOrder(null);
  };

  const paymentCheckoutPayload = {
    purpose: 'checkout',
    storeId: selectedStore?._id || cart[0]?.storeId,
    items: cartStockItems(),
    orderType: fulfillmentMode,
    timeSlot: selectedTimeSlot,
    pincode,
    city: location?.city || '',
    lat: location?.lat,
    lng: location?.lng,
    couponCode: displayDiscount > 0 ? couponCode : '',
    walletUsed: walletUseAmt,
    customerId: isAuthenticated && user?.role === 'customer' ? user._id || user.id : undefined,
    customerName: name,
    customerPhone: phone,
    reservationId: reservationId || loadCheckoutSession()?.reservationId || undefined,
    checkoutToken: checkoutToken || loadCheckoutSession()?.checkoutToken || undefined,
    deliveryAddress: isPickup
      ? selectedStore?.address || address || 'Store Pickup'
      : address,
    paymentAttemptId,
    accessToken
  };

  return (
    <>
      {open && !payOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 md:p-4">
          <div className="bg-white rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <span
                  className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                    isPickup
                      ? 'text-amber-700 bg-amber-100'
                      : 'text-indigo-700 bg-indigo-50'
                  }`}
                >
                  {isPickup ? '🏬 Instant Store Pickup' : '⚡ Express Doorstep Delivery'}
                </span>
                <h3 className="font-black text-slate-900 text-lg mt-1">
                  {isPickup ? 'Confirm Pickup & Payment' : 'Delivery Address & Payment'}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCheckoutClose}
                className="w-8 h-8 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
                <p className="text-[10px] font-black uppercase text-slate-500">Seller / Store</p>
                <p className="font-black text-slate-900">{sellerLabel}</p>
                <p className="text-[10px] text-slate-500">{cart.length} item(s) from this seller</p>
              </div>

              {step === 'review' ? (
                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <p className="font-black text-emerald-900">Order review</p>
                  <p>{name} · {phone}</p>
                  <p>{isPickup ? 'Pickup' : address} · PIN {pincode}</p>
                  <p>
                    Items ₹{displayItemsTotal} · Delivery ₹{displayDeliveryFee}
                  </p>
                  {displayDiscount > 0 ? <p>Discount −₹{displayDiscount}</p> : null}
                  {walletUseAmt > 0 ? <p>Wallet −₹{walletUseAmt}</p> : null}
                  {serverQuote?.minOrderOk === false ? (
                    <p className="text-rose-600 font-bold">
                      {serverQuote.message ||
                        `Min order ₹${serverQuote.minOrderValue} — add ₹${serverQuote.remainingForMinOrder}`}
                    </p>
                  ) : null}
                  <p className="font-black text-lg">Pay ₹{payable} · {paymentMode}</p>
                  <button type="button" className="text-[10px] font-bold underline" onClick={() => setStep('form')}>
                    Edit details
                  </button>
                </div>
              ) : null}

              <div>
                <label className="font-bold text-slate-700 block mb-1">Your Full Name *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Mobile Number (For OTP/Call) *</label>
                  <MobileInput value={phone} onChange={(v) => setPhone(v)} required />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">PIN Code *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[1-9][0-9]{5}"
                    title="6-digit Indian PIN code"
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(sanitizeIndianPincode(e.target.value))}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
                  />
                </div>
              </div>

              {isPickup ? (
                <div className="space-y-2">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <strong className="text-amber-900 font-black text-sm">🏬 Store Pickup Location:</strong>
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-200 px-2 py-0.5 rounded-full">
                        Ready in 15 mins
                      </span>
                    </div>
                    <p className="text-slate-800 font-bold text-xs">
                      {selectedStore?.name || cart[0]?.storeName}
                    </p>
                    <p className="text-slate-600 text-[11px]">
                      {selectedStore?.address || 'Local Market'} • PIN: {pincode}
                    </p>
                    <p className="text-emerald-700 font-semibold text-[11px] pt-1">
                      ✓ Zero Delivery Fee applied to this order.
                    </p>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Pickup Notes / Person Name (Optional)</label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-3.5 py-2 text-xs focus:ring-2 focus:ring-indigo-600 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700 block">Delivery Address / Flat / Tower *</label>
                    <span className="text-[10px] text-indigo-600 font-bold">
                      📍 Synced with {location?.city || 'Location'}
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
                  />
                </div>
              )}

              <div className="space-y-2">
                <label className="font-bold text-slate-700 block">Coupon code</label>
                <div className="flex gap-2">
                  <input
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    className="flex-1 border border-slate-200 rounded-xl px-3 py-2 font-bold"
                    placeholder="Enter code"
                  />
                  <button type="button" onClick={applyCoupon} className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold">
                    Apply
                  </button>
                </div>
                {couponMsg ? <p className="text-[10px] font-bold text-slate-600">{couponMsg}</p> : null}
                {isAuthenticated && user?.role === 'customer' && walletBalance > 0 ? (
                  <label className="flex items-center gap-2 font-bold text-slate-700">
                    <input type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />
                    Use wallet (₹{walletBalance} available)
                  </label>
                ) : null}
                {!isPickup && addresses.length > 0 ? (
                  <select
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 font-bold"
                    onChange={(e) => {
                      const a = addresses.find((x) => String(x._id) === e.target.value);
                      if (!a) return;
                      setAddress(
                        [
                          a.flatBuilding,
                          a.streetArea,
                          a.landmark,
                          a.city,
                          a.state
                        ]
                          .filter(Boolean)
                          .join(', ')
                      );
                      setPincode(a.pincode || pincode);
                    }}
                    defaultValue=""
                  >
                    <option value="">Saved addresses…</option>
                    {addresses.map((a) => (
                      <option key={a._id} value={a._id}>
                        {a.fullName || a.tag}: {a.flatBuilding} {a.pincode}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>

              <div>
                <label className="font-bold text-slate-900 block mb-2">Select Payment Method:</label>
                <div className="space-y-2">
                  <label
                    className={`flex items-center justify-between p-3 rounded-2xl border cursor-pointer ${
                      paymentMode === 'COD'
                        ? 'border-indigo-600 bg-indigo-50/40'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="radio"
                        name="paymentMode"
                        value="COD"
                        checked={paymentMode === 'COD'}
                        onChange={() => setPaymentMode('COD')}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      <div>
                        <span className="font-bold text-slate-900 block">💵 Pay on Delivery / Pickup</span>
                        <span className="text-slate-500 text-[11px]">Pay cash or UPI at delivery or store counter</span>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold bg-indigo-600 text-white px-2 py-0.5 rounded-full">
                      POPULAR
                    </span>
                  </label>

                  <label
                    className={`flex items-center justify-between p-3 rounded-2xl border cursor-pointer ${
                      paymentMode === 'ONLINE'
                        ? 'border-indigo-600 bg-indigo-50/40'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="radio"
                        name="paymentMode"
                        value="ONLINE"
                        checked={paymentMode === 'ONLINE'}
                        onChange={() => setPaymentMode('ONLINE')}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      <div>
                        <span className="font-bold text-slate-900 block">
                          Pay online (UPI / Card / Netbanking)
                        </span>
                        <span className="text-slate-500 text-[11px]">
                          Razorpay — GPay, PhonePe, cards & more
                        </span>
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {error && <p className="text-rose-600 font-semibold text-xs">{error}</p>}

              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={handleSubmit}
                className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-2xl font-black text-sm shadow-xl shadow-indigo-600/30 transition flex items-center justify-center gap-2"
              >
                <span>
                  {submitting
                    ? 'Placing Order…'
                    : step === 'form'
                      ? `Review order • ₹${payable}`
                      : paymentMode === 'ONLINE'
                        ? `Pay ₹${payable} online`
                        : `Confirm & place • ₹${payable}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      <PaymentModal
        open={payOpen}
        amount={payable}
        orderPreview={pendingOrder}
        customer={{ name, phone, email: user?.email || '' }}
        checkoutPayload={paymentCheckoutPayload}
        onClose={handlePayClose}
        onPaid={handleOnlinePaid}
        onAttemptCreated={(id, token) => {
          setPaymentAttemptId(id);
          if (token) setAccessToken(token);
          persistPaymentAttempt({
            paymentAttemptId: id,
            accessToken: token || accessToken,
            reservationId,
            at: Date.now()
          });
        }}
      />
    </>
  );
}
