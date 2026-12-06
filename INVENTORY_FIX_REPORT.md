# Inventory Fix Report — Japto.in

**Date:** 2026-12-06  
**Based on:** `INVENTORY_AUDIT_REPORT.md` (approved)  
**Live Razorpay / production DB:** not used  

---

## Phase completion

| Phase | Scope | Outcome |
|-------|--------|---------|
| 1 | Sold hold expiry race | Implemented + IT covered |
| 2 | Shared cancel/restore | Implemented + concurrent cancel IT |
| 3 | Reservation before Razorpay checkout | Implemented (code); live Razorpay **Unverified** |
| 4 | Atomic reservation release | Implemented + duplicate-release IT |
| 5 | Manual stock validation + ledger | Implemented + unit rules |
| 6 | Payment/refund recovery | Durable `RefundJob` + alerts; live refund **Unverified** |
| 7 | Mongo transaction safety | Assessed — compensatory model retained |
| 8 | Real Mongo concurrency | **Pass** on isolated `japto_inventory_test` |

---

## Issue-by-issue status

| Audit issue | Previous | Current | Root cause | Modified files / functions | Implementation | Automated tests | Mongo IT | Remaining risks | Deploy notes |
|-------------|----------|---------|------------|----------------------------|----------------|-----------------|----------|-----------------|--------------|
| Sold hold expire after order | Critical bug | **Fixed** | Confirm after create was non-blocking | `orderController.placeOrder`; `inventory.confirmInventoryHold`; `expireStaleReservations` | Confirm required before 201; fail → cancel order + refund queue; expire skips `orderId` / reconciles orphan held→confirmed | Unit + IT confirm/expire race | Pass | Crash between Order.create and confirm still possible — reconcile job covers | Restart PM2 after deploy |
| Expire releases confirmed stock | Critical | **Fixed** | Expire selected all expired `held` | `inventory.expireStaleReservations` | Only `held` without `orderId`; confirm orphans linked to orders | IT | Pass | Multi-instance OK via atomic claim | None |
| Admin cancel no restore | Critical | **Fixed** | Separate admin path | `adminController.updateOrderAdmin`; `orderCancelService.cancelOrderAndRestore` | Shared service on approve + status cancel | IT concurrent cancel | Pass | — | Compatible fields added on Order |
| Admin direct status cancel | Critical | **Fixed** | `findByIdAndUpdate` only | same | Routes through cancel service | Code path | Pass (shared) | — | — |
| Seller cancel restore | Done | **Fixed** (hardened) | Direct `releaseOrderStock` | `orderController.updateOrderStatus` | Shared service + transition guards | IT | Pass | — | — |
| Duplicate restore | Partial | **Fixed** | No claim state | `Order.inventoryRestoreStatus` pending→restored; ledger idempotency | Atomic claim then restore | IT admin+seller | Pass | Pending restores reconciled every 60s | New Order fields (default `none`) |
| Ship + cancel race | Partial | **Fixed** | Non-atomic status | Cancel uses `status $nin completed/cancelled/rejected`; ship uses same exclusion | Mutual exclusion | IT cancel vs ship | Pass | — | — |
| Shipped cancel restock | Missing policy | **Partial** | N/A | `BLOCK_RESTOCK` → `blocked_pending_return` | No auto restock after `out_for_delivery`; refund still queued | IT | Pass | Full RTO module **Missing** (out of scope) | Ops must restock manually after return |
| Hold release TOCTOU | High | **Fixed** | Read-modify-write | `releaseInventoryHold` / `finishReleaseRestore` | `held→releasing` + worker id + ledger keys | IT 5× duplicate release | Pass | Drop old non-unique ledger index if present | Ensure unique ledger index builds |
| Pay without reservation | High | **Fixed** (API) | No server guard | `paymentController.createRazorpayOrder` | Checkout requires `assertHoldActive` | Unit shape; API path code-reviewed | Unverified live | Seller registration unchanged | — |
| Reservation ownership | Partial | **Partial** | Soft checks | `assertHoldActive` phone/customer/items | Validated on pay create | Code | Unverified live | Guest carts without customerId rely on phone | — |
| Manual negative stock | High | **Fixed** | `$set` any number | `productController.updateStorePricing` | Reject neg/NaN/fraction; CAS via `expectedStock`; `stockDelta` | Unit validation | N/A | Absolute set without `expectedStock` still possible (documented) | Prefer `stockDelta` or `expectedStock` |
| Inventory ledger | Missing | **Fixed** | Absent | `InventoryLedger` + `appendLedger` | Append-only with unique idempotencyKey | Dup release IT | Pass | Historical rows start at deploy | New collection |
| Console-only refund | Critical | **Fixed** (durable queue) | tryAutoRefund logged only | `refundService.enqueueRefund`; `RefundJob` | Persist pending/failed/success; admin alert; retry | Code | Unverified live Razorpay | Needs Razorpay keys in non-prod to E2E | New collection |
| Paid without order | Partial | **Partial** | Best-effort | `reconcilePaidAttemptsWithoutOrders` | Queues refund after 2 min | Code | Unverified live | — | — |
| COD idempotency | Missing | **Fixed** | Absent | `Order.idempotencyKey` unique partial; `placeOrder` | Returns existing order | Code | Unverified E2E | Clients must send key | Partial unique index |
| razorpayPaymentId unique | Missing | **Partial** | No DB unique | Order sparse unique index | Added | Index create on deploy | **Audit existing dups before prod** | Migration may fail if dup payment ids exist | Run dup audit first |
| Transactions on standalone | Partial | **Partial** | No replica set assumed | Compensating actions + reconcile jobs | Documented; no silent unsafe claim of txn | — | N/A | Replica set recommended for prod | **Do not change prod Mongo without approval** |
| Returns/RTO/multi-bucket | Missing | **Not Applicable** (deferred) | Out of scope | — | Blocked restock only | — | — | Still needed for full ops | Separate approval |
| Concurrent 2/10/100/500 | Unverified | **Fixed** (IT pass) | No harness | `tests/inventoryConcurrency.integration.test.js` | Real Mongo | IT pass | **Pass** on local test DB | Not run against Atlas prod | `MONGODB_URI_TEST` |

---

## Mongo concurrency IT results (isolated DB)

**URI:** `mongodb://127.0.0.1:27017/japto_inventory_test`  
**Command:** `npm run test:it`  
**Result:** 9/9 pass (after release-worker fix)

| Test | Result |
|------|--------|
| Stock 1 × 2 reserves | Pass — 1 win, stock 0 |
| Stock 1 × 100 reserves | Pass — 1 win |
| Stock 5 × 500 reserves | Pass — 5 wins, stock 0 |
| Confirm vs expire race | Pass — stock ≤ 1 |
| Duplicate release ×5 | Pass — stock restored once |
| Admin+seller cancel | Pass — restore once |
| Cancel vs ship | Pass — no illegal dual outcome |
| Negative stock rule | Pass |
| Multi-product hold rollback | Pass |

**Unit tests:** `npm test` → 31/31 pass  

---

## Phase 7 — MongoDB transaction assessment

| Item | Finding |
|------|---------|
| Code behaviour | `withOptionalTransaction` still falls back to standalone with compensating `$inc` |
| This fix set | Critical inventory paths use **single-document atomic** updates + ledger idempotency + reconcile jobs — safe on standalone |
| Recommendation | Production ideally replica set for multi-doc Order+Delivery creates; **not modified** without your approval |
| Infra change | None applied |

---

## Schema / migration notes

**Additive (backward compatible defaults):**

- `Order`: `reservationId`, `idempotencyKey`, `inventoryRestoreStatus`, `inventoryRestoredAt`, `inventoryRestoreIdempotencyKey`, `refundJobId`, expanded `refundStatus`
- `InventoryReservation`: `releasing` status, `customerId`, `paymentAttemptId`, `releaseWorkerId`, `stockRestoreComplete`, …
- New collections: `inventoryledgers`, `refundjobs`

**Before enabling unique `Order.razorpayPaymentId` in production:**

```js
db.orders.aggregate([
  { $match: { razorpayPaymentId: { $gt: '' } } },
  { $group: { _id: '$razorpayPaymentId', n: { $sum: 1 } } },
  { $match: { n: { $gt: 1 } } }
])
```

Resolve duplicates before index build.

---

## Deployment prerequisites

1. Deploy code; restart Node/PM2 (loads 60s reconcile loop).  
2. Confirm Mongo connectivity for new collections (auto-create).  
3. Optionally create indexes via app boot / `syncIndexes`.  
4. Audit duplicate `razorpayPaymentId` before relying on unique index in prod.  
5. Do **not** point `MONGODB_URI_TEST` at production.  
6. Sandbox-verify: checkout reserve → pay create rejects without reservation; cancel restore; refund job with test keys.

---

## Remaining out-of-scope / Missing

- Full returns, partial returns, RTO physical verification workflow  
- Multi-bucket on-hand / reserved / damaged  
- Live Razorpay E2E refund proof in this session (**Unverified**)  
- Production Mongo replica-set cutover (needs your approval)

---

## Classification legend used

- **Fixed** — code + automated evidence (unit and/or Mongo IT)  
- **Partial** — improved but incomplete vs ideal / live unverified  
- **Missing / N/A** — deferred by scope  
- **Unverified** — needs sandbox/live proof  

---

*Stop point: approved inventory correctness fixes implemented; awaiting your next direction for returns/RTO or Mongo infra.*
