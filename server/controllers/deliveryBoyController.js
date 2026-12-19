const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Order = require('../models/Order');
const Delivery = require('../models/Delivery');
const Store = require('../models/Store');
const RiderRequest = require('../models/RiderRequest');
const RiderNotification = require('../models/RiderNotification');
const { issueOtp, verifyOtp, normalizePhone } = require('../utils/otpStore');
const { OTP_AUTH_ENABLED } = require('../utils/authFlags');
const { signToken } = require('../middleware/auth');
const { publicUser } = require('./authController');
const { recipientEarningStatement } = require('../utils/payoutSettlement');

const pushRiderNotify = async (riderId, payload) => {
  try {
    await RiderNotification.create({ riderId, ...payload });
  } catch {
    /* ignore */
  }
};

const canWork = (rider) =>
  rider &&
  rider.role === 'driver' &&
  rider.status === 'approved' &&
  rider.isActive !== false &&
  rider.status !== 'inactive' &&
  rider.status !== 'suspended';

const mapRiderProfile = (u) => ({
  ...publicUser(u),
  fullAddress: u.fullAddress || '',
  vehicleType: u.vehicleType || '',
  vehicleModel: u.vehicleModel || '',
  plateNumber: u.plateNumber || '',
  licenseNo: u.licenseNo || '',
  aadhaarNo: u.aadhaarNo || '',
  idProofUrl: u.idProofUrl || '',
  rcDocUrl: u.rcDocUrl || '',
  licenseDocUrl: u.licenseDocUrl || '',
  insuranceDocUrl: u.insuranceDocUrl || '',
  bikePhotoUrl: u.bikePhotoUrl || '',
  bankAccount: u.bankAccount || '',
  ifsc: u.ifsc || '',
  bankProofUrl: u.bankProofUrl || '',
  isOnline: !!u.isOnline,
  isActive: u.isActive !== false,
  statusReason: u.statusReason || '',
  todayEarnings: u.todayEarnings || 0,
  monthEarnings: u.monthEarnings || 0,
  pendingPayout: u.pendingPayout || 0,
  paidPayout: u.paidPayout || 0,
  completedDeliveries: u.completedDeliveries || 0,
  failedDeliveries: u.failedDeliveries || 0,
  cancelledDeliveries: u.cancelledDeliveries || 0,
  payoutHistory: u.payoutHistory || []
});

const enrichDelivery = async (d) => {
  const order = await Order.findById(d.orderId).populate('storeId').lean();
  if (!order) return { ...d.toObject?.() || d, order: null };
  const store = order.storeId;
  return {
    ...(d.toObject ? d.toObject() : d),
    orderNumber: order.orderNumber,
    orderStatus: order.status,
    otpCode: order.otpCode,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress,
    pincode: order.pincode,
    items: order.items,
    grandTotal: order.grandTotal,
    paymentMode: order.paymentMode,
    paymentStatus: order.paymentStatus,
    storeName: store?.name || '',
    storePhone: store?.phone || '',
    storeAddress: store?.address || '',
    storeLat: store?.location?.coordinates?.[1],
    storeLng: store?.location?.coordinates?.[0],
    packageCount: d.packageCount || order.items?.length || 1
  };
};

// ─── Auth ───────────────────────────────────────────────────
const sendRiderOtp = async (req, res, next) => {
  try {
    if (!OTP_AUTH_ENABLED) {
      return res.status(400).json({
        success: false,
        message: 'OTP temporarily disabled — use password login'
      });
    }
    const { phone, purpose = 'login' } = req.body;
    if (!phone) return res.status(400).json({ success: false, message: 'phone required' });
    const existing = await User.findOne({ phone: normalizePhone(phone), role: 'driver' });
    if (purpose === 'register' && existing) {
      return res.status(409).json({ success: false, message: 'Phone already registered' });
    }
    if (purpose === 'login' && !existing) {
      return res.status(404).json({ success: false, message: 'Delivery partner not found' });
    }
    const result = await issueOtp(phone);
    res.json({
      success: true,
      mode: result.mode,
      ...(result.otp ? { otp: result.otp, demoOtp: result.demoOtp || result.otp } : {}),
      message: result.message || 'OTP sent to your mobile number'
    });
  } catch (error) {
    next(error);
  }
};

const registerRider = async (req, res, next) => {
  try {
    const b = req.body;
    if (!b.name || !b.phone) {
      return res.status(400).json({ success: false, message: 'name and phone required' });
    }
    if (OTP_AUTH_ENABLED) {
      if (!b.otp) {
        return res.status(400).json({ success: false, message: 'otp required' });
      }
      if (!verifyOtp(b.phone, b.otp)) {
        return res.status(400).json({ success: false, message: 'Invalid OTP' });
      }
    }
    const phone = normalizePhone(b.phone);
    if (await User.findOne({ phone, role: 'driver' })) {
      return res.status(409).json({
        success: false,
        message: 'This mobile is already registered as a rider'
      });
    }
    const emailNorm = b.email ? String(b.email).trim().toLowerCase() : '';
    if (!emailNorm) {
      return res.status(400).json({ success: false, message: 'email is required' });
    }
    if (await User.findOne({ email: emailNorm, role: 'driver' })) {
      return res.status(409).json({
        success: false,
        message: 'This email is already registered as a rider'
      });
    }
    if (!b.password || String(b.password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password is required (min 6 characters)'
      });
    }

    const requiredText = [
      ['fullAddress', 'full address'],
      ['city', 'city'],
      ['aadhaarNo', 'Aadhaar number'],
      ['vehicleType', 'bike / vehicle type'],
      ['vehicleModel', 'vehicle model'],
      ['plateNumber', 'vehicle registration number'],
      ['licenseNo', 'driving licence number'],
      ['bankAccount', 'bank account'],
      ['ifsc', 'IFSC']
    ];
    for (const [key, label] of requiredText) {
      if (!String(b[key] || '').trim()) {
        return res.status(400).json({ success: false, message: `${label} is required` });
      }
    }
    const requiredDocs = [
      ['avatarUrl', 'photograph'],
      ['idProofUrl', 'Aadhaar / ID proof'],
      ['rcDocUrl', 'RC document'],
      ['licenseDocUrl', 'driving licence document'],
      ['insuranceDocUrl', 'bike insurance document'],
      ['bikePhotoUrl', 'bike photograph'],
      ['bankProofUrl', 'bank proof']
    ];
    for (const [key, label] of requiredDocs) {
      if (!String(b[key] || '').trim()) {
        return res.status(400).json({ success: false, message: `${label} upload is required` });
      }
    }

    const password = b.password;
    const hash = await bcrypt.hash(password, 10);
    const rider = await User.create({
      name: b.name,
      phone,
      email: emailNorm,
      password: hash,
      role: 'driver',
      status: 'pending',
      phoneVerified: OTP_AUTH_ENABLED ? true : false,
      isOnline: false,
      isActive: false,
      avatarUrl: b.avatarUrl || '',
      fullAddress: b.fullAddress || '',
      city: b.city || '',
      aadhaarNo: b.aadhaarNo || '',
      idProofUrl: b.idProofUrl || '',
      vehicleType: b.vehicleType || b.bikeName || '',
      vehicleModel: b.vehicleModel || '',
      plateNumber: b.plateNumber || '',
      licenseNo: b.licenseNo || '',
      rcDocUrl: b.rcDocUrl || '',
      licenseDocUrl: b.licenseDocUrl || '',
      insuranceDocUrl: b.insuranceDocUrl || '',
      bikePhotoUrl: b.bikePhotoUrl || '',
      bankAccount: b.bankAccount || '',
      ifsc: b.ifsc || '',
      bankProofUrl: b.bankProofUrl || ''
    });
    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'rider_application',
        title: 'Delivery partner pending approval',
        body: `${rider.name} (${rider.phone}) — ${rider._id}`,
        entityType: 'user',
        entityId: rider._id,
        linkTab: 'delivery',
        dedupeKey: `rider_application:${rider._id}`
      });
    } catch {
      /* non-blocking */
    }

    let emailsQueued = 0;
    const mailPayload = {
      applicationId: String(rider._id),
      ownerName: rider.name,
      name: rider.name,
      phone: rider.phone,
      email: emailNorm,
      city: rider.city || '',
      address: rider.fullAddress || '',
      fullAddress: rider.fullAddress || '',
      aadhaarNo: rider.aadhaarNo || '',
      vehicleType: rider.vehicleType || '',
      vehicleModel: rider.vehicleModel || '',
      plateNumber: rider.plateNumber || '',
      licenseNo: rider.licenseNo || '',
      bankAccount: rider.bankAccount || '',
      ifsc: rider.ifsc || '',
      createdAt: rider.createdAt
    };

    try {
      const { queueEmail } = require('../utils/emailQueue');
      const {
        riderRegistrationConfirmation,
        riderRegistrationAdminAlert
      } = require('../utils/emailTemplates');
      const { getOrCreateEmailSettings } = require('../utils/emailSettingsStore');
      const emailCfg = await getOrCreateEmailSettings();
      const adminInboxes = String(
        emailCfg.adminEmail || process.env.ADMIN_EMAIL || 'admin@japto.in'
      )
        .split(/[,;]+/)
        .map((x) => x.trim().toLowerCase())
        .filter((x) => x.includes('@'));

      const applicantMail = await riderRegistrationConfirmation(mailPayload);
      const adminMail = await riderRegistrationAdminAlert(mailPayload);

      if (!applicantMail?.html || !adminMail?.html) {
        throw new Error('Rider email templates missing HTML body');
      }

      if (emailNorm) {
        await queueEmail({
          to: emailNorm,
          subject: applicantMail.subject,
          html: applicantMail.html,
          text: applicantMail.text,
          template: 'rider_registration_confirmation',
          meta: {
            applicationId: String(rider._id),
            userId: String(rider._id),
            role: 'driver'
          }
        });
        emailsQueued += 1;
      } else {
        console.warn(
          `[EMAIL] rider ${rider._id}: applicant email empty — rider confirmation skipped`
        );
      }

      if (adminInboxes.length) {
        for (const adminTo of adminInboxes) {
          // Skip duplicate if rider email is the same as admin inbox
          if (adminTo === emailNorm) continue;
          await queueEmail({
            to: adminTo,
            subject: adminMail.subject,
            html: adminMail.html,
            text: adminMail.text,
            template: 'rider_registration_admin_alert',
            meta: {
              applicationId: String(rider._id),
              userId: String(rider._id),
              role: 'driver'
            }
          });
          emailsQueued += 1;
        }
      } else {
        console.warn(`[EMAIL] rider ${rider._id}: adminEmail empty — admin alert skipped`);
      }
    } catch (mailErr) {
      console.error(
        `[EMAIL] rider register queue failed for ${rider._id}:`,
        mailErr?.message || mailErr
      );
    }

    // Respond immediately — SMTP must not block Application ID UI
    res.status(201).json({
      success: true,
      message:
        'Registration submit हो गई। कृपया अपना ईमेल चेक करें। Admin approval के बाद password से login करें।',
      applicationId: String(rider._id),
      data: {
        applicationId: String(rider._id),
        user: mapRiderProfile(rider),
        token: null,
        emailsQueued
      }
    });

    setImmediate(() => {
      Promise.resolve()
        .then(async () => {
          const { sendQueuedEmails } = require('../utils/sendQueuedEmails');
          const result = await sendQueuedEmails({ limit: 20 });
          console.log(
            `[EMAIL] rider ${rider._id} flush: processed=${result.processed} sent=${result.sent} failed=${result.failed}` +
              (result.skippedReason ? ` skipped=${result.skippedReason}` : '')
          );
          if (result.errors?.length) {
            console.error(`[EMAIL] rider ${rider._id} flush errors:`, result.errors);
          }
        })
        .catch((err) => {
          console.error(
            `[EMAIL] rider ${rider._id} background flush failed:`,
            err?.message || err
          );
        });
    });
  } catch (error) {
    next(error);
  }
};

const loginRiderOtp = async (req, res, next) => {
  try {
    if (!OTP_AUTH_ENABLED) {
      return res.status(400).json({
        success: false,
        message: 'OTP login temporarily disabled — use password login'
      });
    }
    const { phone, otp } = req.body;
    if (!verifyOtp(phone, otp)) {
      return res.status(400).json({ success: false, message: 'Invalid OTP' });
    }
    const user = await User.findOne({ phone: normalizePhone(phone), role: 'driver' });
    if (!user) return res.status(404).json({ success: false, message: 'Not found' });
    if (user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: `Account suspended${user.statusReason ? `: ${user.statusReason}` : ''}`
      });
    }
    const token = signToken(user);
    res.json({ success: true, data: { token, user: mapRiderProfile(user) } });
  } catch (error) {
    next(error);
  }
};

const loginRiderEmail = async (req, res, next) => {
  try {
    const { phone, password } = req.body;
    if (!phone || !password) {
      return res.status(400).json({ success: false, message: 'Phone and password required' });
    }
    const user = await User.findOne({ phone: normalizePhone(phone), role: 'driver' });
    if (!user || !user.password) {
      return res.status(401).json({ success: false, message: 'Invalid phone or password' });
    }
    const ok = await bcrypt.compare(String(password), user.password);
    if (!ok) {
      return res.status(401).json({ success: false, message: 'Invalid phone or password' });
    }
    if (user.status === 'pending') {
      return res.status(403).json({ success: false, message: 'Account pending Admin approval' });
    }
    if (user.status === 'suspended' || user.status === 'rejected') {
      return res.status(403).json({
        success: false,
        message: `Account is ${user.status}${user.statusReason ? `: ${user.statusReason}` : ''}`
      });
    }
    const token = signToken(user);
    res.json({ success: true, data: { token, user: mapRiderProfile(user) } });
  } catch (error) {
    next(error);
  }
};

// ─── Profile ────────────────────────────────────────────────
const getMyProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    res.json({ success: true, data: mapRiderProfile(user), canWork: canWork(user) });
  } catch (error) {
    next(error);
  }
};

const updateMyProfile = async (req, res, next) => {
  try {
    return res.status(403).json({
      success: false,
      message:
        'Profile is read-only. Submit a Requests update — Admin must approve before changes apply.'
    });
  } catch (error) {
    next(error);
  }
};

const setDuty = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!canWork(user)) {
      return res.status(403).json({
        success: false,
        message: 'Account not approved/active — cannot go on duty'
      });
    }
    user.isOnline = !!req.body.isOnline;
    await user.save();
    res.json({ success: true, data: mapRiderProfile(user) });
  } catch (error) {
    next(error);
  }
};

// ─── Orders ─────────────────────────────────────────────────
const listMyDeliveries = async (req, res, next) => {
  try {
    if (!canWork(req.user) && req.user.status !== 'approved') {
      // pending riders see empty
    }
    const { status, date } = req.query;
    const filter = { driverId: req.user._id };
    if (status) filter.status = status;
    if (date) {
      const start = new Date(date);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      filter.createdAt = { $gte: start, $lt: end };
    }
    const rows = await Delivery.find(filter).sort({ createdAt: -1 }).limit(100);
    const data = await Promise.all(rows.map(enrichDelivery));
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const {
  riderOfferAllowed,
  acceptOfferAtomic,
  confirmPickupAtomic,
  completeAssignedDelivery,
  advanceRiderStatus
} = require('../utils/fulfillmentExclusive');
const { emitOrderSync } = require('../utils/deliverySync');

const listAvailableOrders = async (req, res, next) => {
  try {
    if (!canWork(req.user)) {
      return res.status(403).json({ success: false, message: 'Not approved for deliveries' });
    }
    const offeredRaw = await Delivery.find({
      $or: [
        { driverId: req.user._id, status: { $in: ['offered', 'assigned'] } },
        { driverId: null, status: 'offered' },
        { status: 'offered', driverId: { $exists: false } }
      ]
    })
      .sort({ createdAt: -1 })
      .limit(50);

    const linkedOrders = await Order.find({
      _id: { $in: offeredRaw.map((d) => d.orderId) }
    })
      .select('orderType deliveryMethod status fulfillmentLock fulfillmentSelected')
      .lean();
    const linkedById = new Map(linkedOrders.map((o) => [String(o._id), o]));
    const offered = [];
    for (const d of offeredRaw) {
      const linked = linkedById.get(String(d.orderId));
      const hidden = !riderOfferAllowed(linked);
      if (hidden) {
        if (d.status === 'offered' || d.status === 'assigned') {
          await Delivery.updateOne(
            { _id: d._id, status: { $in: ['offered', 'assigned'] } },
            {
              $set: {
                status: 'cancelled',
                driverId: null,
                driverName: '',
                driverPhone: '',
                driverVehicle: ''
              },
              $inc: { assignmentVersion: 1 },
              $push: { statusHistory: { status: 'cancelled', at: new Date() } }
            }
          );
        }
        continue;
      }
      offered.push(d);
    }

    const mine = offered.filter(
      (d) =>
        !d.driverId ||
        String(d.driverId) === String(req.user._id) ||
        ['offered', 'assigned'].includes(d.status)
    );
    const data = await Promise.all(mine.map(enrichDelivery));
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const acceptDelivery = async (req, res, next) => {
  try {
    if (!canWork(req.user)) {
      return res.status(403).json({ success: false, message: 'Not approved for deliveries' });
    }

    const vehicleBits = [
      req.user.vehicleType,
      req.user.vehicleModel,
      req.user.plateNumber ? `(${req.user.plateNumber})` : ''
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const claimed = await acceptOfferAtomic({
      deliveryId: req.params.id,
      rider: { ...req.user.toObject?.() || req.user, driverVehicle: vehicleBits.join(' ') },
      expectedVersion: req.body?.assignmentVersion
    });
    if (!claimed.ok) {
      return res.status(claimed.status).json({ success: false, message: claimed.message });
    }
    const d = claimed.delivery;
    const order = claimed.order;

    await pushRiderNotify(req.user._id, {
      type: 'assignment',
      title: 'Order accepted',
      body: 'Proceed to pickup location',
      meta: { deliveryId: d._id }
    });

    try {
      const io = req.app.get('io');
      if (io) {
        const payload = {
          orderId: d.orderId,
          orderNumber: order?.orderNumber,
          deliveryId: d._id,
          status: d.status,
          driverName: d.driverName,
          driverPhone: d.driverPhone,
          driverVehicle: d.driverVehicle
        };
        emitOrderSync(io, order, 'delivery:assigned', { ...payload, driverId: req.user._id });
        io.to('riders').emit('delivery:assigned', payload);
      }
    } catch {
      /* non-blocking */
    }
    res.json({ success: true, data: await enrichDelivery(d) });
  } catch (error) {
    next(error);
  }
};

const rejectDelivery = async (req, res, next) => {
  try {
    const { reason } = req.body;
    if (!reason) return res.status(400).json({ success: false, message: 'reason required' });
    const d = await Delivery.findById(req.params.id);
    if (!d) return res.status(404).json({ success: false, message: 'Not found' });
    // Only the assigned rider may reject their own assignment
    if (!d.driverId || String(d.driverId) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Only the assigned rider can reject this delivery' });
    }
    // One Delivery per order (unique orderId) — record rejection then re-offer same doc
    d.statusHistory = [
      ...(d.statusHistory || []),
      { status: 'rejected', at: new Date() },
      { status: 'offered', at: new Date() }
    ];
    d.rejectReason = String(reason);
    d.driverId = undefined;
    d.driverName = '';
    d.driverPhone = '';
    d.driverVehicle = '';
    d.status = 'offered';
    d.assignmentVersion = (d.assignmentVersion || 0) + 1;
    await d.save();
    res.json({ success: true, message: 'Rejected — order re-offered to other riders', data: d });
  } catch (error) {
    next(error);
  }
};

const updateDeliveryStatus = async (req, res, next) => {
  try {
    const claimed = await advanceRiderStatus({
      deliveryId: req.params.id,
      riderId: req.user._id,
      requestedStatus: req.body?.status,
      expectedVersion: req.body?.assignmentVersion
    });
    if (!claimed.ok) {
      return res.status(claimed.status).json({ success: false, message: claimed.message });
    }
    const io = req.app.get('io');
    if (io) {
      emitOrderSync(io, claimed.order, 'delivery:status', {
        status: claimed.delivery.status,
        assignmentVersion: claimed.delivery.assignmentVersion,
        driverId: req.user._id
      });
    }
    res.json({ success: true, data: await enrichDelivery(claimed.delivery) });
  } catch (error) {
    next(error);
  }
};

const confirmPickup = async (req, res, next) => {
  try {
    const claimed = await confirmPickupAtomic({
      deliveryId: req.params.id,
      riderId: req.user._id,
      expectedVersion: req.body?.assignmentVersion
    });
    if (!claimed.ok) {
      return res.status(claimed.status).json({ success: false, message: claimed.message });
    }
    const io = req.app.get('io');
    if (io && claimed.order) {
      emitOrderSync(io, claimed.order, 'delivery:status', {
        status: claimed.delivery.status,
        assignmentVersion: claimed.delivery.assignmentVersion,
        driverId: req.user._id
      });
    }
    res.json({ success: true, data: await enrichDelivery(claimed.delivery) });
  } catch (error) {
    next(error);
  }
};

const verifyOtpComplete = async (req, res, next) => {
  try {
    const { otp } = req.body;
    const existing = await Delivery.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Not found' });
    const order = await Order.findById(existing.orderId);
    if (
      order &&
      (order.status === 'cancelled' ||
        order.status === 'rejected' ||
        existing.status === 'cancelled' ||
        existing.status === 'rejected')
    ) {
      return res.status(409).json({ success: false, message: 'Cannot complete a cancelled order' });
    }
    if (!existing.driverId || String(existing.driverId) !== String(req.user._id)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (String(otp).trim() !== String(order.otpCode).trim()) {
      return res.status(400).json({ success: false, message: 'Incorrect OTP — delivery not completed' });
    }

    const claimed = await completeAssignedDelivery({
      deliveryId: req.params.id,
      riderId: req.user._id
    });
    if (!claimed.ok) {
      return res.status(claimed.status).json({ success: false, message: claimed.message });
    }
    const { postDeliveryFinancials } = require('../utils/financialPosting');
    await postDeliveryFinancials({ order: claimed.order, delivery: claimed.delivery });
    if (claimed.already) {
      return res.json({
        success: true,
        message: 'Delivery already completed',
        data: await enrichDelivery(claimed.delivery)
      });
    }

    const io = req.app.get('io');
    if (io) {
      emitOrderSync(io, claimed.order, 'delivery:completed', {
        orderNumber: claimed.order.orderNumber,
        status: 'completed'
      });
      io.to('riders').emit('delivery:completed', {
        orderId: claimed.order._id,
        orderNumber: claimed.order.orderNumber
      });
    }

    res.json({
      success: true,
      message: 'Delivery completed',
      data: await enrichDelivery(claimed.delivery)
    });
  } catch (error) {
    next(error);
  }
};

// ─── History / earnings ─────────────────────────────────────
const getHistoryStats = async (req, res, next) => {
  try {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const riderId = req.user._id;
    const [todayOk, totalOk, pending, cancelled, todayList] = await Promise.all([
      Delivery.countDocuments({ driverId: riderId, status: 'delivered', updatedAt: { $gte: start } }),
      Delivery.countDocuments({ driverId: riderId, status: 'delivered' }),
      Delivery.countDocuments({
        driverId: riderId,
        status: { $in: ['accepted', 'reached_pickup', 'picked_up', 'on_the_way', 'reached_customer', 'assigned'] }
      }),
      Delivery.countDocuments({ driverId: riderId, status: { $in: ['cancelled', 'rejected'] } }),
      Delivery.find({ driverId: riderId }).sort({ createdAt: -1 }).limit(50)
    ]);
    const rows = await Promise.all(todayList.map(enrichDelivery));
    const user = await User.findById(riderId);
    res.json({
      success: true,
      data: {
        todayDeliveries: todayOk,
        totalSuccessful: totalOk,
        pending,
        cancelled,
        todayEarnings: user.todayEarnings || 0,
        monthEarnings: user.monthEarnings || 0,
        pendingPayment: user.pendingPayout || 0,
        paidPayment: user.paidPayout || 0,
        payoutHistory: user.payoutHistory || [],
        deliveries: rows
      }
    });
  } catch (error) {
    next(error);
  }
};

// ─── Notifications ──────────────────────────────────────────
const listNotifications = async (req, res, next) => {
  try {
    const data = await RiderNotification.find({ riderId: req.user._id }).sort({ createdAt: -1 }).limit(100);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const markAllNotificationsRead = async (req, res, next) => {
  try {
    await RiderNotification.updateMany({ riderId: req.user._id, read: false }, { read: true });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

const markNotificationRead = async (req, res, next) => {
  try {
    const data = await RiderNotification.findOneAndUpdate(
      { _id: req.params.id, riderId: req.user._id },
      { read: true },
      { new: true }
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

// ─── Requests ───────────────────────────────────────────────
const listRequests = async (req, res, next) => {
  try {
    const data = await RiderRequest.find({ riderId: req.user._id }).sort({ createdAt: -1 });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const applyRiderRequestedChanges = async (requestDoc) => {
  if (!requestDoc?.requestedChanges || !requestDoc.riderId) return null;
  const user = await User.findById(requestDoc.riderId);
  if (!user || user.role !== 'driver') return null;

  const c = requestDoc.requestedChanges || {};
  const type = requestDoc.type;
  const setIf = (key, val) => {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      user[key] = typeof val === 'string' ? String(val).trim() : val;
    }
  };

  if (type === 'profile' || type === 'contact') {
    setIf('name', c.name);
    setIf('email', c.email ? String(c.email).trim().toLowerCase() : undefined);
  }
  if (type === 'address' || type === 'profile') {
    setIf('fullAddress', c.fullAddress);
    setIf('city', c.city);
  }
  if (type === 'bank' || type === 'payment') {
    setIf('bankAccount', c.bankAccount);
    setIf('ifsc', c.ifsc ? String(c.ifsc).trim().toUpperCase() : undefined);
    setIf('bankProofUrl', c.bankProofUrl);
  }
  if (type === 'vehicle') {
    setIf('vehicleType', c.vehicleType);
    setIf('vehicleModel', c.vehicleModel);
    setIf('plateNumber', c.plateNumber ? String(c.plateNumber).trim().toUpperCase() : undefined);
    setIf('licenseNo', c.licenseNo ? String(c.licenseNo).trim().toUpperCase() : undefined);
    setIf('rcDocUrl', c.rcDocUrl);
    setIf('licenseDocUrl', c.licenseDocUrl);
    setIf('insuranceDocUrl', c.insuranceDocUrl);
    setIf('bikePhotoUrl', c.bikePhotoUrl);
  }
  if (type === 'document') {
    const allowedDocFields = [
      'avatarUrl',
      'idProofUrl',
      'rcDocUrl',
      'licenseDocUrl',
      'insuranceDocUrl',
      'bankProofUrl',
      'bikePhotoUrl'
    ];
    const field = String(c.documentField || '').trim();
    const url = String(c.documentUrl || c[field] || '').trim();
    if (field && allowedDocFields.includes(field) && url) {
      user[field] = url;
    } else {
      // legacy / multi-field payloads
      for (const key of allowedDocFields) setIf(key, c[key]);
    }
  }

  await user.save();
  return user;
};

const createRequest = async (req, res, next) => {
  try {
    const {
      type,
      message,
      sellerName,
      sellerPhone,
      shopName,
      shopAddress,
      shopInfo,
      requestedChanges
    } = req.body;
    if (!type || !message) {
      return res.status(400).json({ success: false, message: 'type and message required' });
    }
    // No leave/holiday — reject if someone tries
    if (type === 'leave' || type === 'holiday') {
      return res.status(400).json({
        success: false,
        message: 'Leave/holiday requests are not supported'
      });
    }
    const allowed = RiderRequest.RIDER_REQUEST_TYPES || [
      'profile',
      'contact',
      'address',
      'bank',
      'vehicle',
      'document',
      'payment',
      'seller_onboarding',
      'general',
      'other'
    ];
    if (!allowed.includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid request type' });
    }

    let changes = null;
    if (type === 'document') {
      const allowedDocFields = [
        'avatarUrl',
        'idProofUrl',
        'rcDocUrl',
        'licenseDocUrl',
        'insuranceDocUrl',
        'bankProofUrl',
        'bikePhotoUrl'
      ];
      const field = String(requestedChanges?.documentField || '').trim();
      const url = String(requestedChanges?.documentUrl || requestedChanges?.[field] || '').trim();
      if (!field || !allowedDocFields.includes(field)) {
        return res.status(400).json({
          success: false,
          message: 'Select a valid document type (Aadhaar, RC, Licence, etc.)'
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
    } else if (requestedChanges && typeof requestedChanges === 'object') {
      changes = requestedChanges;
    }

    const data = await RiderRequest.create({
      riderId: req.user._id,
      type,
      message: String(message).trim(),
      sellerName: sellerName || '',
      sellerPhone: sellerPhone || '',
      shopName: shopName || '',
      shopAddress: shopAddress || '',
      shopInfo: shopInfo || '',
      requestedChanges: changes
    });

    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'rider_request',
        title: `Rider request: ${type}`,
        body: String(message).trim().slice(0, 160),
        entityType: 'rider_request',
        entityId: data._id,
        linkTab: 'delivery',
        dedupeKey: `rider_request:${data._id}`
      });
    } catch {
      /* non-blocking */
    }

    res.status(201).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

// Admin: list/decide rider requests
const adminListRiderRequests = async (req, res, next) => {
  try {
    const data = await RiderRequest.find()
      .populate('riderId', 'name phone')
      .sort({ createdAt: -1 })
      .limit(200);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const adminDecideRiderRequest = async (req, res, next) => {
  try {
    const { status, adminNote } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'status must be approved|rejected' });
    }
    const data = await RiderRequest.findById(req.params.id);
    if (!data) {
      return res.status(404).json({ success: false, message: 'Request not found' });
    }
    data.status = status;
    data.adminNote = adminNote || '';
    data.decidedAt = new Date();
    await data.save();

    if (status === 'approved' && data.requestedChanges) {
      try {
        await applyRiderRequestedChanges(data);
      } catch (applyErr) {
        console.error('[rider request] apply changes failed:', applyErr?.message || applyErr);
      }
    }

    await pushRiderNotify(data.riderId, {
      type: 'admin_notice',
      title: `Request ${status}`,
      body: adminNote || `Your ${data.type} request was ${status}`,
      meta: { requestId: data._id }
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const getRiderEarnings = async (req, res, next) => {
  try {
    if (!req.user || req.user.role !== 'driver') {
      return res.status(403).json({ success: false, message: 'Only the rider can view these earnings' });
    }
    const result = await recipientEarningStatement('rider', req.user._id);
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  sendRiderOtp,
  registerRider,
  loginRiderOtp,
  loginRiderEmail,
  getMyProfile,
  updateMyProfile,
  setDuty,
  listMyDeliveries,
  listAvailableOrders,
  riderOfferAllowed,
  acceptDelivery,
  rejectDelivery,
  updateDeliveryStatus,
  confirmPickup,
  verifyOtpComplete,
  getHistoryStats,
  getRiderEarnings,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  listRequests,
  createRequest,
  adminListRiderRequests,
  adminDecideRiderRequest,
  canWork,
  pushRiderNotify,
  mapRiderProfile
};
