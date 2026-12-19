const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Franchise = require('../models/Franchise');
const FranchiseNotification = require('../models/FranchiseNotification');
const ServiceArea = require('../models/ServiceArea');
const Delivery = require('../models/Delivery');
const SiteSettings = require('../models/SiteSettings');
const PlatformConfig = require('../models/PlatformConfig');
const { issueOtp, verifyOtp, normalizePhone } = require('../utils/otpStore');
const { OTP_AUTH_ENABLED } = require('../utils/authFlags');
const { signToken } = require('../middleware/auth');
const { publicUser } = require('./authController');
const { recipientEarningStatement } = require('../utils/payoutSettlement');
const { queueEmail } = require('../utils/emailQueue');
const {
  franchiseApplicationConfirmation,
  franchiseApplicationAdminAlert
} = require('../utils/emailTemplates');

const nextApplicationId = async () => {
  const year = new Date().getFullYear();
  const count = await Franchise.countDocuments();
  return `JAPTO-FR-${year}-${String(count + 1).padStart(4, '0')}`;
};

const getFranchiseForUser = async (user) => {
  if (!user) return null;
  if (user.franchiseId) {
    return Franchise.findById(user.franchiseId);
  }
  return Franchise.findOne({
    $or: [{ ownerUserId: user._id }, { phone: user.phone }],
    status: { $in: ['approved', 'inactive'] }
  });
};

const pushFranchiseNotify = async (franchiseId, payload) => {
  try {
    await FranchiseNotification.create({ franchiseId, ...payload });
  } catch {
    /* ignore */
  }
};

const DEFAULT_FRANCHISE_REG_FEE = 500;
const DEFAULT_FEE_NOTE =
  '₹2,00,000 से ₹5,00,000 तक, शहर के अनुसार। अंतिम फीस Japto.in Head Office तय करेगा।';

const mapPublicInfo = async () => {
  const cfg = (await PlatformConfig.findOne({ key: 'default' })) || {};
  const settings = (await SiteSettings.findOne({ key: 'default' })) || {};
  const regFee = Number(cfg.franchiseRegistrationFee);
  const feeMin = Number(cfg.franchiseFeeMin);
  const feeMax = Number(cfg.franchiseFeeMax);
  return {
    franchiseRegistrationFee:
      Number.isFinite(regFee) && regFee >= 0 ? regFee : DEFAULT_FRANCHISE_REG_FEE,
    franchiseFeeMin: Number.isFinite(feeMin) && feeMin >= 0 ? feeMin : 200000,
    franchiseFeeMax: Number.isFinite(feeMax) && feeMax >= 0 ? feeMax : 500000,
    franchiseFeeNote: cfg.franchiseFeeNote || DEFAULT_FEE_NOTE,
    gstNote: 'GST फ्रेंचाइज़ी फीस से अलग लगेगा।',
    refundPolicy: 'फ्रेंचाइज़ी फीस Non-Refundable होगी।',
    agreementPeriod: '5 वर्ष',
    deliveryCommissionNote:
      'योग्य (eligible) डिलीवरी चार्ज पर Head Office द्वारा तय प्रतिशत के अनुसार कमीशन। भुगतान हर सप्ताह होगा।',
    workingAreaNote:
      'फ्रेंचाइज़ी को अपने शहर में केवल Head Office द्वारा स्वीकृत PIN Codes में कार्य करने का अधिकार होगा।',
    noSecurityDeposit: true,
    deliveryCommissionPctDefault: cfg.franchiseDeliveryCommissionPct ?? 5,
    headOffice: {
      phone: settings.contactPhone || '',
      email: settings.contactEmail || '',
      address: settings.contactAddress || ''
    }
  };
};

/** GET /api/franchise/public-info */
const getPublicInfo = async (req, res, next) => {
  try {
    res.json({ success: true, data: await mapPublicInfo() });
  } catch (error) {
    next(error);
  }
};

/** POST /api/franchise/apply — public application */
const submitApplication = async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.ownerName || !b.phone || !b.city || !b.email) {
      return res.status(400).json({
        success: false,
        message: 'Name, phone, email and city are required'
      });
    }
    if (!b.password || String(b.password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password is required (min 6 characters) so you can login after approval'
      });
    }
    const phoneDigits = String(b.phone || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(phoneDigits)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid 10-digit mobile number'
      });
    }
    const pincode = String(b.pincode || '').replace(/\D/g, '');
    if (!/^[1-9]\d{5}$/.test(pincode)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid 6-digit PIN code'
      });
    }
    const phone = normalizePhone(phoneDigits);
    const email = String(b.email).trim().toLowerCase();
    const pendingPasswordHash = await bcrypt.hash(String(b.password), 10);
    const existing = await Franchise.findOne({
      phone,
      status: { $in: ['pending', 'approved'] }
    });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An application already exists for this phone',
        data: { applicationId: existing.applicationId }
      });
    }
    // Email unique among franchises only — same email OK for customer / seller / rider
    const emailUsed = await Franchise.findOne({
      email,
      status: { $in: ['pending', 'approved'] }
    });
    if (emailUsed) {
      return res.status(409).json({
        success: false,
        message: 'An application already exists for this email',
        data: { applicationId: emailUsed.applicationId }
      });
    }
    const franchiseUserEmail = await User.findOne({ email, role: 'franchise' });
    if (franchiseUserEmail) {
      return res.status(409).json({
        success: false,
        message: 'This email is already registered as a franchise'
      });
    }

    const address = [b.houseNo, b.streetArea, b.city, b.state, pincode || b.pincode]
      .filter(Boolean)
      .join(', ');

    const applicationId = await nextApplicationId();
    const publicInfo = await mapPublicInfo();
    // Online registration payment disabled for now — form submit + emails only
    const feeAmount = Number(publicInfo.franchiseRegistrationFee || 0);

    const doc = await Franchise.create({
      applicationId,
      name: b.shopName || b.name || `${b.ownerName} Franchise`,
      ownerName: b.ownerName,
      phone,
      email,
      city: b.city,
      state: b.state || '',
      pincode: pincode || b.pincode || '',
      pinCodes: pincode ? [String(pincode)] : [],
      houseNo: b.houseNo || '',
      streetArea: b.streetArea || '',
      address,
      businessExperience: b.businessExperience === 'experienced' ? 'experienced' : 'new',
      message: b.message || '',
      promoters: [
        {
          name: b.promoter1Name || '',
          phone: String(b.promoter1Phone || '').replace(/\D/g, '').slice(-10)
        },
        {
          name: b.promoter2Name || '',
          phone: String(b.promoter2Phone || '').replace(/\D/g, '').slice(-10)
        }
      ].filter((p) => p.name || p.phone),
      status: 'pending',
      isActive: false,
      confirmationEmailQueued: true,
      feeNonRefundable: true,
      agreementYears: 5,
      franchiseFee: feeAmount,
      franchiseFeeMin: publicInfo.franchiseFeeMin,
      franchiseFeeMax: publicInfo.franchiseFeeMax,
      registrationFeePaid: false,
      registrationFeeTxnId: '',
      registrationFeeRazorpayOrderId: '',
      pendingPasswordHash
    });

    const payload = {
      applicationId: doc.applicationId,
      ownerName: doc.ownerName,
      phone: doc.phone,
      email: doc.email,
      city: doc.city,
      pincode: doc.pincode,
      address: doc.address,
      businessExperience: doc.businessExperience,
      message: doc.message,
      promoters: doc.promoters,
      createdAt: doc.createdAt
    };

    const applicantMail = await franchiseApplicationConfirmation(payload);
    const adminMail = await franchiseApplicationAdminAlert(payload);
    const { getOrCreateEmailSettings } = require('../utils/emailSettingsStore');
    const emailCfg = await getOrCreateEmailSettings();
    const adminInbox =
      emailCfg.adminEmail || process.env.ADMIN_EMAIL || 'admin@japto.in';

    const queued = [];
    if (email) {
      queued.push(
        await queueEmail({
          to: email,
          subject: applicantMail.subject,
          html: applicantMail.html,
          text: applicantMail.text,
          template: 'franchise_application_confirmation',
          meta: {
            applicationId: doc.applicationId,
            franchiseId: String(doc._id)
          }
        })
      );
    }
    queued.push(
      await queueEmail({
        to: adminInbox,
        subject: adminMail.subject,
        html: adminMail.html,
        text: adminMail.text,
        template: 'franchise_application_admin_alert',
        meta: {
          applicationId: doc.applicationId,
          franchiseId: String(doc._id)
        }
      })
    );

    // Respond immediately so success + Application ID always show (SMTP must not block UI)
    res.status(201).json({
      success: true,
      message:
        'Application submit हो गई। कृपया अपना ईमेल चेक करें। Admin approval के बाद password से login कर सकते हैं।',
      data: {
        applicationId: doc.applicationId,
        id: doc._id,
        status: doc.status,
        emailsQueued: queued.length,
        emailJobs: queued.map((q) => q._id)
      }
    });

    setImmediate(() => {
      Promise.resolve()
        .then(async () => {
          try {
            const { sendQueuedEmails } = require('../utils/sendQueuedEmails');
            await sendQueuedEmails({ limit: 20 });
          } catch {
            /* queue remains for Admin → Email → Process */
          }
          try {
            const { pushAdminAlert } = require('../utils/adminAlerts');
            await pushAdminAlert({
              type: 'franchise_application',
              title: 'New franchise application',
              body: `${doc.ownerName || doc.name} (${doc.phone}) — ${doc.applicationId}`,
              entityType: 'franchise',
              entityId: doc._id,
              linkTab: 'franchises',
              dedupeKey: `franchise_application:${doc._id}`
            });
          } catch {
            /* non-blocking */
          }
        })
        .catch(() => {});
    });
  } catch (error) {
    next(error);
  }
};

const sendFranchiseOtp = async (req, res, next) => {
  try {
    if (!OTP_AUTH_ENABLED) {
      return res.status(400).json({
        success: false,
        message: 'OTP temporarily disabled — use password login'
      });
    }
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ success: false, message: 'phone required' });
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

const loginFranchise = async (req, res, next) => {
  try {
    const { phone, otp, password } = req.body;
    if (!phone) {
      return res.status(400).json({ success: false, message: 'Phone required' });
    }
    if (!OTP_AUTH_ENABLED && !password) {
      return res.status(400).json({
        success: false,
        message: 'Password required (OTP login temporarily disabled)'
      });
    }
    if (!otp && !password) {
      return res.status(400).json({
        success: false,
        message: 'OTP or password required'
      });
    }

    const user = await User.findOne({ phone: normalizePhone(phone), role: 'franchise' }).select(
      '+password'
    );
    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    if (password) {
      const ok = user.password && (await bcrypt.compare(String(password), user.password));
      if (!ok) {
        return res.status(401).json({ success: false, message: 'Invalid credentials' });
      }
    } else if (!verifyOtp(phone, otp)) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }

    if (user.status === 'suspended' || user.status === 'rejected') {
      return res.status(403).json({ success: false, message: `Account is ${user.status}` });
    }
    if (user.status === 'pending') {
      return res.status(403).json({
        success: false,
        message: 'Franchise account pending Head Office approval'
      });
    }

    const franchise = await getFranchiseForUser(user);
    if (!franchise || franchise.status !== 'approved' || !franchise.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Franchise not approved / inactive'
      });
    }

    res.json({
      success: true,
      data: { token: signToken(user), user: publicUser(user), franchise }
    });
  } catch (error) {
    next(error);
  }
};

const changePasswordOtp = async (req, res, next) => {
  try {
    if (!OTP_AUTH_ENABLED) {
      return res.status(400).json({
        success: false,
        message: 'OTP password reset temporarily disabled'
      });
    }
    const { phone, otp, newPassword } = req.body;
    if (!phone || !otp || !newPassword) {
      return res.status(400).json({ success: false, message: 'phone, otp and newPassword required' });
    }
    if (!verifyOtp(phone, otp)) {
      return res.status(400).json({ success: false, message: 'Invalid OTP' });
    }
    const user = await User.findOne({ phone: normalizePhone(phone), role: 'franchise' });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (String(user._id) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Phone must match logged-in account' });
    }
    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();
    res.json({ success: true, message: 'Password updated' });
  } catch (error) {
    next(error);
  }
};

const getDashboard = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) {
      return res.status(404).json({ success: false, message: 'Franchise not found' });
    }

    const partners = await User.find({
      role: 'driver',
      franchiseId: franchise._id
    }).select('-password');

    const activePartners = partners.filter((p) => p.isActive !== false && p.status === 'approved');
    const partnerIds = partners.map((p) => p._id);

    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);

    const [totalOk, weekOk] = await Promise.all([
      Delivery.countDocuments({
        driverId: { $in: partnerIds },
        status: 'delivered'
      }),
      Delivery.countDocuments({
        driverId: { $in: partnerIds },
        status: 'delivered',
        updatedAt: { $gte: weekStart }
      })
    ]);

    const ledger = franchise.commissionLedger || [];
    const weekCommission = ledger
      .filter((c) => c.at && new Date(c.at) >= weekStart)
      .reduce((s, c) => s + (c.amount || 0), 0);
    const paidCommission = ledger
      .filter((c) => c.status === 'paid')
      .reduce((s, c) => s + (c.amount || 0), 0);
    const pendingCommission = ledger
      .filter((c) => c.status !== 'paid')
      .reduce((s, c) => s + (c.amount || 0), 0);
    const totalCommission = ledger.reduce((s, c) => s + (c.amount || 0), 0);

    res.json({
      success: true,
      data: {
        franchise,
        overview: {
          totalPartners: partners.length,
          activePartners: activePartners.length,
          totalSuccessfulDeliveries: totalOk,
          weekDeliveries: weekOk,
          weekCommission,
          totalPaidCommission: paidCommission,
          pendingCommission,
          totalCommission
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

const getMyProfile = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const info = await mapPublicInfo();
    res.json({
      success: true,
      data: {
        user: publicUser(req.user),
        franchise,
        headOffice: info.headOffice
      }
    });
  } catch (error) {
    next(error);
  }
};

const updateProfile = async (req, res, next) => {
  try {
    return res.status(403).json({
      success: false,
      message:
        'Profile is read-only. Submit a Support request — Admin must approve before changes apply.'
    });
  } catch (error) {
    next(error);
  }
};

const listPartners = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const data = await User.find({ role: 'driver', franchiseId: franchise._id })
      .select('-password')
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      success: true,
      data: data.map((d) => ({
        ...d,
        workPins: franchise.pinCodes || []
      }))
    });
  } catch (error) {
    next(error);
  }
};

/** Franchise can add partner — stays pending until Admin approves */
const addPartner = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise || franchise.status !== 'approved') {
      return res.status(403).json({ success: false, message: 'Franchise not active' });
    }
    const { name, phone, password, city, pincode } = req.body;
    if (!name || !phone) {
      return res.status(400).json({ success: false, message: 'name and phone required' });
    }
    const norm = normalizePhone(phone);
    const exists = await User.findOne({ phone: norm, role: 'driver' });
    if (exists) {
      return res.status(409).json({
        success: false,
        message: 'This mobile is already registered as a rider'
      });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password is required (min 6 characters)'
      });
    }
    const hash = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      phone: norm,
      password: hash,
      role: 'driver',
      status: 'pending',
      isActive: false,
      isOnline: false,
      city: city || franchise.city,
      franchiseId: franchise._id,
      fullAddress: pincode ? `${franchise.city} · PIN ${pincode}` : franchise.city
    });
    await pushFranchiseNotify(franchise._id, {
      type: 'partner',
      title: 'Delivery partner submitted',
      body: `${name} (${norm}) sent for Admin approval`
    });
    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'rider_application',
        title: 'Delivery partner pending approval',
        body: `${name} (${norm}) via franchise ${franchise.name || franchise.ownerName}`,
        entityType: 'user',
        entityId: user._id,
        linkTab: 'delivery',
        dedupeKey: `rider_application:${user._id}`
      });
    } catch {
      /* non-blocking */
    }
    res.status(201).json({
      success: true,
      message: 'Partner added — awaiting Head Office / Admin approval before work can start',
      data: publicUser(user)
    });
  } catch (error) {
    next(error);
  }
};

const listPinCodes = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const areas = await ServiceArea.find({
      $or: [{ franchiseId: franchise._id }, { city: franchise.city }]
    })
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      success: true,
      data: {
        approvedPins: franchise.pinCodes || [],
        requests: areas.filter((a) => String(a.franchiseId || '') === String(franchise._id))
      }
    });
  } catch (error) {
    next(error);
  }
};

const requestPinCode = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const { pincode, area } = req.body;
    if (!pincode) return res.status(400).json({ success: false, message: 'pincode required' });
    const doc = await ServiceArea.create({
      pincode: String(pincode),
      area: area || franchise.city,
      city: franchise.city,
      state: franchise.state || 'UP',
      lat: 26.0,
      lng: 78.0,
      isActive: false,
      pinCodeStatus: 'pending',
      franchiseId: franchise._id
    });
    await pushFranchiseNotify(franchise._id, {
      type: 'pin',
      title: 'PIN request submitted',
      body: `PIN ${pincode} sent for Admin approval`
    });
    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'franchise_pin',
        title: 'Franchise PIN approval pending',
        body: `PIN ${pincode} · ${franchise.city || ''} (${franchise.name || franchise.ownerName})`,
        entityType: 'service_area',
        entityId: doc._id,
        linkTab: 'franchises_pins',
        dedupeKey: `franchise_pin:${doc._id}`
      });
    } catch {
      /* non-blocking */
    }
    res.status(201).json({
      success: true,
      message: 'PIN request submitted — Admin approval required before work in this PIN',
      data: doc
    });
  } catch (error) {
    next(error);
  }
};

const getCommissionLedger = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const ledger = franchise.commissionLedger || [];
    const total = ledger.reduce((s, c) => s + (c.amount || 0), 0);
    const paid = ledger.filter((c) => c.status === 'paid').reduce((s, c) => s + (c.amount || 0), 0);
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    const week = ledger
      .filter((c) => c.at && new Date(c.at) >= weekStart)
      .reduce((s, c) => s + (c.amount || 0), 0);
    res.json({
      success: true,
      data: {
        total,
        week,
        paid,
        pending: total - paid,
        rows: ledger.slice().sort((a, b) => new Date(b.at) - new Date(a.at))
      }
    });
  } catch (error) {
    next(error);
  }
};

const getPaymentHistory = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    res.json({
      success: true,
      data: (franchise.paymentHistory || [])
        .slice()
        .sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt))
    });
  } catch (error) {
    next(error);
  }
};

const getBankDetails = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    res.json({
      success: true,
      data: {
        accountHolder: franchise.bankAccountHolder || '',
        accountNumber: franchise.bankAccountNumber || '',
        ifsc: franchise.bankIfsc || '',
        pendingBankChange: franchise.pendingBankChange || { status: 'none' }
      }
    });
  } catch (error) {
    next(error);
  }
};

const requestBankChange = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const { accountHolder, accountNumber, ifsc } = req.body;
    if (!accountHolder || !accountNumber || !ifsc) {
      return res.status(400).json({
        success: false,
        message: 'accountHolder, accountNumber and ifsc required'
      });
    }
    franchise.pendingBankChange = {
      accountHolder,
      accountNumber,
      ifsc,
      status: 'pending',
      requestedAt: new Date(),
      adminNote: ''
    };
    await franchise.save();
    await pushFranchiseNotify(franchise._id, {
      type: 'bank',
      title: 'Bank change requested',
      body: 'Old bank details remain valid until Admin approves the change'
    });
    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'franchise_bank',
        title: 'Franchise bank change request',
        body: `${franchise.name || franchise.ownerName}: ${accountHolder} · ${accountNumber} · ${ifsc}`,
        entityType: 'franchise',
        entityId: franchise._id,
        linkTab: 'franchises',
        dedupeKey: `franchise_bank:${franchise._id}:${franchise.pendingBankChange.requestedAt}`
      });
    } catch {
      /* non-blocking */
    }
    res.json({
      success: true,
      message: 'Bank change request sent — awaiting Admin approval',
      data: franchise.pendingBankChange
    });
  } catch (error) {
    next(error);
  }
};

const listNotices = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const data = await FranchiseNotification.find({ franchiseId: franchise._id })
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const markNoticeRead = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    const data = await FranchiseNotification.findOneAndUpdate(
      { _id: req.params.id, franchiseId: franchise._id },
      { read: true },
      { new: true }
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const markAllNoticesRead = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    await FranchiseNotification.updateMany(
      { franchiseId: franchise._id, read: false },
      { read: true }
    );
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

const contactHeadOffice = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const { subject, message } = req.body;
    if (!message) return res.status(400).json({ success: false, message: 'message required' });
    await pushFranchiseNotify(franchise._id, {
      type: 'system',
      title: 'Message queued to Head Office',
      body: `${subject || 'Contact'}: ${message}`
    });
    // Also store as admin-visible notice via AdminNotification-like trail on franchise message field is enough for demo
    res.json({
      success: true,
      message: 'Message queued for Head Office (email gateway may be demo)'
    });
  } catch (error) {
    next(error);
  }
};

const FranchiseSupportRequest = require('../models/FranchiseSupportRequest');

const applyFranchiseSupportChanges = async (doc) => {
  if (!doc?.requestedChanges || !doc.franchiseId) return null;
  const franchise = await Franchise.findById(doc.franchiseId);
  if (!franchise) return null;
  const c = doc.requestedChanges || {};
  const type = doc.type;
  const setIf = (key, val) => {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      franchise[key] = typeof val === 'string' ? String(val).trim() : val;
    }
  };

  if (type === 'profile' || type === 'contact') {
    setIf('ownerName', c.ownerName || c.name);
    setIf('email', c.email ? String(c.email).trim().toLowerCase() : undefined);
  }
  if (type === 'address' || type === 'profile') {
    setIf('address', c.address);
    setIf('houseNo', c.houseNo);
    setIf('streetArea', c.streetArea);
    setIf('city', c.city);
    setIf('state', c.state);
    setIf('pincode', c.pincode);
  }
  if (type === 'promoters') {
    const promoters = [
      {
        name: String(c.promoter1Name || c.promoters?.[0]?.name || '').trim(),
        phone: String(c.promoter1Phone || c.promoters?.[0]?.phone || '').trim()
      },
      {
        name: String(c.promoter2Name || c.promoters?.[1]?.name || '').trim(),
        phone: String(c.promoter2Phone || c.promoters?.[1]?.phone || '').trim()
      }
    ]
      .map((p) => ({ name: p.name, phone: p.phone ? normalizePhone(p.phone) : '' }))
      .filter((p) => p.name || p.phone);
    if (promoters.length) franchise.promoters = promoters;
  }
  if (type === 'bank') {
    const holder = String(c.accountHolder || c.bankAccountHolder || '').trim();
    const number = String(c.accountNumber || c.bankAccountNumber || '').trim();
    const ifsc = String(c.ifsc || c.bankIfsc || '')
      .trim()
      .toUpperCase();
    if (holder) franchise.bankAccountHolder = holder;
    if (number) franchise.bankAccountNumber = number;
    if (ifsc) franchise.bankIfsc = ifsc;
    franchise.pendingBankChange = {
      accountHolder: holder,
      accountNumber: number,
      ifsc,
      status: 'approved',
      requestedAt: doc.createdAt || new Date(),
      decidedAt: new Date(),
      adminNote: doc.adminNote || 'Approved via support request'
    };
  }
  if (type === 'document') {
    const allowed = ['agreementUrl', 'bankProofUrl', 'idProofUrl'];
    const field = String(c.documentField || '').trim();
    const url = String(c.documentUrl || c[field] || doc.attachments?.[0] || '').trim();
    if (field && allowed.includes(field) && url) franchise[field] = url;
  }

  await franchise.save();
  return franchise;
};

const listSupportRequests = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const data = await FranchiseSupportRequest.find({ franchiseId: franchise._id }).sort({
      createdAt: -1
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const createSupportRequest = async (req, res, next) => {
  try {
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });

    const { type, message, attachments = [], requestedChanges } = req.body;
    if (!type || !message) {
      return res.status(400).json({ success: false, message: 'type and message are required' });
    }
    const allowed = FranchiseSupportRequest.FRANCHISE_SUPPORT_TYPES;
    if (!allowed.includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid support request type' });
    }

    let changes = null;
    if (type === 'document') {
      const allowedDoc = ['agreementUrl', 'bankProofUrl', 'idProofUrl'];
      const field = String(requestedChanges?.documentField || '').trim();
      const url = String(
        requestedChanges?.documentUrl ||
          requestedChanges?.[field] ||
          (Array.isArray(attachments) ? attachments[0] : '') ||
          ''
      ).trim();
      if (!field || !allowedDoc.includes(field)) {
        return res.status(400).json({
          success: false,
          message: 'Select a valid document type'
        });
      }
      if (!url) {
        return res.status(400).json({ success: false, message: 'Upload the new document file' });
      }
      changes = {
        documentField: field,
        documentLabel: String(requestedChanges?.documentLabel || field).trim(),
        documentUrl: url,
        [field]: url
      };
    } else if (type === 'address') {
      const address = String(requestedChanges?.address || '').trim();
      const city = String(requestedChanges?.city || '').trim();
      const pincode = String(requestedChanges?.pincode || '').trim();
      if (!address || !city || !pincode) {
        return res.status(400).json({
          success: false,
          message: 'Address change requires address, city and pincode'
        });
      }
      changes = {
        address,
        city,
        pincode,
        state: String(requestedChanges?.state || '').trim(),
        houseNo: String(requestedChanges?.houseNo || '').trim(),
        streetArea: String(requestedChanges?.streetArea || '').trim()
      };
    } else if (type === 'promoters') {
      changes = {
        promoter1Name: String(requestedChanges?.promoter1Name || '').trim(),
        promoter1Phone: String(requestedChanges?.promoter1Phone || '').trim(),
        promoter2Name: String(requestedChanges?.promoter2Name || '').trim(),
        promoter2Phone: String(requestedChanges?.promoter2Phone || '').trim()
      };
      if (
        !changes.promoter1Name &&
        !changes.promoter1Phone &&
        !changes.promoter2Name &&
        !changes.promoter2Phone
      ) {
        return res.status(400).json({
          success: false,
          message: 'At least one promoter name or mobile is required'
        });
      }
    } else if (type === 'bank') {
      const accountHolder = String(requestedChanges?.accountHolder || '').trim();
      const accountNumber = String(requestedChanges?.accountNumber || '').trim();
      const ifsc = String(requestedChanges?.ifsc || '')
        .trim()
        .toUpperCase();
      if (!accountHolder || !accountNumber || !ifsc) {
        return res.status(400).json({
          success: false,
          message: 'Bank update requires account holder, account number and IFSC'
        });
      }
      changes = { accountHolder, accountNumber, ifsc };
    } else if (requestedChanges && typeof requestedChanges === 'object') {
      changes = requestedChanges;
    }

    const doc = await FranchiseSupportRequest.create({
      franchiseId: franchise._id,
      userId: req.user._id,
      type,
      message: String(message).trim(),
      attachments: Array.isArray(attachments) ? attachments : [],
      requestedChanges: changes
    });

    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'franchise_support',
        title: `Franchise support: ${type}`,
        body: String(message).trim().slice(0, 160),
        entityType: 'franchise',
        entityId: franchise._id,
        linkTab: 'franchises',
        dedupeKey: `franchise_support:${doc._id}`
      });
    } catch {
      /* non-blocking */
    }

    res.status(201).json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

const adminListFranchiseSupport = async (req, res, next) => {
  try {
    const data = await FranchiseSupportRequest.find()
      .populate('franchiseId', 'name ownerName phone applicationId')
      .populate('userId', 'name phone')
      .sort({ createdAt: -1 })
      .limit(200);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const adminDecideFranchiseSupport = async (req, res, next) => {
  try {
    const { status, adminNote } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'status must be approved|rejected' });
    }
    const doc = await FranchiseSupportRequest.findById(req.params.id);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Support request not found' });
    }
    doc.status = status;
    doc.adminNote = adminNote || '';
    doc.decidedAt = new Date();
    await doc.save();

    if (status === 'approved' && doc.requestedChanges) {
      try {
        await applyFranchiseSupportChanges(doc);
      } catch (err) {
        console.error('[franchise support] apply failed:', err?.message || err);
      }
    }

    await pushFranchiseNotify(doc.franchiseId, {
      type: 'admin_notice',
      title: `Support request ${status}`,
      body: adminNote || `Your ${doc.type} request was ${status}`
    });

    res.json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

const getFranchiseEarnings = async (req, res, next) => {
  try {
    if (!req.user || req.user.role !== 'franchise') {
      return res.status(403).json({ success: false, message: 'Only the franchise can view these earnings' });
    }
    const franchise = await getFranchiseForUser(req.user);
    if (!franchise) return res.status(404).json({ success: false, message: 'Franchise not found' });
    const result = await recipientEarningStatement('franchise', franchise._id);
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getPublicInfo,
  submitApplication,
  sendFranchiseOtp,
  loginFranchise,
  changePasswordOtp,
  getDashboard,
  getMyProfile,
  updateProfile,
  listPartners,
  addPartner,
  listPinCodes,
  requestPinCode,
  getCommissionLedger,
  getPaymentHistory,
  getFranchiseEarnings,
  getBankDetails,
  requestBankChange,
  listNotices,
  markNoticeRead,
  markAllNoticesRead,
  contactHeadOffice,
  listSupportRequests,
  createSupportRequest,
  adminListFranchiseSupport,
  adminDecideFranchiseSupport,
  getFranchiseForUser,
  pushFranchiseNotify
};
