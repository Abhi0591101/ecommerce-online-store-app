require('dotenv').config();
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const connectDB = require('./config/db');
const errorHandler = require('./middleware/errorHandler');
const setupTrackingSocket = require('./sockets/trackingSocket');

// Register models used in populate() so refs resolve at runtime
require('./models/User');
require('./models/Category');
require('./models/Store');
require('./models/Product');
require('./models/StoreProductPricing');
require('./models/Order');
require('./models/Delivery');
require('./models/Service');
require('./models/ServiceArea');
require('./models/SupportRequest');
require('./models/SellerNotification');
require('./models/ProductReview');
require('./models/Franchise');
require('./models/Coupon');
require('./models/Banner');
require('./models/SiteSettings');
require('./models/Complaint');
require('./models/PlatformConfig');
require('./models/AdminNotification');
require('./models/AdminAlert');
require('./models/WalletLedger');
require('./models/CustomerNotification');
require('./models/Wishlist');
require('./models/RiderRequest');
require('./models/RiderNotification');
require('./models/FranchiseNotification');
require('./models/EmailQueue');
require('./models/EmailSettings');
require('./models/InventoryReservation');
require('./models/PaymentAttempt');
require('./models/VerifiedPayment');
require('./models/InventoryLedger');
require('./models/RefundJob');
require('./models/ReturnRequest');
require('./models/ReturnLineHold');
require('./models/ReturnEvidence');
require('./models/ReturnLogistics');

const authRoutes = require('./routes/authRoutes');
const customerRoutes = require('./routes/customerRoutes');
const deliveryBoyRoutes = require('./routes/deliveryBoyRoutes');
const franchiseRoutes = require('./routes/franchiseRoutes');
const codapionRoutes = require('./routes/codapionRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const storeRoutes = require('./routes/storeRoutes');
const productRoutes = require('./routes/productRoutes');
const orderRoutes = require('./routes/orderRoutes');
const deliveryRoutes = require('./routes/deliveryRoutes');
const serviceRoutes = require('./routes/serviceRoutes');
const locationRoutes = require('./routes/locationRoutes');
const riderRoutes = require('./routes/riderRoutes');
const supportRoutes = require('./routes/supportRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const sellerRoutes = require('./routes/sellerRoutes');
const adminRoutes = require('./routes/adminRoutes');
const { getSettings, listBanners } = require('./controllers/adminController');

const isProd = process.env.NODE_ENV === 'production';

// Don't crash the process if Mongo is briefly unavailable — keep serving API/static
connectDB().catch((err) => {
  console.error('MongoDB unavailable — API routes may fail until reconnected:', err.message);
});

// Inventory / payment reconciliation loop (multi-instance safe via atomic claims)
setInterval(() => {
  try {
    const {
      expireStaleReservations,
      reconcileOrphanHeldOrders
    } = require('./utils/inventory');
    const { processDueRefunds, reconcilePaidAttemptsWithoutOrders } = require('./utils/refundService');
    const { reconcilePendingInventoryRestores } = require('./utils/orderCancelService');
    const { reconcilePendingLedgers } = require('./utils/stockMutation');
    expireStaleReservations().catch(() => {});
    reconcileOrphanHeldOrders().catch(() => {});
    reconcilePendingInventoryRestores().catch(() => {});
    reconcilePendingLedgers().catch(() => {});
    processDueRefunds().catch(() => {});
    reconcilePaidAttemptsWithoutOrders().catch(() => {});
  } catch {
    /* model/db not ready */
  }
}, 60 * 1000);

const app = express();
const server = http.createServer(app);

/**
 * CORS: allow apex + www (+ optional comma-separated CLIENT_ORIGIN).
 * Browser on https://www.japto.in calling https://japto.in/api is cross-origin.
 */
const DEFAULT_PROD_ORIGINS = [
  'https://japto.in',
  'https://www.japto.in',
  'http://japto.in',
  'http://www.japto.in'
];
const envOrigins = String(process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const ALLOWED_ORIGINS = new Set([
  ...(isProd ? DEFAULT_PROD_ORIGINS : ['http://localhost:5173', 'http://127.0.0.1:5173']),
  ...envOrigins
]);

const corsOrigin = (origin, cb) => {
  // Same-origin / server-to-server / curl (no Origin header)
  if (!origin) return cb(null, true);
  if (ALLOWED_ORIGINS.has(origin) || ALLOWED_ORIGINS.has('*')) return cb(null, true);
  // Reflect exact origin when CLIENT_ORIGIN=true legacy / wildcard intent
  if (envOrigins.includes('true') || process.env.CLIENT_ORIGIN === 'true') {
    return cb(null, true);
  }
  return cb(null, false);
};

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    credentials: true
  }
});

app.set('io', io);
setupTrackingSocket(io);

app.use(
  cors({
    origin: corsOrigin,
    credentials: true
  })
);

// Razorpay webhook needs raw body for signature verification (before JSON parser)
const { razorpayWebhook } = require('./controllers/paymentController');
app.post(
  '/api/payments/razorpay/webhook',
  express.raw({ type: 'application/json' }),
  razorpayWebhook
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Uploaded KYC / payment proofs (disk) — under /api so nginx /api proxy serves them
const { ensureUploadsRoot } = require('./utils/uploadsPath');
const uploadsRoot = ensureUploadsRoot();
console.log(`Uploads directory: ${uploadsRoot}`);

const sendUploadFile = (req, res, next) => {
  try {
    const p = req.params?.path ?? req.params?.[0] ?? '';
    const captured = Array.isArray(p) ? p.join('/') : String(p);
    const raw = captured.replace(/^\/+/, '').split('?')[0];
    const rel = decodeURIComponent(raw);
    if (!rel || rel.includes('..') || path.isAbsolute(rel)) {
      return res.status(400).type('text').send('Invalid media path');
    }
    const abs = path.resolve(uploadsRoot, rel);
    const rootResolved = path.resolve(uploadsRoot);
    if (abs !== rootResolved && !abs.startsWith(rootResolved + path.sep)) {
      return res.status(400).type('text').send('Invalid media path');
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      console.warn(`Media file missing: ${abs}`);
      return res.status(404).type('text').send('File not found');
    }
    // inline so phone browsers open image/PDF instead of forcing download-only
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(abs);
  } catch (err) {
    return next(err);
  }
};

// Express 5 named wildcard — reliable on phone / nginx /api proxy
app.get('/api/media/{*path}', sendUploadFile);
app.get('/uploads/{*path}', sendUploadFile);
app.use('/api/media', express.static(uploadsRoot, { fallthrough: true, index: false }));
app.use('/uploads', express.static(uploadsRoot, { fallthrough: true, index: false }));

// Brand assets (logo for app + absolute URL in emails when needed)
const serverPublic = path.join(__dirname, 'public');
if (fs.existsSync(serverPublic)) {
  app.use(express.static(serverPublic));
}

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Japto.in API is running',
    timestamp: new Date().toISOString(),
    env: process.env.NODE_ENV || 'development'
  });
});

app.use('/api/uploads', require('./routes/uploadRoutes'));
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/stores', storeRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/delivery', deliveryRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/riders', riderRoutes);
app.use('/api/support-requests', supportRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/seller', sellerRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/cod-remittance', require('./routes/codRemittanceRoutes'));
app.use('/api/customer', customerRoutes);
app.use('/api/delivery-boy', deliveryBoyRoutes);
app.use('/api/franchise', franchiseRoutes);
app.use('/api/codapion', codapionRoutes);

// Public site content (no auth)
app.get('/api/public/settings', getSettings);
app.get('/api/public/banners', listBanners);

// SEO — must be before SPA fallback so crawlers get real XML/text
const { robotsTxt, sitemapXml } = require('./utils/seoRoutes');
app.get('/robots.txt', robotsTxt);
app.get('/sitemap.xml', sitemapXml);

// Production: optionally serve the Vite React build from ../client/dist
const clientDist = path.join(__dirname, '../client/dist');
if (isProd && fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  // SPA fallback for non-API routes (Express 5 safe)
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api')) return next();
    if (req.path.startsWith('/uploads')) return next();
    if (req.path === '/robots.txt' || req.path === '/sitemap.xml') return next();
    res.sendFile(path.join(clientDist, 'index.html'), (err) => {
      if (err) next(err);
    });
  });
  console.log(`Serving React build from ${clientDist}`);
}

app.use(errorHandler);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT} (${process.env.NODE_ENV || 'development'})`);
});
