import { useCallback, useEffect, useMemo, useState } from 'react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import { useAuth } from '../context/AuthContext';
import { usePlatform } from '../context/PlatformContext';
import NotificationBell from '../components/NotificationBell';
import SearchableSelect from '../components/SearchableSelect';
import SellerItListingCheckout from '../components/SellerItListingCheckout';
import SellerPaymentHistory from '../components/SellerPaymentHistory';
import UnitPackFields from '../components/UnitPackFields';
import UploadLimitHint from '../components/UploadLimitHint';
import MobileInput from '../components/MobileInput';
import {
  createProduct,
  createSupportRequest,
  getMyStore,
  getNotifications,
  getOrders,
  getReviews,
  getSellerDashboard,
  getSellerProducts,
  getSellerReports,
  getSupportRequests,
  markAllNotificationsRead,
  markNotificationRead,
  toggleStoreStatus,
  updateOrderStatus,
  updateStore,
  updateStorePricing,
  uploadPublicFile,
  upsertPricingMatrix
} from '../services/api';
import { prepareUploadFile } from '../utils/imageCompress';
import { sanitizeIndianMobile, sanitizeIndianPincode } from '../utils/inputSanitize';

const SELLER_DOC_TYPES = [
  { value: 'panDocUrl', label: 'PAN card' },
  { value: 'gstDocUrl', label: 'GST certificate' },
  { value: 'enrollmentDocUrl', label: 'Enrollment certificate' },
  { value: 'bankProofUrl', label: 'Bank proof' },
  { value: 'fssaiDocUrl', label: 'FSSAI licence' },
  { value: 'photoUrl', label: 'Store photo' }
];

const TABS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'products', label: 'Products' },
  { id: 'orders', label: 'Orders' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'earnings', label: 'Earnings' },
  { id: 'payments', label: 'Payments' },
  { id: 'reports', label: 'Reports' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'support', label: 'Support' },
  { id: 'notifications', label: 'Alerts' }
];

const DEFAULT_IMG =
  'https://images.unsplash.com/photo-1542838132-92c53300491e?w=200&auto=format&fit=crop&q=80';

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

export default function SellerPanel({ onNavigateCustomer, onLogout }) {
  const { user } = useAuth();
  const {
    mainCategories,
    subcategoriesOf,
    updateOrderStatus: updateLocalOrder,
    setStoreOnline
  } = usePlatform();

  const [tab, setTab] = useState(() => {
    try {
      return sessionStorage.getItem('japto_seller_tab') || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });

  useEffect(() => {
    try {
      sessionStorage.setItem('japto_seller_tab', tab);
    } catch {
      /* ignore */
    }
  }, [tab]);
  const [store, setStore] = useState(null);
  const [flash, setFlash] = useState('');
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState(null);
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [supportList, setSupportList] = useState([]);
  const [reportRange, setReportRange] = useState('daily');
  const [reportRows, setReportRows] = useState([]);
  const [productMode, setProductMode] = useState('list'); // list | master | new
  const [listingModeSaving, setListingModeSaving] = useState(false);
  const [mainCat, setMainCat] = useState('');
  const [subCat, setSubCat] = useState('');
  const [productPhotos, setProductPhotos] = useState([]); // uploaded image URLs
  const [productPhotosUploading, setProductPhotosUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [masterPickId, setMasterPickId] = useState('');
  const [masterPrice, setMasterPrice] = useState('');
  const [masterStock, setMasterStock] = useState('50');
  const [supportType, setSupportType] = useState('profile');
  const [promotersReq, setPromotersReq] = useState({
    promoter1Name: '',
    promoter1Phone: '',
    promoter2Name: '',
    promoter2Phone: ''
  });
  const [addressReq, setAddressReq] = useState({
    address: '',
    pincode: '',
    city: '',
    lat: '',
    lng: ''
  });
  const [docReqType, setDocReqType] = useState('');
  const [docReqUrl, setDocReqUrl] = useState('');
  const [docUploading, setDocUploading] = useState(false);
  const [productDetail, setProductDetail] = useState(null); // selected product for full view
  const [productZoomUrl, setProductZoomUrl] = useState('');

  const notify = (msg) => {
    setFlash(msg);
    const ms = String(msg || '').length > 80 ? 8000 : 2800;
    setTimeout(() => setFlash(''), ms);
  };

  const sellerCanGoOnline = useMemo(() => {
    if (!store) return false;
    if (store.status !== 'approved') return false;
    if (store.isActive === false) return false;
    const panOk = Boolean(store.panNumber && store.panDocUrl);
    const bankOk = Boolean(store.bankAccount && store.ifsc && store.bankProofUrl);
    const taxOk = Boolean(
      ((store.gstNumber || store.gstin) && store.gstDocUrl) ||
        (store.enrollmentNumber && store.enrollmentDocUrl)
    );
    const foodOk = !store.dealsInFood || Boolean(store.fssai && store.fssaiDocUrl);
    return panOk && bankOk && taxOk && foodOk;
  }, [store]);

  const onlineBlockedReason = useMemo(() => {
    if (!store) return '';
    if (store.status === 'rejected') return 'Rejected by Admin — cannot go online';
    if (store.status !== 'approved') return 'Admin approval required before going online';
    if (store.isActive === false) return 'Store inactive — contact Admin to reactivate';
    if (!sellerCanGoOnline) return 'Complete KYC before going online';
    return '';
  }, [store, sellerCanGoOnline]);

  const handleToggleOnline = async () => {
    if (!store?._id || togglingOnline) return;
    const goingOnline = !store.isOnline;
    if (goingOnline && onlineBlockedReason) {
      notify(onlineBlockedReason);
      return;
    }
    setTogglingOnline(true);
    try {
      const res = await toggleStoreStatus(store._id);
      const nextOnline = !!res?.data?.isOnline;
      setStore((prev) => (prev ? { ...prev, isOnline: nextOnline } : prev));
      if (typeof setStoreOnline === 'function') {
        setStoreOnline(store._id, nextOnline);
      }
      notify(
        nextOnline
          ? 'Store is ONLINE — customers can see your products'
          : 'Store is OFFLINE — catalog hidden for customers'
      );
    } catch (err) {
      notify(err.message || 'Could not update online status');
    } finally {
      setTogglingOnline(false);
    }
  };

  const storeId = store?._id;
  const listingMode = store?.productListingMode === 'it_team' ? 'it_team' : 'self';

  useEffect(() => {
    if (listingMode === 'it_team' && (productMode === 'master' || productMode === 'new')) {
      setProductMode('list');
    }
  }, [listingMode, productMode]);

  const setListingMode = async (mode) => {
    if (!storeId || listingModeSaving || mode === listingMode) return;
    if (!['self', 'it_team'].includes(mode)) return;
    setListingModeSaving(true);
    try {
      const res = await updateStore(storeId, { productListingMode: mode });
      setStore((prev) =>
        prev
          ? { ...prev, productListingMode: res?.data?.productListingMode || mode }
          : prev
      );
      if (mode === 'it_team') setProductMode('list');
      notify(
        mode === 'it_team'
          ? 'IT team listing selected — Master Catalogue hidden'
          : 'Self listing selected — you can use Master Catalogue'
      );
    } catch (err) {
      notify(err.message || 'Could not update listing preference');
    } finally {
      setListingModeSaving(false);
    }
  };

  const subOptions = useMemo(() => {
    if (!mainCat) return [];
    return subcategoriesOf(mainCat).filter((c) => c.isActive !== false);
  }, [mainCat, subcategoriesOf]);

  useEffect(() => {
    if (!mainCat && mainCategories.length) setMainCat(mainCategories[0].slug);
  }, [mainCategories, mainCat]);

  useEffect(() => {
    if (!subOptions.length) {
      setSubCat('');
      return;
    }
    if (!subOptions.some((s) => s.slug === subCat)) setSubCat(subOptions[0].slug);
  }, [subOptions, subCat]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const storeRes = await getMyStore();
      const myStore = storeRes.data;
      setStore(myStore);
      if (!myStore?._id) return;

      const sid = myStore._id;
      const [dash, prods, ords, revs, notes, support, reports] = await Promise.all([
        getSellerDashboard({ storeId: sid }).catch(() => ({ data: null })),
        getSellerProducts({ storeId: sid }).catch(() => ({ data: [] })),
        getOrders({ storeId: sid }).catch(() => ({ data: [] })),
        getReviews({ storeId: sid }).catch(() => ({ data: [] })),
        getNotifications().catch(() => ({ data: [] })),
        getSupportRequests().catch(() => ({ data: [] })),
        getSellerReports({ storeId: sid, range: reportRange }).catch(() => ({ data: { rows: [] } }))
      ]);

      setDashboard(dash.data || null);
      setProducts(prods.data || []);
      setOrders(ords.data || []);
      setReviews(revs.data || []);
      setNotifications(notes.data || []);
      setSupportList(support.data || []);
      setReportRows(reports.data?.rows || []);
    } catch (err) {
      notify(err.message || 'Failed to load seller panel');
    } finally {
      setLoading(false);
    }
  }, [reportRange]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const myOrders = useMemo(
    () => orders.filter((o) => String(o.storeId?._id || o.storeId) === String(storeId)),
    [orders, storeId]
  );

  const activeOrders = myOrders.filter((o) =>
    ['placed', 'accepted', 'packing', 'ready_for_pickup', 'out_for_delivery'].includes(o.status)
  );
  const pastOrders = myOrders.filter((o) =>
    ['completed', 'cancelled', 'rejected'].includes(o.status)
  );

  const unreadCount = notifications.filter((n) => !n.read).length;

  const patchOrder = async (order, status, extra = {}) => {
    try {
      await updateOrderStatus(order._id || order.orderNumber, status, extra);
      updateLocalOrder?.(order.orderNumber || order._id, status);
      notify(`Order ${order.orderNumber} → ${status}`);
      refreshAll();
    } catch (err) {
      notify(err.message);
    }
  };

  const handleSubmitNewProduct = async (e) => {
    e.preventDefault();
    if (!storeId) return;
    const fd = new FormData(e.target);
    if (!mainCat || !subCat) {
      notify('Select category and subcategory');
      return;
    }
    if (!productPhotos.length) {
      notify('Upload at least one product image');
      return;
    }
    const unit = String(fd.get('unit') || '').trim();
    if (!unit) {
      notify('Enter quantity and select unit type');
      return;
    }
    setSaving(true);
    try {
      const price = Number(fd.get('sellingPrice'));
      const mrpRaw = fd.get('mrp');
      const mrp =
        mrpRaw !== '' && mrpRaw != null && Number(mrpRaw) > 0 ? Number(mrpRaw) : price;
      const stock = Number(fd.get('stockQty')) || 0;
      await createProduct({
        name: fd.get('name'),
        brand: fd.get('brand') || '',
        sku: fd.get('sku') || '',
        unit,
        mrp,
        description: fd.get('description') || '',
        photoUrl: productPhotos[0],
        photos: productPhotos,
        categorySlug: mainCat,
        subcategorySlug: subCat,
        pricing: [
          {
            storeId,
            price,
            stockQuantity: stock,
            isAvailable: stock > 0
          }
        ]
      });
      notify('Product submitted — pending Admin approval (not for sale yet)');
      e.target.reset();
      setProductPhotos([]);
      setProductMode('list');
      refreshAll();
    } catch (err) {
      notify(err.message || 'Submit failed');
    } finally {
      setSaving(false);
    }
  };

  const onProductImagesSelected = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f?.type?.startsWith('image/'));
    if (!files.length) return;
    setProductPhotosUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const ready = await prepareUploadFile(file);
        const res = await uploadPublicFile(ready, { folder: 'product-photos' });
        if (res?.url) uploaded.push(res.url);
      }
      if (!uploaded.length) {
        notify('Image upload failed');
        return;
      }
      setProductPhotos((prev) => [...prev, ...uploaded]);
      notify(`${uploaded.length} image(s) added`);
    } catch (err) {
      notify(err.message || 'Image upload failed — max 500 KB each');
    } finally {
      setProductPhotosUploading(false);
    }
  };

  const handleAddFromMaster = async (e) => {
    e.preventDefault();
    if (!storeId || !masterPickId) {
      notify('Pick a master product');
      return;
    }
    setSaving(true);
    try {
      await upsertPricingMatrix({
        productId: masterPickId,
        pricing: [
          {
            storeId,
            price: Number(masterPrice),
            stockQuantity: Number(masterStock) || 0,
            isAvailable: true
          }
        ]
      });
      notify('Added from Master Catalogue to your store');
      setProductMode('list');
      setMasterPickId('');
      refreshAll();
    } catch (err) {
      notify(err.message || 'Failed to add');
    } finally {
      setSaving(false);
    }
  };

  const [catalogue, setCatalogue] = useState([]);
  useEffect(() => {
    if (productMode !== 'master') return undefined;
    let cancelled = false;
    (async () => {
      try {
        const { getProducts } = await import('../services/api.js');
        const res = await getProducts();
        if (!cancelled) setCatalogue(res.data || []);
      } catch {
        if (!cancelled) setCatalogue([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productMode]);

  const onSupportDocUpload = async (file) => {
    if (!file) return;
    setDocUploading(true);
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'seller-kyc' });
      setDocReqUrl(res.url);
      notify('Document uploaded');
    } catch (err) {
      notify(err.message || 'Document upload failed — max 500 KB');
    } finally {
      setDocUploading(false);
    }
  };

  const handleSupport = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const type = supportType || fd.get('type') || 'other';
    const message = String(fd.get('message') || '').trim();
    if (!message) {
      notify('Message is required');
      return;
    }
    if (type === 'document') {
      if (!docReqType) {
        notify('Select which document you want to update');
        return;
      }
      if (!docReqUrl) {
        notify('Upload the new document first');
        return;
      }
    }
    try {
      const payload = {
        storeId,
        type,
        message,
        attachments: type === 'document' && docReqUrl ? [docReqUrl] : []
      };
      if (type === 'address') {
        payload.requestedChanges = {
          address: addressReq.address.trim(),
          pincode: addressReq.pincode.trim(),
          city: addressReq.city.trim(),
          lat: addressReq.lat !== '' ? Number(addressReq.lat) : undefined,
          lng: addressReq.lng !== '' ? Number(addressReq.lng) : undefined
        };
      }
      if (type === 'promoters') {
        payload.requestedChanges = {
          promoter1Name: promotersReq.promoter1Name.trim(),
          promoter1Phone: promotersReq.promoter1Phone.trim(),
          promoter2Name: promotersReq.promoter2Name.trim(),
          promoter2Phone: promotersReq.promoter2Phone.trim()
        };
      }
      if (type === 'document') {
        payload.requestedChanges = {
          documentField: docReqType,
          documentLabel:
            SELLER_DOC_TYPES.find((d) => d.value === docReqType)?.label || docReqType,
          documentUrl: docReqUrl,
          [docReqType]: docReqUrl
        };
      }
      await createSupportRequest(payload);
      notify(
        type === 'address'
          ? 'Address change request sent — Admin must approve before it applies'
          : type === 'promoters'
            ? 'Promoter change request sent — Admin must approve before it applies'
            : type === 'document'
              ? 'Document update request sent — Admin must approve before it applies'
              : 'Support request submitted — Admin will review'
      );
      e.target.reset();
      setSupportType('profile');
      setAddressReq({ address: '', pincode: '', city: '', lat: '', lng: '' });
      setPromotersReq({
        promoter1Name: '',
        promoter1Phone: '',
        promoter2Name: '',
        promoter2Phone: ''
      });
      setDocReqType('');
      setDocReqUrl('');
      refreshAll();
    } catch (err) {
      notify(err.message);
    }
  };

  if (loading && !store) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-sm font-bold text-slate-500">
        Loading seller panel…
      </div>
    );
  }

  if (!store) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center gap-3 p-6">
        <p className="font-black text-slate-800">No seller store linked to this account.</p>
        <button type="button" onClick={onNavigateCustomer} className="text-indigo-600 font-bold text-sm">
          Back to storefront
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex">
      <aside className="w-52 shrink-0 bg-white border-r border-slate-200 flex flex-col sticky top-0 h-screen overflow-y-auto">
        <div className="p-4 border-b border-slate-200">
          <div className="flex items-center gap-2 mb-1">
            <img
              src={JAPTO_LOGO_SRC}
              alt="Japto.in"
              className="h-9 w-9 rounded-xl object-contain bg-white border border-slate-200"
            />
            <div>
              <h1 className="font-black text-slate-900 text-sm">Seller Panel</h1>
              <p className="text-[10px] font-bold text-slate-500">Japto.in™ Seller</p>
            </div>
          </div>
          <p className="text-[10px] font-bold text-slate-700 mt-1 truncate">{store.name}</p>
          <p className="text-[10px] text-slate-500 truncate">
            {user?.name || store.ownerName} ·{' '}
            <span className={store.status === 'approved' ? 'text-emerald-600' : 'text-amber-600'}>
              {store.status}
            </span>
          </p>
          <button
            type="button"
            onClick={handleToggleOnline}
            disabled={togglingOnline || (!store.isOnline && !!onlineBlockedReason)}
            title={store.isOnline ? 'Go offline' : onlineBlockedReason || 'Go online'}
            className={`mt-2 w-full px-2.5 py-1.5 rounded-xl text-[10px] font-black tracking-wide transition disabled:opacity-50 ${store.isOnline
              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
              : 'bg-rose-600 text-white hover:bg-rose-700'
              }`}
          >
            {togglingOnline
              ? 'Updating…'
              : store.isOnline
                ? '● STORE ONLINE'
                : '● STORE OFFLINE'}
          </button>
          {!store.isOnline && onlineBlockedReason ? (
            <p className="mt-1 text-[9px] font-semibold text-amber-700 leading-snug">
              {onlineBlockedReason}
            </p>
          ) : null}
        </div>
        <nav className="p-2 flex-1 space-y-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`w-full text-left px-3 py-2 rounded-lg text-[11px] font-bold transition ${tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
            >
              {t.label}
              {t.id === 'notifications' && unreadCount > 0 ? ` (${unreadCount})` : ''}
            </button>
          ))}
        </nav>
        <div className="p-2 border-t border-slate-200 space-y-1">
          <button
            type="button"
            onClick={onNavigateCustomer}
            className="w-full text-left px-3 py-2 rounded-lg text-[11px] font-bold text-slate-700 hover:bg-slate-50"
          >
            Storefront
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full text-left px-3 py-2 rounded-lg text-[11px] font-bold bg-slate-900 text-white"
          >
            Logout
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 sticky top-0 z-20 px-4 py-3 flex justify-between items-center gap-2 flex-wrap">
          <h2 className="font-black text-slate-900 text-sm">
            {TABS.find((t) => t.id === tab)?.label || 'Seller'}
          </h2>
          <div className="flex items-center gap-2">
            <NotificationBell
              title="Seller alerts"
              fetchInbox={async () => {
                const res = await getNotifications();
                const rows = res?.data ?? res ?? [];
                const list = Array.isArray(rows) ? rows : [];
                return {
                  items: list.map((n) => ({
                    ...n,
                    id: n._id,
                    body: n.body || n.message || ''
                  })),
                  unread: list.filter((n) => !n.read).length
                };
              }}
              onMarkRead={(n) => markNotificationRead(n._id || n.id)}
              onMarkAllRead={markAllNotificationsRead}
              onItemClick={() => setTab('notifications')}
            />
            <button
              type="button"
              onClick={handleToggleOnline}
              disabled={togglingOnline || (!store.isOnline && !!onlineBlockedReason)}
              title={store.isOnline ? 'Go offline' : onlineBlockedReason || 'Go online'}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition disabled:opacity-50 ${store.isOnline
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-rose-600 text-white hover:bg-rose-700'
                }`}
            >
              {togglingOnline
                ? 'Updating…'
                : store.isOnline
                  ? 'Online'
                  : 'Offline'}
            </button>
            <button
              type="button"
              onClick={refreshAll}
              className="px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 bg-white text-slate-700"
            >
              Refresh
            </button>
          </div>
        </header>

        <main className="p-4 sm:p-6 flex-1">
          {flash && (
            <div className="mb-4 px-4 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              {flash}
            </div>
          )}

          {store.status !== 'approved' && (
            <div className="mb-4 px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
              Account pending Admin verification. Full activation after Admin approval.
            </div>
          )}

          {/* DASHBOARD */}
          {tab === 'dashboard' && (
            <div className="space-y-4">
              <div
                className={`rounded-3xl border p-4 flex flex-wrap items-center justify-between gap-3 ${store.isOnline
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-rose-50 border-rose-200'
                  }`}
              >
                <div>

                  <p
                    className={`text-sm font-black mt-0.5 ${store.isOnline ? 'text-emerald-800' : 'text-rose-800'
                      }`}
                  >
                    {store.isOnline
                      ? 'Store is Live'
                      : 'Store is Offline'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleOnline}
                  disabled={togglingOnline || (!store.isOnline && !!onlineBlockedReason)}
                  title={store.isOnline ? 'Go offline' : onlineBlockedReason || 'Go online'}
                  className={`px-4 py-2 rounded-2xl text-xs font-black text-white disabled:opacity-50 ${store.isOnline ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                >
                  {togglingOnline
                    ? 'Updating…'
                    : store.isOnline
                      ? 'Go Offline'
                      : 'Go Online'}
                </button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  ['Total sales', `₹${dashboard?.sales ?? 0}`],
                  [
                    `Platform fee (${dashboard?.sellerCommissionPct ?? '—'}%)`,
                    `₹${dashboard?.platformFees ?? 0}`
                  ],
                  ['Your earnings', `₹${dashboard?.earnings ?? 0}`],
                  ['Pending orders', dashboard?.pendingOrders ?? 0]
                ].map(([label, val]) => (
                  <div key={label} className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm">
                    <p className="text-[10px] uppercase font-black text-slate-400">{label}</p>
                    <p className="text-xl font-black text-slate-900 mt-1">{val}</p>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 font-bold">
                {dashboard?.sellerCommissionPct != null
                  ? `${dashboard.sellerCommissionPct}% platform fee`
                  : 'Platform fee'}{' '}
                is deducted from your earnings only — not added to the customer bill.
              </p>
              <div className="bg-white rounded-3xl border border-slate-200 p-4">
                <h3 className="font-black text-sm text-slate-900 mb-2">Recent orders</h3>
                <div className="space-y-2 text-xs">
                  {(dashboard?.recentOrders || []).map((o) => (
                    <div key={o._id || o.orderNumber} className="flex justify-between border-b border-slate-50 py-2">
                      <span className="font-bold text-slate-800">{o.orderNumber}</span>
                      <span className="text-slate-500">{o.status}</span>
                      <span className="font-black text-emerald-700">₹{o.grandTotal}</span>
                    </div>
                  ))}
                  {!dashboard?.recentOrders?.length && (
                    <p className="text-slate-400 font-bold">No orders yet</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* PRODUCTS */}
          {tab === 'products' && (
            <div className="space-y-4">
              <div className="rounded-3xl border border-slate-200 bg-white p-4 space-y-3">
                <div>
                  <h3 className="font-black text-slate-900 text-lg">Product listing</h3>
                  <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                    Choose how products will be listed on your store.
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={listingModeSaving}
                    onClick={() => setListingMode('self')}
                    className={`text-left rounded-2xl border px-4 py-3 transition ${
                      listingMode === 'self'
                        ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/20'
                        : 'border-slate-200 bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <p className="text-sm font-black text-slate-900">Self listing</p>
                    <p className="text-[11px] font-semibold text-slate-600 mt-1">
                      Aap Master Catalogue se add karo ya naya product submit karo.
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={listingModeSaving}
                    onClick={() => setListingMode('it_team')}
                    className={`text-left rounded-2xl border px-4 py-3 transition ${
                      listingMode === 'it_team'
                        ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <p className="text-sm font-black text-slate-900">IT team ke through</p>
                    <p className="text-[11px] font-semibold text-slate-600 mt-1">
                      Japto IT products assign karegi — Master Catalogue hide rahega.
                    </p>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 items-center justify-between">
                <h3 className="font-black text-slate-900 text-lg">Products ({products.length})</h3>
                <div className="flex gap-1.5 p-1 bg-slate-100 rounded-2xl">
                  {(listingMode === 'it_team'
                    ? [['list', 'My listings']]
                    : [
                        ['list', 'My listings'],
                        ['master', 'From Master Catalogue'],
                        ['new', 'Submit new product']
                      ]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setProductMode(id)}
                      className={`px-3 py-1.5 rounded-xl font-bold text-xs ${productMode === id ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
                        }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {listingMode === 'it_team' && productMode === 'list' ? (
                <>
                  <div className="rounded-2xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-[11px] font-semibold text-indigo-900">
                    Master Catalogue is hidden. Products Japto IT team store pe assign karegi.
                    Neeche price list se package choose karke PhonePe QR se payment karein —
                    assigned items yahan “My listings” mein dikhenge.
                  </div>
                  <SellerItListingCheckout
                    storeId={storeId}
                    onNotify={notify}
                    onSubmitted={refreshAll}
                  />
                </>
              ) : null}

              {productMode === 'list' && (
                <div className="space-y-3">
                  <p className="text-[11px] font-semibold text-slate-500">
                    Product pe click karke full details dekhein. Photo pe click se zoom.
                  </p>
                  {products.map((p) => {
                    const mrp = Number(p.mrp) || 0;
                    const sell = Number(p.listing?.price) || 0;
                    const discount =
                      mrp > sell && sell > 0 ? Math.round(((mrp - sell) / mrp) * 100) : 0;
                    return (
                      <div
                        key={p._id}
                        className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 flex flex-wrap gap-3 items-start"
                      >
                        <button
                          type="button"
                          title="Zoom photo"
                          className="shrink-0"
                          onClick={() => setProductZoomUrl(p.photoUrl || DEFAULT_IMG)}
                        >
                          <img
                            src={p.photoUrl || DEFAULT_IMG}
                            className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-contain border border-slate-100 bg-slate-50 cursor-zoom-in"
                            alt=""
                          />
                        </button>
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() => setProductDetail(p)}
                        >
                          <p className="font-black text-sm text-slate-900">{p.name}</p>
                          <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                            {p.brand || 'No brand'} · {p.unit || '—'}
                          </p>
                          <p className="text-[11px] font-semibold text-slate-500">
                            {p.categoryId?.name || p.categorySlug || '—'} /{' '}
                            {p.subcategoryId?.name || p.subcategorySlug || '—'}
                          </p>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-[11px] font-bold">
                            <span className="text-slate-600">MRP ₹{mrp || '—'}</span>
                            <span className="text-emerald-700">Sell ₹{sell || '—'}</span>
                            {discount > 0 ? (
                              <span className="text-orange-700">{discount}% off</span>
                            ) : null}
                            <span className="text-slate-500">
                              Stock {p.listing?.stockQuantity ?? 0}
                            </span>
                          </div>
                          <p className="text-[10px] font-bold text-indigo-600 mt-1">
                            View full details →
                          </p>
                        </button>
                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-full ${(p.approvalStatus || 'approved') === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.approvalStatus === 'pending'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                              }`}
                          >
                            {p.approvalStatus || 'approved'}
                          </span>
                          <label className="text-[10px] font-bold text-slate-500">
                            Stock
                            <input
                              type="number"
                              min={0}
                              aria-label="Stock quantity"
                              defaultValue={p.listing?.stockQuantity ?? 0}
                              className="mt-0.5 w-16 border rounded-lg px-2 py-1 text-right font-bold block"
                              onClick={(e) => e.stopPropagation()}
                              onBlur={async (e) => {
                                try {
                                  const next = Number(e.target.value);
                                  const expected = Number(p.listing?.stockQuantity ?? 0);
                                  await updateStorePricing({
                                    productId: p._id,
                                    storeId,
                                    stockQuantity: next,
                                    expectedStock: expected,
                                    isAvailable: next > 0,
                                    price: p.listing?.price
                                  });
                                  notify('Stock updated');
                                  refreshAll();
                                } catch (err) {
                                  notify(err.message);
                                  e.target.value = String(p.listing?.stockQuantity ?? 0);
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                  {!products.length && (
                    <div className="bg-white rounded-2xl border border-dashed border-slate-200 px-4 py-10 text-center text-slate-400 font-bold text-sm">
                      {listingMode === 'it_team'
                        ? 'No products assigned yet — Japto IT team listing complete hone ke baad yahan dikhenge'
                        : 'No listings yet — add from Master Catalogue or submit a new product'}
                    </div>
                  )}
                </div>
              )}

              {listingMode === 'self' && productMode === 'master' && (
                <form onSubmit={handleAddFromMaster} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3 text-xs max-w-xl">
                  <h4 className="font-black text-sm">Add approved Master Catalogue product</h4>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Master product *</label>
                    <SearchableSelect
                      options={catalogue.map((p) => ({
                        value: p._id,
                        label: `${p.name} (MRP ₹${p.mrp})`,
                        keywords: `${p.brand || ''} ${p.unit || ''}`
                      }))}
                      value={masterPickId}
                      onChange={setMasterPickId}
                      placeholder="Search master product…"
                      required
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Your selling price (₹) *</label>
                      <input
                        required
                        type="number"
                        min={1}
                        value={masterPrice}
                        onChange={(e) => setMasterPrice(e.target.value)}
                        className="w-full border rounded-xl px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Stock quantity *</label>
                      <input
                        type="number"
                        min={0}
                        value={masterStock}
                        onChange={(e) => setMasterStock(e.target.value)}
                        className="w-full border rounded-xl px-3 py-2"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Platform fee
                    {dashboard?.sellerCommissionPct != null
                      ? ` (${dashboard.sellerCommissionPct}%)`
                      : ''}{' '}
                    of selling price is deducted from your earnings (not charged to customer).
                  </p>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-3 bg-indigo-600 text-white rounded-2xl font-black"
                  >
                    {saving ? 'Saving…' : 'Add to my store'}
                  </button>
                </form>
              )}

              {listingMode === 'self' && productMode === 'new' && (
                <form
                  onSubmit={handleSubmitNewProduct}
                  className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3 text-xs max-w-2xl"
                >
                  <h4 className="font-black text-sm">Submit new product (Admin approval required)</h4>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600 space-y-0.5">
                    <p>
                      <span className="font-black text-slate-800">Seller / store:</span>{' '}
                      {store?.ownerName || user?.name || '—'} · {store?.name || '—'}
                    </p>
                    <p>
                      <span className="font-black text-slate-800">City / service area:</span>{' '}
                      {[store?.city, store?.pincode].filter(Boolean).join(' · ') || '—'}
                    </p>
                    <p>
                      <span className="font-black text-slate-800">Delivery:</span>{' '}
                      {store?.isOnline ? 'Store online — delivery when approved & in stock' : 'Store offline'}
                    </p>
                    <p>
                      <span className="font-black text-slate-800">Product status:</span> Pending
                      admin approval (not for sale until approved)
                    </p>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Product name *</label>
                    <input name="name" required className="w-full border rounded-xl px-3 py-2" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Main category *</label>
                      <SearchableSelect
                        options={mainCategories.map((c) => ({
                          value: c.slug,
                          label: c.name
                        }))}
                        value={mainCat}
                        onChange={setMainCat}
                        placeholder="Search category…"
                        required
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Subcategory *</label>
                      <SearchableSelect
                        options={subOptions.map((c) => ({
                          value: c.slug,
                          label: c.name
                        }))}
                        value={subCat}
                        onChange={setSubCat}
                        placeholder="Search subcategory…"
                        required
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Brand (optional)</label>
                      <input name="brand" className="w-full border rounded-xl px-3 py-2" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">SKU (optional)</label>
                      <input
                        name="sku"
                        placeholder="e.g. RICE-1KG-001"
                        className="w-full border rounded-xl px-3 py-2"
                      />
                    </div>
                  </div>
                  <div>
                    <p className="font-bold text-slate-700 mb-1">Unit / pack size *</p>
                    <UnitPackFields required />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Selling price (₹) *</label>
                      <input name="sellingPrice" type="number" required min={1} className="w-full border rounded-xl px-3 py-2" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">MRP (₹) optional</label>
                      <input name="mrp" type="number" min={1} placeholder="Defaults to sell price" className="w-full border rounded-xl px-3 py-2" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Stock quantity *</label>
                      <input name="stockQty" type="number" required min={0} defaultValue={20} className="w-full border rounded-xl px-3 py-2" />
                    </div>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Description</label>
                    <textarea name="description" rows={2} className="w-full border rounded-xl px-3 py-2" />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Product images * (unlimited — multiple select)
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={productPhotosUploading || saving}
                      onChange={async (ev) => {
                        await onProductImagesSelected(ev.target.files);
                        ev.target.value = '';
                      }}
                      className="text-[11px] file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-bold"
                    />
                    <UploadLimitHint />
                    {productPhotosUploading ? (
                      <p className="text-[10px] font-bold text-indigo-600 mt-1">Uploading…</p>
                    ) : null}
                    {productPhotos.length ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {productPhotos.map((url, idx) => (
                          <div key={`${url}-${idx}`} className="relative w-20 h-20">
                            <img
                              src={url}
                              alt=""
                              className="w-20 h-20 rounded-xl object-cover border border-slate-200"
                            />
                            {idx === 0 ? (
                              <span className="absolute left-1 top-1 text-[8px] font-black bg-indigo-600 text-white px-1 rounded">
                                Main
                              </span>
                            ) : null}
                            <button
                              type="button"
                              className="absolute -right-1 -top-1 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-black"
                              onClick={() =>
                                setProductPhotos((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] font-semibold text-slate-400 mt-1">
                        Pehli image main photo banegi. Aur images add karte raho.
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={saving || productPhotosUploading || !productPhotos.length}
                    className="w-full py-3 bg-indigo-600 text-white rounded-2xl font-black disabled:opacity-60"
                  >
                    {saving ? 'Submitting…' : 'Submit for Admin approval'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* ORDERS */}
          {tab === 'orders' && (
            <div className="space-y-4">
              <h3 className="font-black text-lg text-slate-900">Active orders ({activeOrders.length})</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {activeOrders.map((o) => (
                  <div key={o._id || o.orderNumber} className="bg-white rounded-3xl border border-slate-200 p-4 text-xs space-y-2">
                    <div className="flex justify-between">
                      <span className="font-black text-slate-900">{o.orderNumber}</span>
                      <span className="font-bold text-amber-700">{o.status}</span>
                    </div>
                    <p className="text-slate-500">👤 {o.customerName} · 📞 {o.customerPhone}</p>
                    <p className="text-slate-500">📍 {o.deliveryAddress}</p>
                    <p className="font-black text-emerald-700">
                      ₹{o.grandTotal}
                      {o.platformFee != null ? ` · fee ₹${o.platformFee}` : ''}
                      {o.sellerEarning != null ? ` · earn ₹${o.sellerEarning}` : ''}
                    </p>
                    <p className="text-slate-500">
                      Type: {o.orderType || 'delivery'} · Method: {o.deliveryMethod || '—'}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {o.status === 'placed' && (
                        <>
                          <button
                            type="button"
                            onClick={() => patchOrder(o, 'accepted', { deliveryMethod: 'japto' })}
                            className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-xl font-bold"
                          >
                            Accept (Japto delivery)
                          </button>
                          <button
                            type="button"
                            onClick={() => patchOrder(o, 'accepted', { deliveryMethod: 'seller_own' })}
                            className="px-2.5 py-1.5 bg-indigo-600 text-white rounded-xl font-bold"
                          >
                            Accept (Own delivery)
                          </button>
                          <button
                            type="button"
                            onClick={() => patchOrder(o, 'rejected')}
                            className="px-2.5 py-1.5 bg-rose-100 text-rose-700 rounded-xl font-bold"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {['accepted', 'packing'].includes(o.status) && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'ready_for_pickup')}
                          className="px-2.5 py-1.5 bg-indigo-600 text-white rounded-xl font-bold"
                        >
                          Mark ready
                        </button>
                      )}
                      {['accepted', 'packing', 'ready_for_pickup', 'out_for_delivery'].includes(o.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => patchOrder(o, o.status, { deliveryMethod: 'japto' })}
                            className={`px-2.5 py-1.5 rounded-xl font-bold border ${
                              o.deliveryMethod === 'japto'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          >
                            Japto delivery
                          </button>
                          <button
                            type="button"
                            onClick={() => patchOrder(o, o.status, { deliveryMethod: 'seller_own' })}
                            className={`px-2.5 py-1.5 rounded-xl font-bold border ${
                              o.deliveryMethod === 'seller_own'
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          >
                            Own delivery
                          </button>
                        </>
                      )}
                      {o.status === 'ready_for_pickup' && o.deliveryMethod === 'seller_own' && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'out_for_delivery')}
                          className="px-2.5 py-1.5 bg-indigo-600 text-white rounded-xl font-bold"
                        >
                          Out for delivery
                        </button>
                      )}
                      {o.status === 'ready_for_pickup' &&
                        (o.orderType === 'pickup' || o.deliveryMethod === 'japto') && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'completed')}
                          className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-xl font-bold"
                        >
                          {o.orderType === 'pickup' ? 'Customer picked up' : 'Handed to rider / Done'}
                        </button>
                      )}
                      {o.status === 'out_for_delivery' && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'completed')}
                          className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-xl font-bold"
                        >
                          Mark delivered
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {!activeOrders.length && (
                  <p className="text-slate-400 font-bold text-sm">No active orders</p>
                )}
              </div>
              <h3 className="font-black text-lg text-slate-900 pt-2">Past orders</h3>
              <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden text-xs">
                {pastOrders.slice(0, 30).map((o) => (
                  <div key={o._id || o.orderNumber} className="flex justify-between px-4 py-2.5 border-b border-slate-50">
                    <span className="font-bold">{o.orderNumber}</span>
                    <span className="text-slate-500">{o.status}</span>
                    <span className="font-black">₹{o.grandTotal}</span>
                  </div>
                ))}
                {!pastOrders.length && <p className="p-4 text-slate-400 font-bold">No past orders</p>}
              </div>
            </div>
          )}

          {/* DELIVERY */}
          {tab === 'delivery' && (
            <div className="space-y-3">
              <h3 className="font-black text-lg text-slate-900">Delivery management</h3>
              <p className="text-xs text-slate-500 font-bold">
                Har active order yahan dikhega. Japto ya Own delivery yahin choose / change karo.
              </p>
              {activeOrders.length === 0 ? (
                <div className="bg-white rounded-3xl border border-dashed border-slate-200 p-6 text-sm space-y-2">
                  <p className="font-black text-slate-800">Abhi koi active order nahi hai</p>
                  <p className="text-slate-500 font-semibold text-xs leading-relaxed">
                    Naya order aane ke baad yahan card dikhega. Delivery orders pe pehle{' '}
                    <span className="font-black">Accept (Japto / Own)</span> — Orders tab me
                    status <span className="font-black text-amber-700">placed</span> pe.
                  </p>
                </div>
              ) : null}
              {activeOrders.map((o) => (
                  <div key={o._id || o.orderNumber} className="bg-white rounded-3xl border border-slate-200 p-4 text-xs space-y-2">
                    <div className="flex flex-wrap gap-2 items-start justify-between">
                      <div>
                        <p className="font-black text-slate-900">{o.orderNumber}</p>
                        <p className="text-slate-500">
                          Type: {o.orderType || 'delivery'} · Method:{' '}
                          <span className="font-black text-slate-800">{o.deliveryMethod || '—'}</span>
                          {' · '}Status: <span className="font-black text-amber-700">{o.status}</span>
                        </p>
                        <p className="text-slate-500">📍 {o.deliveryAddress || '—'}</p>
                      </div>
                      <p className="font-black text-emerald-700">₹{o.grandTotal}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => patchOrder(o, o.status, { deliveryMethod: 'japto' })}
                        className={`px-2.5 py-1.5 rounded-xl font-bold border ${
                          o.deliveryMethod === 'japto'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'border-slate-200'
                        }`}
                      >
                        Japto delivery
                      </button>
                      <button
                        type="button"
                        onClick={() => patchOrder(o, o.status, { deliveryMethod: 'seller_own' })}
                        className={`px-2.5 py-1.5 rounded-xl font-bold border ${
                          o.deliveryMethod === 'seller_own'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'border-slate-200'
                        }`}
                      >
                        Own delivery
                      </button>
                      {o.status === 'ready_for_pickup' && o.deliveryMethod === 'seller_own' && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'out_for_delivery')}
                          className="px-2.5 py-1.5 bg-indigo-600 text-white rounded-xl font-bold"
                        >
                          Out for delivery
                        </button>
                      )}
                      {o.status === 'ready_for_pickup' && o.orderType === 'pickup' && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'completed')}
                          className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-xl font-bold"
                        >
                          Customer picked up
                        </button>
                      )}
                      {o.status === 'out_for_delivery' && (
                        <button
                          type="button"
                          onClick={() => patchOrder(o, 'completed')}
                          className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-xl font-bold"
                        >
                          Mark delivered
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {/* EARNINGS */}
          {tab === 'earnings' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  ['Gross sales', `₹${dashboard?.sales ?? 0}`],
                  [
                    `Platform fee (${dashboard?.sellerCommissionPct ?? '—'}%)`,
                    `₹${dashboard?.platformFees ?? 0}`
                  ],
                  ['Net earnings', `₹${dashboard?.earnings ?? 0}`]
                ].map(([l, v]) => (
                  <div key={l} className="bg-white rounded-3xl border border-slate-200 p-4">
                    <p className="text-[10px] font-black uppercase text-slate-400">{l}</p>
                    <p className="text-2xl font-black text-slate-900 mt-1">{v}</p>
                  </div>
                ))}
              </div>
              <div className="bg-white rounded-3xl border border-slate-200 p-4 text-xs">
                <h4 className="font-black text-sm mb-2">Incoming (completed orders)</h4>
                {pastOrders
                  .filter((o) => o.status === 'completed')
                  .map((o) => (
                    <div key={o._id || o.orderNumber} className="flex justify-between py-2 border-b border-slate-50">
                      <span className="font-bold">{o.orderNumber}</span>
                      <span className="text-slate-500">Received</span>
                      <span className="font-black text-emerald-700">
                        ₹{o.sellerEarning ?? o.itemsTotal}
                      </span>
                    </div>
                  ))}
                <p className="text-[10px] text-slate-400 mt-3 font-bold">
                  Expenditures (registration / IT listing / fees) → Payments tab.
                </p>
              </div>
            </div>
          )}

          {/* PAYMENTS — all expenditures */}
          {tab === 'payments' && (
            <SellerPaymentHistory
              store={store}
              supportList={supportList}
              orders={orders}
              onNotify={notify}
            />
          )}

          {/* REPORTS */}
          {tab === 'reports' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                {['daily', 'monthly', 'product'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReportRange(r)}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs ${reportRange === r ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200'
                      }`}
                  >
                    {r === 'daily' ? 'Daily sales' : r === 'monthly' ? 'Monthly sales' : 'Product-wise'}
                  </button>
                ))}
              </div>
              <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden text-xs">
                <table className="w-full">
                  <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left">{reportRange === 'product' ? 'Product' : 'Period'}</th>
                      <th className="px-4 py-3 text-right">{reportRange === 'product' ? 'Units' : 'Orders'}</th>
                      <th className="px-4 py-3 text-right">Sales</th>
                      {reportRange !== 'product' && (
                        <th className="px-4 py-3 text-right">
                          Fee{dashboard?.sellerCommissionPct != null ? ` ${dashboard.sellerCommissionPct}%` : ''}
                        </th>
                      )}
                      {reportRange !== 'product' && <th className="px-4 py-3 text-right">Earnings</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {reportRows.map((row, i) => (
                      <tr key={i}>
                        <td className="px-4 py-2.5 font-bold">{row.period || row.productName}</td>
                        <td className="px-4 py-2.5 text-right">{row.orders ?? row.unitsSold}</td>
                        <td className="px-4 py-2.5 text-right font-black">₹{row.sales ?? row.revenue}</td>
                        {reportRange !== 'product' && (
                          <td className="px-4 py-2.5 text-right">₹{row.platformFees}</td>
                        )}
                        {reportRange !== 'product' && (
                          <td className="px-4 py-2.5 text-right text-emerald-700 font-black">₹{row.earnings}</td>
                        )}
                      </tr>
                    ))}
                    {!reportRows.length && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-400 font-bold">
                          No report data for this range
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* REVIEWS — no returns at launch */}
          {tab === 'reviews' && (
            <div className="space-y-3">
              <h3 className="font-black text-lg">Ratings & reviews (your products)</h3>
              <p className="text-[11px] text-slate-500 font-bold">Product returns are not available in Seller Panel at launch.</p>
              {reviews.map((r) => (
                <div key={r._id} className="bg-white rounded-3xl border border-slate-200 p-4 text-xs">
                  <p className="font-black text-slate-900">
                    {'★'.repeat(r.rating || 0)}{'☆'.repeat(5 - (r.rating || 0))} · {r.customerName || 'Customer'}
                  </p>
                  <p className="text-slate-600 mt-1">{r.comment || '—'}</p>
                </div>
              ))}
              {!reviews.length && <p className="text-slate-400 font-bold text-sm">No reviews yet</p>}
            </div>
          )}

          {/* SUPPORT — profile/bank/address edits locked; request Admin approval */}
          {tab === 'support' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 text-xs space-y-2">
                <h3 className="font-black text-sm">Profile, address & documents (read-only)</h3>
                <p className="text-slate-500">
                  Profile editable form / Save profile nahi hai. Change chahiye to Support Request
                  bhejein — Admin approve karega tab apply hoga.
                </p>
                <p><span className="font-bold">Store:</span> {store.name}</p>
                <p><span className="font-bold">Phone:</span> {store.phone}</p>
                <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 space-y-1">
                  <p className="font-black text-slate-800">Current store address</p>
                  <p><span className="font-bold">Address:</span> {store.address || '—'}</p>
                  <p>
                    <span className="font-bold">City / PIN:</span> {store.city || '—'} ·{' '}
                    {store.pincode || '—'}
                  </p>
                  <p>
                    <span className="font-bold">GPS:</span>{' '}
                    {Array.isArray(store.location?.coordinates)
                      ? `${store.location.coordinates[1]}, ${store.location.coordinates[0]}`
                      : '—'}
                  </p>
                </div>
                <p><span className="font-bold">PAN:</span> {store.panNumber || '—'}</p>
                <p><span className="font-bold">GST:</span> {store.gstin || store.gstNumber || '—'}</p>
                <p><span className="font-bold">Enrollment:</span> {store.enrollmentNumber || '—'}</p>
                <p><span className="font-bold">FSSAI:</span> {store.fssai || '—'}</p>
                <p><span className="font-bold">Bank:</span> {store.bankAccount || '—'} / {store.ifsc || store.bankIfsc || '—'}</p>
                <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 space-y-1">
                  <p className="font-black text-slate-800">Promoters</p>
                  <p>
                    <span className="font-bold">Promoter 1:</span>{' '}
                    {store.promoters?.[0]?.name || '—'} · {store.promoters?.[0]?.phone || '—'}
                  </p>
                  <p>
                    <span className="font-bold">Promoter 2:</span>{' '}
                    {store.promoters?.[1]?.name || '—'} · {store.promoters?.[1]?.phone || '—'}
                  </p>
                </div>
              </div>
              <form onSubmit={handleSupport} className="bg-white rounded-3xl border border-slate-200 p-5 text-xs space-y-3">
                <h3 className="font-black text-sm">New Support Request</h3>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Request type *</label>
                  <SearchableSelect
                    name="type"
                    options={[
                      { value: 'profile', label: 'Profile change' },
                      { value: 'contact', label: 'Contact change' },
                      { value: 'address', label: 'Store address / PIN change' },
                      { value: 'promoters', label: 'Promoter 1 / Promoter 2 change' },
                      { value: 'bank', label: 'Bank details' },
                      { value: 'document', label: 'Document update' },
                      { value: 'other', label: 'Other' }
                    ]}
                    value={supportType}
                    onChange={(v) => {
                      setSupportType(v);
                      setDocReqType('');
                      setDocReqUrl('');
                      if (v === 'address' && store) {
                        setAddressReq({
                          address: store.address || '',
                          pincode: store.pincode || '',
                          city: store.city || '',
                          lat: Array.isArray(store.location?.coordinates)
                            ? String(store.location.coordinates[1] ?? '')
                            : '',
                          lng: Array.isArray(store.location?.coordinates)
                            ? String(store.location.coordinates[0] ?? '')
                            : ''
                        });
                      }
                      if (v === 'promoters' && store) {
                        setPromotersReq({
                          promoter1Name: store.promoters?.[0]?.name || '',
                          promoter1Phone: store.promoters?.[0]?.phone || '',
                          promoter2Name: store.promoters?.[1]?.name || '',
                          promoter2Phone: store.promoters?.[1]?.phone || ''
                        });
                      }
                    }}
                    placeholder="Select request type"
                    required
                  />
                </div>
                {supportType === 'document' ? (
                  <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                    <p className="font-black text-indigo-950">Document update (pending Admin approval)</p>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Document type *</label>
                      <SearchableSelect
                        options={SELLER_DOC_TYPES}
                        value={docReqType}
                        onChange={(v) => {
                          setDocReqType(v);
                          setDocReqUrl('');
                        }}
                        placeholder="Select document (PAN, GST, Bank…)"
                        required
                      />
                    </div>
                    {docReqType ? (
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          Upload new{' '}
                          {SELLER_DOC_TYPES.find((d) => d.value === docReqType)?.label || 'document'} *
                        </label>
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          disabled={docUploading}
                          required={!docReqUrl}
                          onChange={(e) => onSupportDocUpload(e.target.files?.[0])}
                          className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                        />
                        <UploadLimitHint />
                        {docUploading ? (
                          <p className="text-[10px] font-bold text-amber-700 mt-1">Uploading…</p>
                        ) : docReqUrl ? (
                          <p className="text-[10px] font-bold text-emerald-700 mt-1">Attached ✓</p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {supportType === 'address' ? (
                  <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                    <p className="font-black text-indigo-950">New address (pending Admin approval)</p>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Full address *</label>
                      <textarea
                        required
                        rows={2}
                        value={addressReq.address}
                        onChange={(e) => setAddressReq((p) => ({ ...p, address: e.target.value }))}
                        className="w-full border rounded-xl px-3 py-2 bg-white"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Pincode *</label>
                        <input
                          required
                          type="text"
                          inputMode="numeric"
                          pattern="[1-9][0-9]{5}"
                          title="6-digit Indian PIN code"
                          maxLength={6}
                          value={addressReq.pincode}
                          onChange={(e) =>
                            setAddressReq((p) => ({
                              ...p,
                              pincode: sanitizeIndianPincode(e.target.value)
                            }))
                          }
                          className="w-full border rounded-xl px-3 py-2 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">City *</label>
                        <input
                          required
                          value={addressReq.city}
                          onChange={(e) => setAddressReq((p) => ({ ...p, city: e.target.value }))}
                          className="w-full border rounded-xl px-3 py-2 bg-white"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Latitude (optional)</label>
                        <input
                          value={addressReq.lat}
                          onChange={(e) => setAddressReq((p) => ({ ...p, lat: e.target.value }))}
                          className="w-full border rounded-xl px-3 py-2 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Longitude (optional)</label>
                        <input
                          value={addressReq.lng}
                          onChange={(e) => setAddressReq((p) => ({ ...p, lng: e.target.value }))}
                          className="w-full border rounded-xl px-3 py-2 bg-white"
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
                {supportType === 'promoters' ? (
                  <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                    <p className="font-black text-indigo-950">New promoters (pending Admin approval)</p>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Promoter 1 name</label>
                        <input
                          value={promotersReq.promoter1Name}
                          onChange={(e) =>
                            setPromotersReq((p) => ({ ...p, promoter1Name: e.target.value }))
                          }
                          className="w-full border rounded-xl px-3 py-2 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Promoter 1 mobile</label>
                        <MobileInput
                          value={promotersReq.promoter1Phone}
                          onChange={(v) =>
                            setPromotersReq((p) => ({
                              ...p,
                              promoter1Phone: v
                            }))
                          }
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Promoter 2 name</label>
                        <input
                          value={promotersReq.promoter2Name}
                          onChange={(e) =>
                            setPromotersReq((p) => ({ ...p, promoter2Name: e.target.value }))
                          }
                          className="w-full border rounded-xl px-3 py-2 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Promoter 2 mobile</label>
                        <MobileInput
                          value={promotersReq.promoter2Phone}
                          onChange={(v) =>
                            setPromotersReq((p) => ({
                              ...p,
                              promoter2Phone: v
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Message *</label>
                  <textarea
                    name="message"
                    required
                    rows={4}
                    placeholder={
                      supportType === 'address'
                        ? 'Why do you need to update the store address?'
                        : supportType === 'promoters'
                          ? 'Why do you need to update promoter details?'
                          : supportType === 'document'
                            ? 'Why do you need to update this document?'
                            : 'Describe the change you need…'
                    }
                    className="w-full border rounded-xl px-3 py-2"
                  />
                </div>
                <button type="submit" className="w-full py-3 bg-indigo-600 text-white rounded-2xl font-black">
                  Submit to Company / Admin
                </button>
                <div className="pt-2 space-y-2">
                  <p className="font-black text-slate-700">Your requests</p>
                  {supportList.map((s) => (
                    <div key={s._id} className="border border-slate-100 rounded-xl p-2">
                      <p className="font-bold">
                        {s.type === 'it_listing' ? 'IT listing payment' : s.type} · {s.status}
                        {s.type === 'it_listing' && s.requestedChanges?.amount != null
                          ? ` · ₹${Number(s.requestedChanges.amount).toLocaleString('en-IN')}`
                          : ''}
                      </p>
                      <p className="text-slate-500 whitespace-pre-wrap">{s.message}</p>
                      {s.type === 'address' && s.requestedChanges ? (
                        <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                          Requested: {s.requestedChanges.address}, {s.requestedChanges.city}{' '}
                          {s.requestedChanges.pincode}
                        </p>
                      ) : null}
                      {s.type === 'promoters' && s.requestedChanges ? (
                        <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                          P1: {s.requestedChanges.promoter1Name || s.requestedChanges.promoters?.[0]?.name || '—'}{' '}
                          · {s.requestedChanges.promoter1Phone || s.requestedChanges.promoters?.[0]?.phone || '—'}
                          {' · '}
                          P2: {s.requestedChanges.promoter2Name || s.requestedChanges.promoters?.[1]?.name || '—'}{' '}
                          · {s.requestedChanges.promoter2Phone || s.requestedChanges.promoters?.[1]?.phone || '—'}
                        </p>
                      ) : null}
                      {s.type === 'document' && s.requestedChanges ? (
                        <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                          Document: {s.requestedChanges.documentLabel || s.requestedChanges.documentField || '—'}
                          {s.requestedChanges.documentUrl || s.attachments?.[0] ? ' · file attached' : ''}
                        </p>
                      ) : null}
                      {s.type === 'it_listing' && s.requestedChanges ? (
                        <p className="mt-1 text-[10px] font-semibold text-purple-800">
                          {s.requestedChanges.packageLabel || 'Package'}
                          {s.requestedChanges.paymentProofUrl || s.attachments?.[0]
                            ? ' · payment proof uploaded'
                            : ''}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </form>
            </div>
          )}

          {/* NOTIFICATIONS */}
          {tab === 'notifications' && (
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="font-black text-lg">Notifications</h3>
                <button
                  type="button"
                  onClick={async () => {
                    await markAllNotificationsRead();
                    refreshAll();
                  }}
                  className="text-xs font-bold text-indigo-600"
                >
                  Mark all read
                </button>
              </div>
              {notifications.map((n) => (
                <button
                  key={n._id}
                  type="button"
                  onClick={async () => {
                    if (!n.read) await markNotificationRead(n._id);
                    refreshAll();
                  }}
                  className={`w-full text-left bg-white rounded-3xl border p-4 text-xs ${n.read ? 'border-slate-200' : 'border-indigo-200 bg-indigo-50/40'
                    }`}
                >
                  <p className="font-black text-slate-900">{n.title}</p>
                  <p className="text-slate-600 mt-0.5">{n.body}</p>
                  <p className="text-[10px] text-slate-400 mt-1 font-bold uppercase">{n.type}</p>
                </button>
              ))}
              {!notifications.length && <p className="text-slate-400 font-bold">No notifications</p>}
            </div>
          )}
        </main>
      </div>

      {productDetail ? (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/55"
          onClick={() => setProductDetail(null)}
          role="presentation"
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-auto rounded-2xl bg-white border border-slate-200 shadow-xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                  Product details
                </p>
                <h3 className="font-black text-slate-900 text-base leading-tight">
                  {productDetail.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setProductDetail(null)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold"
              >
                Close
              </button>
            </div>
            <button
              type="button"
              className="block w-full"
              title="Zoom photo"
              onClick={() => setProductZoomUrl(productDetail.photoUrl || DEFAULT_IMG)}
            >
              <img
                src={productDetail.photoUrl || DEFAULT_IMG}
                alt=""
                className="w-full max-h-56 object-contain rounded-xl border border-slate-100 bg-slate-50 cursor-zoom-in"
              />
            </button>
            {(() => {
              const mrp = Number(productDetail.mrp) || 0;
              const sell = Number(productDetail.listing?.price) || 0;
              const discount =
                mrp > sell && sell > 0 ? Math.round(((mrp - sell) / mrp) * 100) : 0;
              const Row = ({ label, value }) => (
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    {label}
                  </p>
                  <p className="text-[12px] font-semibold text-slate-800 mt-0.5 break-words">
                    {value ?? '—'}
                  </p>
                </div>
              );
              return (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <Row label="Brand" value={productDetail.brand || '—'} />
                  <Row label="Unit / pack" value={productDetail.unit || '—'} />
                  <Row label="SKU" value={productDetail.sku || '—'} />
                  <Row
                    label="Category"
                    value={productDetail.categoryId?.name || productDetail.categorySlug || '—'}
                  />
                  <Row
                    label="Subcategory"
                    value={
                      productDetail.subcategoryId?.name || productDetail.subcategorySlug || '—'
                    }
                  />
                  <Row
                    label="Approval status"
                    value={productDetail.approvalStatus || 'approved'}
                  />
                  <Row label="MRP" value={`₹${mrp || '—'}`} />
                  <Row label="Selling price" value={`₹${sell || '—'}`} />
                  <Row label="Discount" value={discount > 0 ? `${discount}% off` : '—'} />
                  <Row
                    label="Stock quantity"
                    value={String(productDetail.listing?.stockQuantity ?? 0)}
                  />
                  <Row
                    label="Availability"
                    value={
                      productDetail.listing?.isAvailable === false ? 'Hidden / OOS' : 'Available'
                    }
                  />
                  <Row
                    label="Added on"
                    value={
                      productDetail.createdAt
                        ? new Date(productDetail.createdAt).toLocaleString('en-IN')
                        : '—'
                    }
                  />
                </div>
              );
            })()}
            <div>
              <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                Description
              </p>
              <p className="text-[12px] font-semibold text-slate-700 whitespace-pre-wrap mt-1 rounded-xl border border-slate-100 px-3 py-2">
                {productDetail.description?.trim() || 'No description'}
              </p>
            </div>
            {productDetail.rejectionReason ? (
              <div className="rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800">
                Rejection note: {productDetail.rejectionReason}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {productZoomUrl ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/70"
          onClick={() => setProductZoomUrl('')}
          role="presentation"
        >
          <div
            className="relative w-full max-w-3xl max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <button
              type="button"
              onClick={() => setProductZoomUrl('')}
              className="absolute -top-2 -right-2 z-10 px-3 py-1.5 rounded-lg bg-white text-xs font-bold border shadow"
            >
              Close
            </button>
            <img
              src={productZoomUrl}
              alt="Product zoom"
              className="w-full max-h-[85vh] object-contain rounded-2xl bg-white border border-slate-200"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
