const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Store = require('../models/Store');
const PlatformConfig = require('../models/PlatformConfig');
const { issueOtp, verifyOtp, OTP_MODE, normalizePhone } = require('../utils/otpStore');
const { OTP_AUTH_ENABLED } = require('../utils/authFlags');

const DEFAULT_REGISTRATION_FEE = 500;

const resolveRegistrationFee = async () => {
  const cfg = await PlatformConfig.findOne({ key: 'default' }).lean();
  const fee = Number(cfg?.sellerRegistrationFee);
  return Number.isFinite(fee) && fee >= 0 ? fee : DEFAULT_REGISTRATION_FEE;
};

// POST /api/auth/seller/send-otp
const sendSellerOtp = async (req, res, next) => {
  try {
    if (!OTP_AUTH_ENABLED) {
      return res.status(400).json({
        success: false,
        message: 'OTP temporarily disabled — continue registration with password only'
      });
    }
    const { phone } = req.body;
    if (!phone) {
      return res.status(400).json({ success: false, message: 'phone is required' });
    }
    const result = await issueOtp(phone);
    res.json({
      success: true,
      mode: result.mode || OTP_MODE,
      ...(result.otp ? { otp: result.otp, demoOtp: result.demoOtp || result.otp } : {}),
      message: result.message || 'OTP sent to your mobile number'
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/auth/seller/register
const registerSeller = async (req, res, next) => {
  try {
    const {
      name,
      phone,
      password,
      email,
      otp,
      storeName,
      photoUrl,
      address,
      pincode,
      city,
      lat,
      lng,
      ownerName,
      panNumber,
      panDocUrl,
      gstNumber,
      gstDocUrl,
      enrollmentNumber,
      enrollmentDocUrl,
      bankAccount,
      ifsc,
      bankProofUrl,
      dealsInFood,
      fssai,
      fssaiDocUrl,
      registrationFeePaid,
      registrationFeeTxnId,
      registrationFeeRazorpayOrderId,
      razorpayPaymentId,
      paymentTxnId,
      baseDeliveryFee,
      freeDeliveryAbove,
      estDeliveryMins,
      openingTime,
      promoter1Name,
      promoter1Phone,
      promoter2Name,
      promoter2Phone
    } = req.body;

    if (!name || !phone || !password) {
      return res.status(400).json({
        success: false,
        message: 'name, phone and password are required'
      });
    }
    if (OTP_AUTH_ENABLED) {
      if (!otp) {
        return res.status(400).json({
          success: false,
          message: 'otp is required'
        });
      }
      if (!verifyOtp(phone, otp)) {
        return res.status(400).json({ success: false, message: 'Invalid OTP' });
      }
    }
    const feeAmount = await resolveRegistrationFee();
    const txnId = String(
      registrationFeeTxnId || razorpayPaymentId || paymentTxnId || ''
    ).trim();
    const paymentMode = String(req.body.paymentMode || '').trim().toUpperCase();
    const feeProofUrl = String(req.body.registrationFeeProofUrl || '').trim();
    const isPhonePeQr = paymentMode === 'PHONEPE_QR';
    if (feeAmount > 0) {
      if (isPhonePeQr) {
        // Manual UPI/PhonePe QR — payment screenshot required (Admin verifies)
        if (!feeProofUrl) {
          return res.status(400).json({
            success: false,
            message: 'Upload PhonePe payment screenshot / proof'
          });
        }
      } else {
        const { requireFeePayment } = require('../utils/verifiedPayments');
        const paid = requireFeePayment(txnId, feeAmount);
        if (!paid.ok) {
          return res.status(400).json({ success: false, message: paid.message });
        }
      }
    } else if (!registrationFeePaid) {
      return res.status(400).json({
        success: false,
        message: 'registrationFeePaid must be true'
      });
    }
    if (!panNumber || !panDocUrl) {
      return res.status(400).json({ success: false, message: 'PAN number and panDocUrl are required' });
    }
    const bankAccountTrim = String(bankAccount || '').trim();
    const ifscTrim = String(ifsc || '').trim();
    const bankProofTrim = String(bankProofUrl || '').trim();
    const hasBank = Boolean(bankAccountTrim || ifscTrim || bankProofTrim);
    if (hasBank && (!bankAccountTrim || !ifscTrim || !bankProofTrim)) {
      return res.status(400).json({
        success: false,
        message: 'Add account number, IFSC and bank proof together, or leave all empty'
      });
    }
    const gstNumberTrim = String(gstNumber || '').trim();
    const gstDocTrim = String(gstDocUrl || '').trim();
    const enrollTrim = String(enrollmentNumber || '').trim();
    const enrollDocTrim = String(enrollmentDocUrl || '').trim();
    if (Boolean(gstNumberTrim) !== Boolean(gstDocTrim)) {
      return res.status(400).json({
        success: false,
        message: 'GST number and gstDocUrl must be provided together, or left empty'
      });
    }
    if (Boolean(enrollTrim) !== Boolean(enrollDocTrim)) {
      return res.status(400).json({
        success: false,
        message: 'Enrollment number and enrollmentDocUrl must be provided together, or left empty'
      });
    }
    const gstOk = Boolean(gstNumberTrim && gstDocTrim);
    const enrollOk = Boolean(enrollTrim && enrollDocTrim);
    if (gstOk && enrollOk) {
      return res.status(400).json({
        success: false,
        message: 'Provide GST or enrollment, not both'
      });
    }
    if (dealsInFood && (!fssai || !fssaiDocUrl)) {
      return res.status(400).json({
        success: false,
        message: 'FSSAI number and fssaiDocUrl required when dealsInFood is true'
      });
    }
    const cityNorm = String(city || '').trim();
    if (!storeName || !photoUrl || !address || !pincode || !cityNorm) {
      return res.status(400).json({
        success: false,
        message: 'storeName, photoUrl, address, pincode, city are required'
      });
    }
    const latNum = lat != null && lat !== '' ? Number(lat) : NaN;
    const lngNum = lng != null && lng !== '' ? Number(lng) : NaN;
    const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum);

    const phoneNorm = normalizePhone(phone);
    const exists = await User.findOne({ phone: phoneNorm, role: 'store_owner' });
    if (exists) {
      return res.status(409).json({
        success: false,
        message: 'This mobile is already registered as a seller'
      });
    }
    const emailNorm = email ? String(email).trim().toLowerCase() : '';
    if (emailNorm) {
      const emailTaken = await User.findOne({ email: emailNorm, role: 'store_owner' });
      if (emailTaken) {
        return res.status(409).json({
          success: false,
          message: 'This email is already registered as a seller'
        });
      }
    }

    const hash = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      phone: phoneNorm,
      email: emailNorm || undefined,
      password: hash,
      role: 'store_owner',
      status: 'pending'
    });

    const store = await Store.create({
      name: storeName,
      ownerId: user._id,
      phone: phoneNorm,
      photoUrl,
      address,
      pincode,
      city: cityNorm,
      location: {
        type: 'Point',
        // No silent city defaults — coords only when seller/admin provides them
        coordinates: hasCoords ? [lngNum, latNum] : [0, 0]
      },
      ownerName: ownerName || name,
      gstin: gstOk ? gstNumber : '',
      gstNumber: gstOk ? gstNumber : '',
      gstDocUrl: gstOk ? gstDocUrl : '',
      enrollmentNumber: enrollOk ? enrollmentNumber : '',
      enrollmentDocUrl: enrollOk ? enrollmentDocUrl : '',
      panNumber,
      panDocUrl,
      bankAccount,
      ifsc,
      bankProofUrl,
      dealsInFood: !!dealsInFood,
      fssai: fssai || '',
      fssaiDocUrl: dealsInFood ? fssaiDocUrl || '' : '',
      phoneVerified: true,
      registrationFeePaid: true,
      registrationFeeAmount: feeAmount,
      registrationFeeTxnId: txnId,
      registrationFeeProofUrl: isPhonePeQr ? feeProofUrl : '',
      registrationFeeRazorpayOrderId: String(registrationFeeRazorpayOrderId || '').trim(),
      registrationFeePaidAt: feeAmount > 0 ? new Date() : undefined,
      baseDeliveryFee: baseDeliveryFee != null ? Number(baseDeliveryFee) : 0,
      freeDeliveryAbove: freeDeliveryAbove != null ? Number(freeDeliveryAbove) : 0,
      estDeliveryMins: estDeliveryMins != null ? Number(estDeliveryMins) : 0,
      openingTime: openingTime || '08:00 AM - 10:30 PM',
      status: 'pending',
      isOnline: false,
      promoters: [
        {
          name: String(promoter1Name || '').trim(),
          phone: promoter1Phone ? normalizePhone(promoter1Phone) : ''
        },
        {
          name: String(promoter2Name || '').trim(),
          phone: promoter2Phone ? normalizePhone(promoter2Phone) : ''
        }
      ].filter((p) => p.name || p.phone)
    });

    if (txnId && !isPhonePeQr) {
      const { consumeVerified } = require('../utils/verifiedPayments');
      consumeVerified(txnId, null);
    }

    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'seller_application',
        title: 'Seller application pending',
        body: `${store.name} (${phoneNorm})`,
        entityType: 'store',
        entityId: store._id,
        linkTab: 'sellers',
        dedupeKey: `seller_application:${store._id}`
      });
    } catch {
      /* non-blocking */
    }

    let emailsQueued = 0;
    try {
      const { queueEmail } = require('../utils/emailQueue');
      const {
        sellerRegistrationConfirmation,
        sellerRegistrationAdminAlert
      } = require('../utils/emailTemplates');
      const { getOrCreateEmailSettings } = require('../utils/emailSettingsStore');
      const emailCfg = await getOrCreateEmailSettings();
      const adminInbox =
        emailCfg.adminEmail || process.env.ADMIN_EMAIL || 'admin@japto.in';

      const { buildPaymentProofMailParts } = require('../utils/paymentProofMail');
      const proofParts = buildPaymentProofMailParts(
        isPhonePeQr ? feeProofUrl : store.registrationFeeProofUrl || ''
      );
      const mailPayload = {
        storeId: String(store._id),
        applicationId: String(store._id),
        storeName: store.name,
        ownerName: store.ownerName || user.name,
        phone: phoneNorm,
        email: emailNorm || '',
        city: store.city,
        pincode: store.pincode,
        address: store.address,
        panNumber: store.panNumber,
        gstNumber: store.gstNumber,
        enrollmentNumber: store.enrollmentNumber,
        bankAccount: store.bankAccount,
        ifsc: store.ifsc,
        promoters: store.promoters,
        registrationFeeAmount: feeAmount,
        paymentMode: isPhonePeQr
          ? 'PHONEPE_QR (manual)'
          : txnId
            ? 'ONLINE (Razorpay)'
            : 'N/A',
        paymentProofHtml: proofParts.paymentProofHtml,
        createdAt: store.createdAt
      };

      const applicantMail = await sellerRegistrationConfirmation(mailPayload);
      const adminMail = await sellerRegistrationAdminAlert(mailPayload);
      const mailAttachments = proofParts.attachments;

      if (emailNorm) {
        await queueEmail({
          to: emailNorm,
          subject: applicantMail.subject,
          html: applicantMail.html,
          text: applicantMail.text,
          template: 'seller_registration_confirmation',
          attachments: mailAttachments,
          meta: {
            storeId: String(store._id),
            formId: String(store._id),
            applicationId: String(store._id),
            registrationFeeAmount: feeAmount,
            paymentMode: mailPayload.paymentMode
          }
        });
        emailsQueued += 1;
      }
      await queueEmail({
        to: adminInbox,
        subject: adminMail.subject,
        html: adminMail.html,
        text: adminMail.text,
        template: 'seller_registration_admin_alert',
        attachments: mailAttachments,
        meta: {
          storeId: String(store._id),
          formId: String(store._id),
          applicationId: String(store._id),
          registrationFeeAmount: feeAmount,
          paymentMode: mailPayload.paymentMode
        }
      });
      emailsQueued += 1;
    } catch {
      /* non-blocking — registration still succeeds */
    }

    // Respond immediately — SMTP must not block seller success / Application ID UI
    res.status(201).json({
      success: true,
      message: 'Registration submit हो गई। कृपया अपना ईमेल चेक करें।',
      formId: String(store._id),
      applicationId: String(store._id),
      data: {
        formId: String(store._id),
        applicationId: String(store._id),
        user: {
          _id: user._id,
          name: user.name,
          phone: user.phone,
          role: user.role,
          status: user.status
        },
        store: {
          _id: store._id,
          name: store.name,
          status: store.status,
          registrationFeeAmount: store.registrationFeeAmount
        },
        emailsQueued
      }
    });

    const { flushEmailQueueInBackground } = require('../utils/sendQueuedEmails');
    flushEmailQueueInBackground({ limit: 20 });
  } catch (error) {
    next(error);
  }
};

module.exports = { sendSellerOtp, registerSeller };