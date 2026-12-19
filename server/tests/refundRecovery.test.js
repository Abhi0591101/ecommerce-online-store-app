/**
 * Refund failure recovery with a fake gateway.
 * Isolated DB: japto_inventory_test. Does not call Razorpay or the ₹250 payment.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  sanitizeGatewayError,
  enqueueRefund,
  processRefundJob,
  recoverExhaustedRefund
} = require('../utils/refundService');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('refund failure recovery', { concurrency: false }, () => {
  let RefundJob;
  let Order;
  let InventoryLedger;
  const created = [];

  before(async () => {
    assert.equal(URI.includes('hyperlocal'), false);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    RefundJob = require('../models/RefundJob');
    Order = require('../models/Order');
    InventoryLedger = require('../models/InventoryLedger');
  });

  after(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await RefundJob.deleteMany({ _id: { $in: created } });
    await Order.deleteMany({ razorpayPaymentId: /^pay_fix24a_/ });
    await mongoose.disconnect();
  });

  async function job(paymentId, extra = {}) {
    const row = await RefundJob.create({
      paymentId,
      amountPaise: 25000,
      reason: 'fixture',
      status: 'pending',
      idempotencyKey: `refund:${paymentId}`,
      nextRetryAt: new Date(),
      ...extra
    });
    created.push(row._id);
    return row;
  }

  function gateway(overrides = {}) {
    const calls = { fetch: 0, list: 0, refund: 0, amounts: [] };
    const api = {
      calls,
      payments: {
        fetch: async () => {
          calls.fetch += 1;
          return overrides.payment || { status: 'captured', amount: 25000, amount_refunded: 0 };
        },
        fetchMultipleRefund: async () => {
          calls.list += 1;
          return { items: overrides.refunds || [] };
        },
        refund: async (_id, body) => {
          calls.refund += 1;
          calls.amounts.push(body.amount);
          if (overrides.refund) return overrides.refund(body);
          return { id: 'rfnd_fix24a', status: 'processed', amount: body.amount };
        }
      }
    };
    return api;
  }

  it('stores the gateway code, description, and HTTP status', () => {
    const parsed = sanitizeGatewayError({
      statusCode: 400,
      error: { code: 'BAD_REQUEST_ERROR', description: 'Refund is not supported for this payment' }
    });
    assert.equal(parsed.statusCode, 400);
    assert.equal(parsed.code, 'BAD_REQUEST_ERROR');
    assert.equal(parsed.description, 'Refund is not supported for this payment');
    assert.equal(parsed.lastError.includes('[object Object]'), false);
    assert.equal(parsed.lastError.includes('rzp_'), false);
  });

  it('lets one concurrent refund win and does not refund a paid order', async () => {
    const paymentId = `pay_fix24a_dup_${Date.now()}`;
    const row = await job(paymentId);
    const api = gateway({
      refund: () => new Promise((resolve) => {
        setTimeout(() => resolve({ id: 'rfnd_fix24a_dup', status: 'processed', amount: 25000 }), 40);
      })
    });
    const [first, second] = await Promise.all([
      processRefundJob(row._id, api),
      processRefundJob(row._id, api)
    ]);
    assert.equal(api.calls.refund, 1);
    assert.equal([first, second].filter(Boolean).length, 1);
    const saved = await RefundJob.findById(row._id);
    assert.equal(saved.status, 'succeeded');
    assert.equal(saved.razorpayRefundId, 'rfnd_fix24a_dup');

    const blockedId = `pay_fix24a_order_${Date.now()}`;
    const blocked = await job(blockedId);
    const order = await Order.create({
      orderNumber: `ORD-FIX24A-${Date.now()}`,
      storeId: new mongoose.Types.ObjectId(),
      customerName: 'Buyer',
      customerPhone: '9000000024',
      deliveryAddress: 'Home',
      items: [{
        productId: new mongoose.Types.ObjectId(),
        productName: 'Rice',
        unitSpec: '1kg',
        quantity: 1,
        unitPrice: 250,
        totalPrice: 250
      }],
      itemsTotal: 250,
      grandTotal: 250,
      otpCode: '4242',
      paymentMode: 'WALLET',
      paymentStatus: 'paid',
      status: 'placed',
      razorpayPaymentId: blockedId,
      sellerEarning: 200,
      platformFee: 10
    });
    const blockedApi = gateway();
    const skipped = await processRefundJob(blocked._id, blockedApi);
    assert.equal(skipped.status, 'skipped');
    assert.equal(skipped.lastError, 'order_exists_for_payment');
    assert.equal(blockedApi.calls.refund, 0);
    const freshOrder = await Order.findById(order._id);
    assert.equal(freshOrder.paymentStatus, 'paid');
    assert.equal(freshOrder.sellerEarning, 200);
  });

  it('logs a permanent gateway error and does not retry it', async () => {
    const paymentId = `pay_fix24a_err_${Date.now()}`;
    const row = await job(paymentId);
    const api = gateway({
      refund: () => {
        throw { statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Refund is not supported for this payment' } };
      }
    });
    const failed = await processRefundJob(row._id, api);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.failureClass, 'permanent');
    assert.equal(failed.gatewayStatusCode, 400);
    assert.equal(failed.gatewayErrorCode, 'BAD_REQUEST_ERROR');
    assert.equal(failed.gatewayErrorDescription, 'Refund is not supported for this payment');
    assert.equal(failed.lastError.includes('[object Object]'), false);
    assert.equal(await processRefundJob(row._id, api), null);
    assert.equal(api.calls.refund, 1);
    assert.equal((await RefundJob.findById(row._id)).attempts, 1);
  });

  it('treats a refund timeout as uncertain and confirms the existing refund without a second charge', async () => {
    const paymentId = `pay_fix24a_timeout_${Date.now()}`;
    const row = await job(paymentId);
    const state = { refunds: [] };
    let calls = 0;
    const api = {
      payments: {
        fetch: async () => ({ status: 'captured', amount: 25000, amount_refunded: 0 }),
        fetchMultipleRefund: async () => ({ items: state.refunds }),
        refund: async () => {
          calls += 1;
          const err = new Error('timeout of 10000ms exceeded');
          err.code = 'ECONNABORTED';
          throw err;
        }
      }
    };
    const uncertain = await processRefundJob(row._id, api);
    assert.equal(uncertain.status, 'uncertain');
    assert.equal(uncertain.failureClass, 'uncertain');
    assert.equal(uncertain.gatewayRefundSucceededAt, null);
    assert.equal(calls, 1);
    state.refunds = [{ id: 'rfnd_fix24a_seen', status: 'processed', amount: 25000 }];
    await RefundJob.updateOne({ _id: row._id }, { $set: { nextRetryAt: new Date(Date.now() - 1000) } });
    api.payments.refund = async () => {
      calls += 1;
      throw new Error('must not refund again');
    };
    const confirmed = await processRefundJob(row._id, api);
    assert.equal(confirmed.status, 'succeeded');
    assert.equal(confirmed.razorpayRefundId, 'rfnd_fix24a_seen');
    assert.equal(calls, 1);
  });

  it('caps the refund at the unpaid remainder and recovers an exhausted job without charging first', async () => {
    const paymentId = `pay_fix24a_part_${Date.now()}`;
    const row = await job(paymentId);
    const api = gateway({
      payment: { status: 'captured', amount: 25000, amount_refunded: 20000 },
      refunds: [{ id: 'rfnd_old', status: 'processed', amount: 20000 }]
    });
    const ledgerBefore = await InventoryLedger.countDocuments({ referenceId: paymentId });
    const partial = await processRefundJob(row._id, api);
    assert.equal(partial.status, 'succeeded');
    assert.deepEqual(api.calls.amounts, [5000]);
    assert.equal(partial.razorpayRefundId, 'rfnd_fix24a');
    assert.equal(await InventoryLedger.countDocuments({ referenceId: paymentId }), ledgerBefore);

    const exhaustedId = `pay_fix24a_recover_${Date.now()}`;
    const exhausted = await job(exhaustedId, {
      status: 'failed',
      attempts: 12,
      lastError: '[object Object]',
      failureClass: 'retryable'
    });
    const recoverApi = gateway({
      refund: () => {
        throw new Error('recover must not refund');
      }
    });
    const denied = await recoverExhaustedRefund({
      admin: { role: 'store_owner' },
      jobId: exhausted._id,
      gateway: recoverApi
    });
    assert.equal(denied.status, 403);
    const reopened = await recoverExhaustedRefund({
      admin: { role: 'superadmin' },
      jobId: exhausted._id,
      gateway: recoverApi
    });
    assert.equal(reopened.ok, true);
    assert.equal(reopened.data.recovered, 'reopened');
    assert.equal(reopened.data.job.attempts, 0);
    assert.equal(recoverApi.calls.refund, 0);
    const finished = await processRefundJob(exhausted._id, gateway());
    assert.equal(finished.status, 'succeeded');
    assert.equal(finished.razorpayRefundId, 'rfnd_fix24a');

    const seenId = `pay_fix24a_seen_${Date.now()}`;
    const seen = await job(seenId, { status: 'failed', attempts: 12, failureClass: 'permanent' });
    const seenApi = gateway({
      refunds: [{ id: 'rfnd_already', status: 'processed', amount: 25000 }],
      refund: () => {
        throw new Error('already refunded');
      }
    });
    const confirmed = await recoverExhaustedRefund({
      admin: { role: 'superadmin' },
      jobId: seen._id,
      gateway: seenApi
    });
    assert.equal(confirmed.data.recovered, 'confirmed');
    assert.equal(confirmed.data.job.status, 'succeeded');
    assert.equal(confirmed.data.job.razorpayRefundId, 'rfnd_already');
    assert.equal(seenApi.calls.refund, 0);

    const duplicate = await enqueueRefund({ paymentId: seenId, amountPaise: 25000, reason: 'again' }, { schedule: false });
    assert.equal(duplicate.duplicate, true);
  });
});
