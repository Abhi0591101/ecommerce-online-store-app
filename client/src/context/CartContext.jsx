import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { getCategories, getProducts, getStores, API_BASE } from '../services/api';
import { loadCartState, persistCartState } from '../utils/offlineStore';

const CartContext = createContext(null);

export { API_BASE };

export async function fetchLiveCatalog({
  lat = 28.628,
  lng = 77.3649,
  pincode,
  city,
  radiusKm = 40,
  category,
  search
} = {}) {
  const loc = { lat, lng, pincode, city, radiusKm };
  const [categories, products, stores] = await Promise.all([
    getCategories(),
    getProducts({ category, search, ...loc }),
    getStores(loc)
  ]);
  return {
    categories: categories?.data || [],
    products: products?.data || [],
    stores: stores?.data || [],
    apiOnline: true
  };
}

const EXPRESS_SLOT = '⚡ Express Delivery (15-25 Mins)';
const PICKUP_SLOT = '🏬 Instant Store Pickup (Ready in 15 mins)';

const TIME_SLOTS = [
  { id: 'slot-1', type: 'delivery', label: EXPRESS_SLOT, tag: 'FASTEST' },
  { id: 'slot-2', type: 'delivery', label: '🕒 Evening Slot (06:00 PM - 08:00 PM)', tag: 'POPULAR' },
  { id: 'slot-3', type: 'delivery', label: '🌅 Tomorrow Morning (07:00 AM - 09:00 AM)', tag: 'SAVER' },
  { id: 'slot-4', type: 'pickup', label: PICKUP_SLOT, tag: 'NO WAIT' },
  { id: 'slot-5', type: 'pickup', label: '📦 Evening Pickup (07:00 PM - 09:00 PM)', tag: 'FLEXIBLE' }
];

export function CartProvider({ children }) {
  const initial = loadCartState();
  const [cart, setCart] = useState(initial.cart);
  const [fulfillmentMode, setFulfillmentMode] = useState(initial.fulfillmentMode || 'delivery');
  const [selectedTimeSlot, setSelectedTimeSlot] = useState(
    initial.selectedTimeSlot || EXPRESS_SLOT
  );
  const [selectedStore, setSelectedStore] = useState(initial.selectedStore);

  useEffect(() => {
    persistCartState({ cart, selectedStore, fulfillmentMode, selectedTimeSlot });
  }, [cart, selectedStore, fulfillmentMode, selectedTimeSlot]);

  const clearCart = () => {
    setCart([]);
    setSelectedStore(null);
  };

  const addToCart = (product, store, customPrice = null) => {
    if (!product || !store) return false;

    const storeId = store._id || store.storeId || store.id;
    const storeName = store.name || store.storeName;
    const productId = product._id || product.id;
    const price =
      customPrice !== null && customPrice !== undefined
        ? customPrice
        : product.lowestPrice ?? store.itemPrice ?? product.mrp;

    if (cart.length > 0 && cart[0].storeId !== storeId) {
      const confirmed = window.confirm(
        `Your cart already contains items from "${cart[0].storeName}". Would you like to clear cart and add items from "${storeName}"?`
      );
      if (!confirmed) return false;
      setCart([]);
    }

    setSelectedStore({
      _id: storeId,
      name: storeName,
      baseDeliveryFee: store.baseDeliveryFee ?? store.deliveryFee ?? 0,
      freeDeliveryAbove: store.freeDeliveryAbove ?? 0,
      estDeliveryMins: store.estDeliveryMins ?? 0,
      address: store.address,
      phone: store.phone,
      lat: store.lat,
      lng: store.lng
    });

    setCart((prev) => {
      const existingIndex = prev.findIndex(
        (item) => item.productId === productId && item.storeId === storeId
      );

      if (existingIndex > -1) {
        const next = [...prev];
        next[existingIndex] = {
          ...next[existingIndex],
          quantity: next[existingIndex].quantity + 1
        };
        return next;
      }

      return [
        ...prev,
        {
          productId,
          name: product.name,
          photoUrl: product.photoUrl,
          unit: product.unit,
          price,
          mrp: product.mrp,
          quantity: 1,
          storeId,
          storeName,
          deliveryFee: store.baseDeliveryFee ?? store.deliveryFee ?? 0
        }
      ];
    });

    return true;
  };

  const updateCartQty = (productId, delta) => {
    setCart((prev) => {
      const next = prev
        .map((item) =>
          item.productId === productId
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0);

      if (next.length === 0) {
        setSelectedStore(null);
      }
      return next;
    });
  };

  const setCartItemQty = (productId, quantity) => {
    const qty = Math.floor(Number(quantity) || 0);
    setCart((prev) => {
      const next = prev
        .map((item) =>
          String(item.productId) === String(productId)
            ? { ...item, quantity: qty }
            : item
        )
        .filter((item) => item.quantity > 0);
      if (next.length === 0) setSelectedStore(null);
      return next;
    });
  };

  /**
   * Apply server quote: DB prices, stock clamps, remove unavailable, sync delivery fee.
   * Returns summary for confirmation UI.
   */
  const applyServerQuote = (quote) => {
    if (!quote?.lines) return { priceChanges: [], stockCorrections: [], removed: [] };
    const byId = new Map(quote.lines.map((l) => [String(l.productId), l]));
    const removed = [];
    const priceChanges = quote.priceChanges || [];
    const stockCorrections = quote.stockCorrections || [];

    setCart((prev) => {
      const next = [];
      for (const item of prev) {
        const line = byId.get(String(item.productId));
        if (!line || !line.ok || line.unavailable || line.quantity <= 0) {
          removed.push({ productId: item.productId, name: item.name });
          continue;
        }
        next.push({
          ...item,
          name: line.name || item.name,
          price: line.unitPrice,
          quantity: line.quantity,
          unit: line.unitSpec || item.unit
        });
      }
      if (next.length === 0) setSelectedStore(null);
      return next;
    });

    if (quote.store || quote.deliveryFee != null) {
      setSelectedStore((prev) =>
        prev
          ? {
              ...prev,
              baseDeliveryFee:
                quote.policy?.charge ?? prev.baseDeliveryFee,
              freeDeliveryAbove:
                quote.policy?.freeDeliveryAbove ?? prev.freeDeliveryAbove,
              serverDeliveryFee: quote.deliveryFee,
              minOrderValue: quote.minOrderValue || 0
            }
          : prev
      );
    }

    return { priceChanges, stockCorrections, removed, quote };
  };

  const removeFromCart = (productId) => {
    setCart((prev) => {
      const next = prev.filter((item) => item.productId !== productId);
      if (next.length === 0) setSelectedStore(null);
      return next;
    });
  };

  const setOrderType = (mode) => {
    const nextMode = mode === 'pickup' ? 'pickup' : 'delivery';
    setFulfillmentMode(nextMode);
    setSelectedTimeSlot(nextMode === 'pickup' ? PICKUP_SLOT : EXPRESS_SLOT);
  };

  const totals = useMemo(() => {
    const itemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);
    const itemsTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const mrpTotal = cart.reduce((sum, item) => sum + item.mrp * item.quantity, 0);
    const savings = Math.max(0, mrpTotal - itemsTotal);

    let deliveryFee = 0;
    if (fulfillmentMode !== 'pickup') {
      if (selectedStore?.serverDeliveryFee != null) {
        deliveryFee = Number(selectedStore.serverDeliveryFee) || 0;
      } else {
        deliveryFee =
          selectedStore?.baseDeliveryFee ??
          cart[0]?.deliveryFee ??
          0;

        if (
          selectedStore &&
          Number(selectedStore.freeDeliveryAbove) > 0 &&
          itemsTotal >= Number(selectedStore.freeDeliveryAbove)
        ) {
          deliveryFee = 0;
        }
      }
    }

    return {
      itemsCount,
      itemsTotal,
      mrpTotal,
      savings,
      deliveryFee,
      grandTotal: itemsTotal + deliveryFee,
      minOrderValue: Number(selectedStore?.minOrderValue) || 0
    };
  }, [cart, fulfillmentMode, selectedTimeSlot, selectedStore]);

  const buildCheckoutPayload = (customer = {}) => ({
    storeId: selectedStore?._id || cart[0]?.storeId,
    items: cart.map((item) => ({
      productId: item.productId,
      productName: item.name,
      name: item.name,
      unitSpec: item.unit,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.price,
      price: item.price
    })),
    orderType: fulfillmentMode,
    timeSlot: selectedTimeSlot,
    deliveryFee: totals.deliveryFee,
    customerName: customer.name,
    customerPhone: customer.phone,
    deliveryAddress:
      fulfillmentMode === 'pickup'
        ? selectedStore?.address || 'Store Pickup'
        : customer.address,
    pincode: customer.pincode || '',
    paymentMode: customer.paymentMode || 'COD',
    customerId: customer.customerId,
    couponCode: customer.couponCode || '',
    discountAmount: customer.discountAmount || 0,
    walletUsed: customer.walletUsed || 0,
    paymentTxnId: customer.paymentTxnId || '',
    razorpayOrderId: customer.razorpayOrderId || '',
    razorpayPaymentId: customer.razorpayPaymentId || '',
    reservationId: customer.reservationId || '',
    checkoutToken: customer.checkoutToken || '',
    paymentAttemptId: customer.paymentAttemptId || '',
    city: customer.city || '',
    lat: customer.lat,
    lng: customer.lng
  });

  const value = {
    cart,
    selectedStore,
    fulfillmentMode,
    orderType: fulfillmentMode,
    selectedTimeSlot,
    timeSlots: TIME_SLOTS,
    totals,
    addToCart,
    updateCartQty,
    setCartItemQty,
    applyServerQuote,
    removeFromCart,
    clearCart,
    setFulfillmentMode: setOrderType,
    setOrderType,
    setSelectedTimeSlot,
    buildCheckoutPayload,
    apiBase: API_BASE,
    fetchLiveCatalog
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return ctx;
}

export default CartContext;
