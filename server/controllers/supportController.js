const SupportRequest = require('../models/SupportRequest');
const Store = require('../models/Store');
const { normalizePhone } = require('../utils/otpStore');

const ALLOWED_TYPES = [
  'profile',
  'bank',
  'contact',
  'document',
  'address',
  'promoters',
  'it_listing',
  'other'
];

const assertStoreOwner = async (user, storeId) => {
  const store = await Store.findById(storeId);
  if (!store) return { error: 'Store not found', code: 404 };
  if (user.role !== 'superadmin' && String(store.ownerId) !== String(user._id)) {
    return { error: 'Not your store', code: 403 };
  }
  return { store };
};

const normalizeAddressChanges = (raw = {}) => {
  const address = String(raw.address || '').trim();
  const pincode = String(raw.pincode || '').trim();
  const city = String(raw.city || '').trim();
  const state = String(raw.state || '').trim();
  const lat = raw.lat != null && raw.lat !== '' ? Number(raw.lat) : null;
  const lng = raw.lng != null && raw.lng !== '' ? Number(raw.lng) : null;

  if (!address || !pincode || !city) {
    return { error: 'Address change requires address, pincode and city' };
  }
  if (!/^[1-9]\d{5}$/.test(pincode)) {
    return { error: 'Valid 6-digit pincode required' };
  }

  const changes = { address, pincode, city };
  if (state) changes.state = state;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    changes.lat = lat;
    changes.lng = lng;
    changes.location = { type: 'Point', coordinates: [lng, lat] };
  }
  return { changes };
};

const normalizePromoterChanges = (raw = {}) => {
  const promoters = [
    {
      name: String(raw.promoter1Name || raw.promoters?.[0]?.name || '').trim(),
      phone: String(raw.promoter1Phone || raw.promoters?.[0]?.phone || '').trim()
    },
    {
      name: String(raw.promoter2Name || raw.promoters?.[1]?.name || '').trim(),
      phone: String(raw.promoter2Phone || raw.promoters?.[1]?.phone || '').trim()
    }
  ].map((p) => ({
    name: p.name,
    phone: p.phone ? normalizePhone(p.phone) : ''
  }));

  if (!promoters.some((p) => p.name || p.phone)) {
    return { error: 'At least one promoter name or mobile is required' };
  }
  return {
    changes: {
      promoters: promoters.filter((p) => p.name || p.phone),
      promoter1Name: promoters[0].name,
      promoter1Phone: promoters[0].phone,
      promoter2Name: promoters[1].name,
      promoter2Phone: promoters[1].phone
    }
  };
};

const normalizeProfileChanges = (raw = {}) => {
  const name = String(raw.name || raw.storeName || '').trim().slice(0, 80);
  const ownerName = String(raw.ownerName || '').trim().slice(0, 80);
  if (name.length < 2) return { error: 'Store name is required' };
  if (ownerName.length < 2) return { error: 'Owner name is required' };
  return { changes: { name, ownerName } };
};

const normalizeContactChanges = (raw = {}) => {
  let phone = String(raw.phone || '').replace(/\D/g, '');
  if (phone.length >= 12 && phone.startsWith('91')) phone = phone.slice(2);
  else if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  phone = phone.slice(0, 10);
  const email = String(raw.email || '').trim().toLowerCase();
  if (!/^[6-9]\d{9}$/.test(phone)) {
    return { error: 'Valid 10-digit mobile is required' };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Enter a valid email' };
  }
  const changes = { phone };
  if (email) changes.email = email;
  return { changes };
};

const normalizeBankChanges = (raw = {}, attachments = []) => {
  const bankAccount = String(raw.bankAccount || '').replace(/\D/g, '').slice(0, 18);
  const ifsc = String(raw.ifsc || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 11);
  const bankProofUrl = String(
    raw.bankProofUrl || (Array.isArray(attachments) ? attachments[0] : '') || ''
  ).trim();
  if (!/^\d{9,18}$/.test(bankAccount)) {
    return { error: 'Bank account must be 9–18 digits' };
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return { error: 'Valid IFSC is required' };
  }
  if (!bankProofUrl) return { error: 'Upload the bank proof' };
  return { changes: { bankAccount, ifsc, bankProofUrl } };
};

const mergeDecisionChanges = (type, existing, incoming, attachments = []) => {
  const raw = { ...(existing || {}), ...(incoming || {}) };
  if (type === 'address') return normalizeAddressChanges(raw);
  if (type === 'promoters') return normalizePromoterChanges(raw);
  if (type === 'profile') return normalizeProfileChanges(raw);
  if (type === 'contact') return normalizeContactChanges(raw);
  if (type === 'bank') return normalizeBankChanges(raw, attachments);
  return { changes: existing || null };
};

const assertSellerEmailFree = async (email, userId) => {
  if (!email) return {};
  const User = require('../models/User');
  const clash = await User.findOne({
    email: String(email).trim().toLowerCase(),
    role: 'store_owner',
    _id: { $ne: userId }
  }).select('_id');
  if (clash) return { error: 'This email is already used by another seller' };
  return {};
};

const assertSellerPhoneFree = async (phone, userId) => {
  if (!phone) return {};
  const User = require('../models/User');
  const clash = await User.findOne({
    phone: String(phone).trim(),
    role: 'store_owner',
    _id: { $ne: userId }
  }).select('_id');
  if (clash) return { error: 'This mobile is already used by another seller' };
  return {};
};

/** Apply approved structured changes onto the store */
const applyRequestedChanges = async (supportDoc) => {
  if (!supportDoc?.requestedChanges) return null;
  const store = await Store.findById(supportDoc.storeId);
  if (!store) return null;

  const c = supportDoc.requestedChanges;
  if (supportDoc.type === 'address') {
    if (c.address) store.address = c.address;
    if (c.pincode) store.pincode = c.pincode;
    if (c.city) store.city = c.city;
    if (c.location?.coordinates) store.location = c.location;
    else if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
      store.location = { type: 'Point', coordinates: [c.lng, c.lat] };
    }
  }
  if (supportDoc.type === 'promoters') {
    const hasFlat =
      c.promoter1Name != null ||
      c.promoter1Phone != null ||
      c.promoter2Name != null ||
      c.promoter2Phone != null;
    if (hasFlat) {
      store.promoters = [
        { name: c.promoter1Name || '', phone: c.promoter1Phone || '' },
        { name: c.promoter2Name || '', phone: c.promoter2Phone || '' }
      ].filter((p) => p.name || p.phone);
    } else if (Array.isArray(c.promoters)) {
      store.promoters = c.promoters;
    }
  }
  if (supportDoc.type === 'profile') {
    if (c.name) store.name = c.name;
    if (c.ownerName) store.ownerName = c.ownerName;
    if (store.ownerId && c.ownerName) {
      const User = require('../models/User');
      await User.updateOne({ _id: store.ownerId }, { $set: { name: c.ownerName } });
    }
  }
  if (supportDoc.type === 'contact') {
    if (c.phone) store.phone = c.phone;
    if (store.ownerId && (c.phone || c.email)) {
      const User = require('../models/User');
      const phoneFree = await assertSellerPhoneFree(c.phone, store.ownerId);
      if (phoneFree.error) {
        const err = new Error(phoneFree.error);
        err.statusCode = 409;
        throw err;
      }
      const free = await assertSellerEmailFree(c.email, store.ownerId);
      if (free.error) {
        const err = new Error(free.error);
        err.statusCode = 409;
        throw err;
      }
      const userPatch = {};
      if (c.phone) userPatch.phone = c.phone;
      if (c.email) userPatch.email = String(c.email).trim().toLowerCase();
      await User.updateOne({ _id: store.ownerId }, { $set: userPatch });
    }
  }
  if (supportDoc.type === 'bank') {
    if (c.bankAccount) store.bankAccount = c.bankAccount;
    if (c.ifsc) store.ifsc = c.ifsc;
    if (c.bankProofUrl) store.bankProofUrl = c.bankProofUrl;
  }
  if (supportDoc.type === 'document') {
    const allowedDocFields = [
      'panDocUrl',
      'gstDocUrl',
      'enrollmentDocUrl',
      'bankProofUrl',
      'fssaiDocUrl',
      'photoUrl'
    ];
    const field = String(c.documentField || '').trim();
    const url = String(c.documentUrl || c[field] || supportDoc.attachments?.[0] || '').trim();
    if (field && allowedDocFields.includes(field) && url) {
      store[field] = url;
    }
  }
  await store.save();
  return store;
};

// POST /api/support-requests
const createSupportRequest = async (req, res, next) => {
  try {
    const { storeId, type, message, attachments = [], requestedChanges } = req.body;
    if (!storeId || !type || !message) {
      return res.status(400).json({
        success: false,
        message: 'storeId, type and message are required'
      });
    }
    if (!ALLOWED_TYPES.includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid support request type' });
    }

    const check = await assertStoreOwner(req.user, storeId);
    if (check.error) {
      return res.status(check.code).json({ success: false, message: check.error });
    }

    let changes = null;
    if (type === 'address') {
      const normalized = normalizeAddressChanges(requestedChanges || {});
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      changes = normalized.changes;
    } else if (type === 'promoters') {
      const normalized = normalizePromoterChanges(requestedChanges || {});
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      changes = normalized.changes;
    } else if (type === 'profile') {
      const normalized = normalizeProfileChanges(requestedChanges || {});
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      changes = normalized.changes;
    } else if (type === 'contact') {
      const normalized = normalizeContactChanges(requestedChanges || {});
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      const freePhone = await assertSellerPhoneFree(normalized.changes.phone, req.user._id);
      if (freePhone.error) {
        return res.status(409).json({ success: false, message: freePhone.error });
      }
      const free = await assertSellerEmailFree(normalized.changes.email, req.user._id);
      if (free.error) {
        return res.status(409).json({ success: false, message: free.error });
      }
      changes = normalized.changes;
    } else if (type === 'bank') {
      const normalized = normalizeBankChanges(requestedChanges || {}, attachments);
      if (normalized.error) {
        return res.status(400).json({ success: false, message: normalized.error });
      }
      changes = normalized.changes;
    } else if (type === 'document') {
      const allowedDocFields = [
        'panDocUrl',
        'gstDocUrl',
        'enrollmentDocUrl',
        'bankProofUrl',
        'fssaiDocUrl',
        'photoUrl'
      ];
      const field = String(requestedChanges?.documentField || '').trim();
      const url = String(
        requestedChanges?.documentUrl ||
          requestedChanges?.[field] ||
          (Array.isArray(attachments) ? attachments[0] : '') ||
          ''
      ).trim();
      if (!field || !allowedDocFields.includes(field)) {
        return res.status(400).json({
          success: false,
          message: 'Select a valid document type (PAN, GST, Bank proof, etc.)'
        });
      }
      if (!url) {
        return res.status(400).json({
          success: false,
          message: 'Upload the new document file'
        });
      }
      changes = {
        documentField: field,
        documentLabel: String(requestedChanges?.documentLabel || field).trim(),
        documentUrl: url,
        [field]: url
      };
    } else if (type === 'it_listing') {
      const amount = Number(requestedChanges?.amount);
      const paymentProofUrl = String(
        requestedChanges?.paymentProofUrl ||
          (Array.isArray(attachments) ? attachments[0] : '') ||
          ''
      ).trim();
      const packageLabel = String(requestedChanges?.packageLabel || '').trim();
      if (!packageLabel) {
        return res.status(400).json({
          success: false,
          message: 'Select an IT listing package / service'
        });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Valid payment amount is required'
        });
      }
      if (!paymentProofUrl) {
        return res.status(400).json({
          success: false,
          message: 'Upload PhonePe payment screenshot'
        });
      }
      changes = {
        packageCategory: String(requestedChanges?.packageCategory || '').trim(),
        packageId: String(requestedChanges?.packageId || '').trim(),
        packageLabel,
        quantity: Math.max(1, Number(requestedChanges?.quantity) || 1),
        products: requestedChanges?.products ?? null,
        amount,
        paymentProofUrl,
        paymentMode: String(requestedChanges?.paymentMode || 'PHONEPE_QR').trim(),
        sellerNote: String(requestedChanges?.sellerNote || '').trim()
      };
    } else if (requestedChanges && typeof requestedChanges === 'object') {
      changes = requestedChanges;
    }

    const doc = await SupportRequest.create({
      sellerId: req.user._id,
      storeId,
      type,
      message: String(message).trim(),
      attachments: Array.isArray(attachments) ? attachments : [],
      requestedChanges: changes
    });

    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      const itAmount =
        type === 'it_listing' && doc.requestedChanges?.amount != null
          ? ` · ₹${Number(doc.requestedChanges.amount).toLocaleString('en-IN')}`
          : '';
      await pushAdminAlert({
        type: 'support',
        title:
          type === 'it_listing'
            ? `IT listing payment${itAmount}`
            : `Seller support: ${type}`,
        body: String(message).trim().slice(0, 160),
        entityType: 'support_request',
        entityId: doc._id,
        linkTab: 'complaints',
        dedupeKey: `support:${doc._id}`
      });
    } catch {
      /* non-blocking */
    }

    if (type === 'it_listing') {
      try {
        const { queueEmail } = require('../utils/emailQueue');
        const {
          itListingPaymentSellerConfirmation,
          itListingPaymentItTeamAlert
        } = require('../utils/emailTemplates');
        const { buildPaymentProofMailParts } = require('../utils/paymentProofMail');

        const rc = doc.requestedChanges || {};
        const store = check.store;
        const sellerEmail = String(req.user?.email || '').trim().toLowerCase();
        const proofParts = buildPaymentProofMailParts(rc.paymentProofUrl || '');
        const mailPayload = {
          orderId: String(doc._id),
          applicationId: String(doc._id),
          storeName: store.name || '',
          ownerName: store.ownerName || req.user?.name || '',
          phone: store.phone || req.user?.phone || '',
          email: sellerEmail,
          city: store.city || '',
          pincode: store.pincode || '',
          packageLabel: rc.packageLabel || '',
          packageCategory: rc.packageCategory || '',
          packageId: rc.packageId || '',
          quantity: rc.quantity || 1,
          products: rc.products,
          amount: rc.amount,
          paymentMode: rc.paymentMode || 'PHONEPE_QR',
          sellerNote: rc.sellerNote || '',
          paymentProofHtml: proofParts.paymentProofHtml,
          submittedAt: new Date(doc.createdAt || Date.now()).toLocaleString('en-IN')
        };

        const sellerMail = await itListingPaymentSellerConfirmation(mailPayload);
        const itMail = await itListingPaymentItTeamAlert(mailPayload);
        const mailAttachments = proofParts.attachments;
        const meta = {
          supportRequestId: String(doc._id),
          storeId: String(store._id),
          amount: rc.amount,
          packageId: rc.packageId || '',
          packageLabel: rc.packageLabel || ''
        };

        if (sellerEmail) {
          await queueEmail({
            to: sellerEmail,
            subject: sellerMail.subject,
            html: sellerMail.html,
            text: sellerMail.text,
            template: 'it_listing_seller_confirmation',
            attachments: mailAttachments,
            meta
          });
        }

        // IT team inboxes
        await queueEmail({
          to: 'abhishekdb13@gmail.com',
          cc: ['hemangsingh70@gmail.com'],
          subject: itMail.subject,
          html: itMail.html,
          text: itMail.text,
          template: 'it_listing_it_team_alert',
          attachments: mailAttachments,
          meta
        });
      } catch {
        /* non-blocking — order still saved */
      }
    }

    res.status(201).json({ success: true, data: doc });

    if (type === 'it_listing') {
      try {
        const { flushEmailQueueInBackground } = require('../utils/sendQueuedEmails');
        flushEmailQueueInBackground({ limit: 20 });
      } catch {
        /* ignore */
      }
    }
  } catch (error) {
    next(error);
  }
};

// GET /api/support-requests
const listSupportRequests = async (req, res, next) => {
  try {
    const { storeId, status } = req.query;
    const filter = {};

    if (req.user.role === 'superadmin') {
      if (storeId) filter.storeId = storeId;
      if (status) filter.status = status;
    } else {
      filter.sellerId = req.user._id;
      if (storeId) filter.storeId = storeId;
      if (status) filter.status = status;
    }

    const rows = await SupportRequest.find(filter)
      .populate('storeId', 'name')
      .populate('sellerId', 'name phone')
      .sort({ createdAt: -1 });

    res.json({ success: true, data: rows });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/support-requests/:id
const patchSupportRequest = async (req, res, next) => {
  try {
    const { status, adminNote, requestedChanges } = req.body;
    if (status && !['pending', 'resolved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    const doc = await SupportRequest.findById(req.params.id);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Support request not found' });
    }
    if (doc.status !== 'pending') {
      return res.status(409).json({ success: false, message: 'This request is already decided' });
    }

    if (status) doc.status = status;
    if (adminNote != null) doc.adminNote = adminNote;
    if (requestedChanges && typeof requestedChanges === 'object') {
      doc.requestedChanges = { ...(doc.requestedChanges || {}), ...requestedChanges };
    }
    if (doc.status === 'resolved') {
      const merged = mergeDecisionChanges(
        doc.type,
        doc.requestedChanges,
        null,
        doc.attachments
      );
      if (merged.error) {
        return res.status(400).json({ success: false, message: merged.error });
      }
      if (merged.changes) doc.requestedChanges = merged.changes;
      const freePhone = await assertSellerPhoneFree(doc.requestedChanges?.phone, doc.sellerId);
      if (freePhone.error) {
        return res.status(409).json({ success: false, message: freePhone.error });
      }
      const free = await assertSellerEmailFree(doc.requestedChanges?.email, doc.sellerId);
      if (free.error) {
        return res.status(409).json({ success: false, message: free.error });
      }
    }
    await doc.save();

    if (doc.status === 'resolved') {
      await applyRequestedChanges(doc);
    }
    if (doc.status === 'resolved' || doc.status === 'rejected') {
      try {
        const { notifySupportDecision } = require('../utils/sellerNotifications');
        await notifySupportDecision({
          sellerId: doc.sellerId,
          storeId: doc.storeId,
          supportType: doc.type,
          status: doc.status,
          adminNote: doc.adminNote,
          requestId: doc._id
        });
      } catch {
        /* decision already saved */
      }
    }

    res.json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createSupportRequest,
  listSupportRequests,
  patchSupportRequest,
  applyRequestedChanges,
  mergeDecisionChanges,
  assertSellerEmailFree,
  assertSellerPhoneFree,
  normalizeProfileChanges,
  normalizeContactChanges,
  normalizeBankChanges,
  ALLOWED_TYPES
};
