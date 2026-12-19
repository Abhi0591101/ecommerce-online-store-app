import { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { trackDelivery } from '../services/api';
import { getSocket, joinOrderRoom, leaveOrderRoom } from '../services/socket';

const STATUS_LABEL = {
  offered: 'Waiting for a delivery partner to accept…',
  assigned: 'Delivery partner assigned',
  accepted: 'Rider accepted — heading to store',
  reached_pickup: 'Rider reached the store',
  arrived_at_store: 'Rider reached the store',
  picked_up: 'Order picked up',
  on_the_way: 'Rider is on the way to you',
  out_for_delivery: 'Out for delivery',
  reached_customer: 'Rider has arrived at your doorstep',
  delivered: 'Order delivered successfully',
  cancelled: 'Delivery cancelled',
  rejected: 'Waiting for another delivery partner…'
};

const digitsOnly = (phone) => String(phone || '').replace(/\D/g, '');

const vehicleLabel = (delivery) => {
  const raw = String(delivery?.driverVehicle || '').trim();
  if (raw) return raw;
  return '';
};

const statusMessage = (delivery, driverName) => {
  if (!delivery) return 'Loading delivery status…';
  if (delivery.status === 'delivered') return 'Order delivered successfully';
  if (!delivery.hasDriver && ['offered', 'rejected'].includes(delivery.status)) {
    return STATUS_LABEL[delivery.status] || 'Waiting for a delivery partner…';
  }
  const base = STATUS_LABEL[delivery.status] || `Status: ${delivery.status}`;
  if (driverName && delivery.status !== 'offered') {
    return base.replace(/^Rider/, `Rider ${driverName}`);
  }
  return driverName ? `${driverName} — ${base}` : base;
};

export default function LiveTrackingModal({ open, order, onClose }) {
  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  const bikeMarker = useRef(null);
  const storeMarker = useRef(null);
  const homeMarker = useRef(null);
  const routeLine = useRef(null);
  const completedRef = useRef(false);

  const [otpCode, setOtpCode] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storePhone, setStorePhone] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [driverPlate, setDriverPlate] = useState('');
  const [driverAvatar, setDriverAvatar] = useState('');
  const [deliveryStatus, setDeliveryStatus] = useState('');
  const [hasDriver, setHasDriver] = useState(false);
  const [etaMins, setEtaMins] = useState(null);
  const [etaStatus, setEtaStatus] = useState('Loading…');
  const [completed, setCompleted] = useState(false);
  const [liveGps, setLiveGps] = useState(false);
  const [coords, setCoords] = useState({
    storeLat: null,
    storeLng: null,
    customerLat: null,
    customerLng: null,
    riderLat: null,
    riderLng: null
  });

  const applyTrackPayload = useCallback((data, fallbackOrder) => {
    if (!data) return;
    const d = data.delivery || {};
    const store = data.store || {};
    const name = String(d.driverName || '').trim();
    const phone = String(d.driverPhone || '').trim();
    const assigned = Boolean(d.hasDriver || name);

    setOtpCode(String(data.otpCode || fallbackOrder?.otpCode || fallbackOrder?.otp || ''));
    setStoreName(store.name || fallbackOrder?.storeName || '');
    setStorePhone(store.phone || '');
    setDriverName(name);
    setDriverPhone(phone);
    setDriverPlate(vehicleLabel(d));
    setDriverAvatar(String(d.driverAvatar || '').trim());
    setDeliveryStatus(d.status || '');
    setHasDriver(assigned);
    setEtaMins(d.etaMins != null && Number.isFinite(Number(d.etaMins)) ? Number(d.etaMins) : null);
    setEtaStatus(statusMessage({ ...d, hasDriver: assigned }, name));

    if (d.status === 'delivered' || data.orderStatus === 'completed' || data.orderStatus === 'delivered') {
      completedRef.current = true;
      setCompleted(true);
      setEtaMins(0);
      setEtaStatus('Order delivered successfully');
    }

    const storeLat =
      store.lat != null
        ? Number(store.lat)
        : fallbackOrder?.storeLat != null
          ? Number(fallbackOrder.storeLat)
          : null;
    const storeLng =
      store.lng != null
        ? Number(store.lng)
        : fallbackOrder?.storeLng != null
          ? Number(fallbackOrder.storeLng)
          : null;
    const customerLat =
      fallbackOrder?.customerLat != null ? Number(fallbackOrder.customerLat) : null;
    const customerLng =
      fallbackOrder?.customerLng != null ? Number(fallbackOrder.customerLng) : null;

    const riderLat = d.currentLat != null ? Number(d.currentLat) : null;
    const riderLng = d.currentLng != null ? Number(d.currentLng) : null;
    const hasRiderPing =
      assigned &&
      riderLat != null &&
      riderLng != null &&
      Number.isFinite(riderLat) &&
      Number.isFinite(riderLng);

    setCoords((prev) => ({
      storeLat: Number.isFinite(storeLat) ? storeLat : prev.storeLat,
      storeLng: Number.isFinite(storeLng) ? storeLng : prev.storeLng,
      customerLat: Number.isFinite(customerLat) ? customerLat : prev.customerLat,
      customerLng: Number.isFinite(customerLng) ? customerLng : prev.customerLng,
      riderLat: hasRiderPing ? riderLat : prev.riderLat,
      riderLng: hasRiderPing ? riderLng : prev.riderLng
    }));

    if (hasRiderPing) setLiveGps(true);
  }, []);

  // Init + poll + sockets
  useEffect(() => {
    if (!open || !order) return undefined;

    completedRef.current = false;
    setCompleted(false);
    setLiveGps(false);
    setHasDriver(false);
    setDriverName('');
    setDriverPhone('');
    setDriverPlate('');
    setDriverAvatar('');
    setDeliveryStatus('offered');
    setEtaMins(null);
    setEtaStatus('Waiting for a delivery partner to accept…');
    setOtpCode(order.otpCode || order.otp || '');
    setStoreName(order.storeName || '');
    setCoords({
      storeLat: order.storeLat != null ? Number(order.storeLat) : null,
      storeLng: order.storeLng != null ? Number(order.storeLng) : null,
      customerLat: order.customerLat != null ? Number(order.customerLat) : null,
      customerLng: order.customerLng != null ? Number(order.customerLng) : null,
      riderLat: null,
      riderLng: null
    });

    let cancelled = false;
    const orderRoomId = order._id || order.id || order.orderNumber;
    joinOrderRoom(orderRoomId, order.viewToken);

    const socket = getSocket();

    const hydrate = async () => {
      if (!order.orderNumber) return;
      try {
        const res = await trackDelivery(order.orderNumber);
        if (!cancelled) applyTrackPayload(res?.data, order);
      } catch {
        if (!cancelled) {
          setEtaStatus(
            order.orderType === 'pickup'
              ? 'Store pickup — no rider required'
              : 'Waiting for a delivery partner to accept…'
          );
        }
      }
    };

    hydrate();
    const poll = setInterval(hydrate, 8000);

    const onDriverLocation = (payload) => {
      if (!payload?.lat || !payload?.lng) return;
      setLiveGps(true);
      setCoords((prev) => ({
        ...prev,
        riderLat: Number(payload.lat),
        riderLng: Number(payload.lng)
      }));
      if (payload.etaMins != null) {
        setEtaMins(Number(payload.etaMins));
      }
      setDriverName((prev) => {
        const n = payload.driverName || prev;
        setEtaStatus(
          n
            ? `Rider ${n} is on the way${payload.etaMins != null ? ` (${payload.etaMins} mins)` : ''}`
            : `Rider is on the way${payload.etaMins != null ? ` (${payload.etaMins} mins)` : ''}`
        );
        return n;
      });
    };

    const onAssigned = (payload) => {
      if (payload?.driverName) setDriverName(payload.driverName);
      if (payload?.driverPhone) setDriverPhone(payload.driverPhone);
      if (payload?.driverVehicle) setDriverPlate(payload.driverVehicle);
      setHasDriver(true);
      setDeliveryStatus(payload?.status || 'accepted');
      setEtaStatus(
        payload?.driverName
          ? `Rider ${payload.driverName} accepted — heading to store`
          : 'Delivery partner assigned'
      );
      hydrate();
    };

    const onCompleted = () => {
      completedRef.current = true;
      setCompleted(true);
      setEtaMins(0);
      setEtaStatus('Order delivered successfully');
    };

    socket.on('driver:location', onDriverLocation);
    socket.on('delivery:location', onDriverLocation);
    socket.on('delivery:assigned', onAssigned);
    socket.on('order:completed', onCompleted);
    socket.on('delivery:completed', onCompleted);
    socket.on('delivery:revoked', hydrate);
    socket.on('delivery:status', hydrate);
    socket.on('order:status', hydrate);

    return () => {
      cancelled = true;
      clearInterval(poll);
      socket.off('driver:location', onDriverLocation);
      socket.off('delivery:location', onDriverLocation);
      socket.off('delivery:assigned', onAssigned);
      socket.off('order:completed', onCompleted);
      socket.off('delivery:completed', onCompleted);
      socket.off('delivery:revoked', hydrate);
      socket.off('delivery:status', hydrate);
      socket.off('order:status', hydrate);
      leaveOrderRoom(orderRoomId);
    };
  }, [open, order, applyTrackPayload]);

  // Map: real markers only — no fake rider animation
  useEffect(() => {
    if (!open || !mapRef.current) return undefined;

    const { storeLat, storeLng, customerLat, customerLng, riderLat, riderLng } = coords;
    const hasStore = storeLat != null && storeLng != null && Number.isFinite(storeLat) && Number.isFinite(storeLng);
    const hasHome =
      customerLat != null &&
      customerLng != null &&
      Number.isFinite(customerLat) &&
      Number.isFinite(customerLng);
    const hasRider =
      liveGps &&
      riderLat != null &&
      riderLng != null &&
      Number.isFinite(riderLat) &&
      Number.isFinite(riderLng);

    if (!mapInstance.current) {
      const center = hasStore
        ? [storeLat, storeLng]
        : hasHome
          ? [customerLat, customerLng]
          : hasRider
            ? [riderLat, riderLng]
            : null;
      if (!center) return undefined;

      const map = L.map(mapRef.current, {
        zoomControl: false,
        attributionControl: false
      }).setView(center, 15);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
      mapInstance.current = map;
    }

    const map = mapInstance.current;
    const bounds = [];

    const storeIcon = L.divIcon({
      className: 'store-custom-pin',
      html: `<div class="relative flex items-center justify-center">
        <div class="w-10 h-10 bg-emerald-600 text-white rounded-full flex items-center justify-center shadow-lg border-2 border-white text-lg">🏬</div>
        <span class="absolute -bottom-5 bg-slate-900 text-white text-[10px] font-bold px-1.5 py-0.5 rounded shadow">STORE</span>
      </div>`,
      iconSize: [40, 40],
      iconAnchor: [20, 20]
    });

    const customerIcon = L.divIcon({
      className: 'customer-custom-pin',
      html: `<div class="relative flex items-center justify-center">
        <div class="w-10 h-10 bg-rose-600 text-white rounded-full flex items-center justify-center shadow-lg border-2 border-white text-lg">🏠</div>
        <span class="absolute -bottom-5 bg-slate-900 text-white text-[10px] font-bold px-1.5 py-0.5 rounded shadow whitespace-nowrap">YOUR HOME</span>
      </div>`,
      iconSize: [40, 40],
      iconAnchor: [20, 20]
    });

    const bikeIcon = L.divIcon({
      className: 'bike-marker-icon',
      html: `<div class="w-12 h-12 bg-amber-500 text-slate-950 rounded-full flex items-center justify-center shadow-2xl border-2 border-white text-xl">🛵</div>`,
      iconSize: [48, 48],
      iconAnchor: [24, 24]
    });

    if (hasStore) {
      if (storeMarker.current) storeMarker.current.setLatLng([storeLat, storeLng]);
      else storeMarker.current = L.marker([storeLat, storeLng], { icon: storeIcon }).addTo(map);
      bounds.push([storeLat, storeLng]);
    }

    if (hasHome) {
      if (homeMarker.current) homeMarker.current.setLatLng([customerLat, customerLng]);
      else homeMarker.current = L.marker([customerLat, customerLng], { icon: customerIcon }).addTo(map);
      bounds.push([customerLat, customerLng]);
    }

    if (hasStore && hasHome) {
      const latlngs = [
        [storeLat, storeLng],
        [customerLat, customerLng]
      ];
      if (routeLine.current) routeLine.current.setLatLngs(latlngs);
      else {
        routeLine.current = L.polyline(latlngs, {
          color: '#059669',
          weight: 4,
          opacity: 0.7,
          dashArray: '8, 8'
        }).addTo(map);
      }
    }

    if (hasRider) {
      if (bikeMarker.current) {
        bikeMarker.current.setLatLng([riderLat, riderLng]);
      } else {
        bikeMarker.current = L.marker([riderLat, riderLng], { icon: bikeIcon }).addTo(map);
      }
      bounds.push([riderLat, riderLng]);
      map.panTo([riderLat, riderLng], { animate: true });
    } else if (bikeMarker.current) {
      map.removeLayer(bikeMarker.current);
      bikeMarker.current = null;
    }

    if (bounds.length >= 2) {
      map.fitBounds(bounds, { padding: [40, 40] });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 15);
    }

    return undefined;
  }, [open, coords, liveGps]);

  useEffect(() => {
    if (!open) {
      if (mapInstance.current) {
        mapInstance.current.remove();
        mapInstance.current = null;
      }
      bikeMarker.current = null;
      storeMarker.current = null;
      homeMarker.current = null;
      routeLine.current = null;
    }
  }, [open]);

  if (!open || !order) return null;

  const callPhone = driverPhone || storePhone;
  const waPhone = digitsOnly(callPhone);
  const waLink =
    waPhone.length >= 10
      ? `https://wa.me/91${waPhone.slice(-10)}?text=${encodeURIComponent(
          `Hi, tracking my Japto.in order ${order.orderNumber || ''}`
        )}`
      : '';

  const avatarInitial = (driverName || storeName || '?').trim().charAt(0).toUpperCase();

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col h-[92vh] max-h-[800px]">
        <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center font-black">
              🛵
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-black text-sm md:text-base">Live Order & Rider GPS Tracking</h3>
                <span
                  className={`w-2 h-2 rounded-full ${
                    completed ? 'bg-emerald-400' : 'bg-emerald-400 animate-ping'
                  }`}
                />
              </div>
              <p className="text-xs text-slate-400">
                Order:{' '}
                <span className="font-mono font-bold text-white">{order.orderNumber}</span>
                {liveGps && !completed ? (
                  <span className="ml-2 text-emerald-400 font-bold">• Live GPS</span>
                ) : hasDriver && !completed ? (
                  <span className="ml-2 text-sky-400 font-bold">• Rider assigned</span>
                ) : !completed ? (
                  <span className="ml-2 text-amber-400 font-bold">• Awaiting rider</span>
                ) : null}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center font-bold"
          >
            ✕
          </button>
        </div>

        <div
          className={`${
            completed ? 'bg-emerald-400' : 'bg-amber-400'
          } text-slate-950 p-3 px-4 flex items-center justify-between font-bold text-xs md:text-sm gap-3`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base">{completed ? '✅' : '⚡'}</span>
            <span className="truncate">{etaStatus}</span>
            {!completed && etaMins != null ? (
              <span className="hidden sm:inline text-[10px] font-black bg-slate-950/10 px-2 py-0.5 rounded-lg">
                ETA {etaMins}m
              </span>
            ) : null}
          </div>
          <div className="bg-slate-950 text-white text-xs px-3 py-1.5 rounded-xl shrink-0 shadow">
            OTP:{' '}
            <span className="font-mono font-black text-amber-400 text-sm tracking-[0.2em]">
              {otpCode || '—'}
            </span>
          </div>
        </div>

        <div ref={mapRef} className="w-full flex-grow relative bg-slate-100 min-h-[280px]">
          {!coords.storeLat && !coords.customerLat && !coords.riderLat ? (
            <div className="absolute inset-0 flex items-center justify-center text-xs font-bold text-slate-500 z-[500] pointer-events-none">
              Map location not available yet
            </div>
          ) : null}
        </div>

        <div className="p-4 bg-white border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3 w-full sm:w-auto min-w-0">
            {driverAvatar ? (
              <img
                src={driverAvatar}
                className="w-12 h-12 rounded-2xl object-cover border flex-shrink-0"
                alt={driverName || 'Rider'}
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-slate-200 text-slate-700 flex items-center justify-center font-black text-lg border flex-shrink-0">
                {hasDriver ? avatarInitial : '🛵'}
              </div>
            )}
            <div className="min-w-0">
              <h4 className="font-bold text-slate-900 text-sm truncate">
                {hasDriver && driverName
                  ? driverName
                  : deliveryStatus === 'delivered'
                    ? 'Delivered'
                    : 'Finding delivery partner…'}
              </h4>
              {driverPlate ? (
                <p className="text-xs text-slate-500 font-mono truncate">{driverPlate}</p>
              ) : hasDriver ? (
                <p className="text-xs text-slate-400">Vehicle details pending</p>
              ) : (
                <p className="text-xs text-slate-400">No rider assigned yet</p>
              )}
              {storeName ? (
                <p className="text-[11px] text-indigo-700 font-medium truncate">
                  Fulfilling Store: <strong>{storeName}</strong>
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={!callPhone}
              onClick={() => {
                if (callPhone) window.location.href = `tel:${digitsOnly(callPhone)}`;
              }}
              className="flex-1 sm:flex-none px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:pointer-events-none text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition"
            >
              📞 {hasDriver ? 'Call Rider' : storePhone ? 'Call Store' : 'Call'}
            </button>
            <button
              type="button"
              disabled={!waLink}
              onClick={() => {
                if (waLink) window.open(waLink, '_blank');
              }}
              className="flex-1 sm:flex-none px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition"
            >
              💬 WhatsApp
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
