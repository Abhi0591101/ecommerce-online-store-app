# Japto.in — Inventory, Stock Reservation & Concurrent Checkout Audit

**Date:** 2026-12-06  
**Scope:** Frontend cart/checkout, Express controllers, MongoDB schemas, Razorpay payment flow, cancellation, returns/RTO, background jobs  
**Method:** Source-code inspection only — **no production DB**, **no live Razorpay**, **no code changes**  
**Architecture note:** Single-store cart preserved; multi-seller / variants out of scope unless approved  

---

## Executive summary

| Area | Verdict |
|------|---------|
| Atomic checkout decrement (`$gte` + `$inc`) | **Strong** |
| 10-minute payment hold (Mongo-backed) | **Present** |
| Cart does not reserve | **Correct** |
| Server-authoritative pricing / quote | **Present** |
| Returns / RTO / damaged / inspection | **Missing** |
| Reserved vs available vs allocated inventory buckets | **Missing** |
| Inventory ledger / adjustment history | **Missing** |
| Admin/customer cancel → stock restore | **Broken / incomplete** |
| Confirm-hold after order create (expire race) | **Critical gap** |
| Payment API without reservation | **Enforceable gap** |
| Real 2/10/100/500 concurrency load tests | **Unverified** |

**Do not implement fixes until this report is approved.**

---

## Evidence map (primary files)

| File | Role |
|------|------|
| `server/utils/inventory.js` | Atomic reserve/release, holds, expire |
| `server/models/StoreProductPricing.js` | Single `stockQuantity` per store×product |
| `server/models/InventoryReservation.js` | Hold document (`held`/`confirmed`/`released`/`expired`) |
| `server/models/PaymentAttempt.js` | Checkout payment recovery |
| `server/controllers/orderController.js` | quote, reserve, place, cancel status restore |
| `server/controllers/paymentController.js` | Razorpay create/verify/webhook |
| `server/controllers/adminController.js` | Admin cancel decision (**no stock restore**) |
| `server/controllers/customerController.js` | Customer cancel **request** only |
| `server/controllers/productController.js` | Manual stock `$set` |
| `client/src/components/CheckoutModal.jsx` | Reserve before pay |
| `client/src/context/CartContext.jsx` | Local cart only |
| `server/server.js` L71–79 | 60s expire job |
| `server/config/db.js` L39–45 | Expire on connect |
| `server/tests/abuseScenarios.test.js` | Simulated concurrency invariants only |

---

## Audit table

| # | Situation | Expected behaviour | Current behaviour | Status | Severity | Affected files | Root cause | Recommended solution | Test results |
|---|-----------|--------------------|-------------------|--------|----------|----------------|------------|----------------------|--------------|
| 1 | Negative stock via checkout | Stock never &lt; 0 | `reserveStockLine` uses `stockQuantity: { $gte: quantity }` then `$inc: -qty` | **Done** | — | `server/utils/inventory.js` L81–92 | Conditional atomic update | Keep; add DB check constraint / periodic integrity job | Unit: abuse scenario #3 simulates one win on stock=1 |
| 2 | Negative stock via seller/admin manual edit | Reject `stockQuantity &lt; 0` | `updateStorePricing` `$set`s any `Number(stockQuantity)` with no min check | **Missing** | **High** | `server/controllers/productController.js` L632–657 | Absolute `$set` without validation | Clamp `Math.max(0, n)`; reject NaN; prefer `$inc` adjustments with ledger | **Unverified** in live env; code inspection only |
| 3 | Oversell under concurrent checkout | At most N sales for stock N | Atomic `$gte`+$inc on purchase/hold path | **Done** (checkout path) | — | `inventory.js` L81–92; `orderController.js` L460–466 | Mongo conditional update | Keep | Simulated 100 parallel in `abuseScenarios.test.js`; **not** load-tested at 500 against Mongo |
| 4 | Concurrent seller stock edit + customer buy | Deterministic; no phantom stock | Seller `$set` absolute qty while holds already decremented available pool — no reserved/available split | **Partial** | **High** | `productController.js` L645–656; `StoreProductPricing.js` L7 | Single counter conflates on-hand vs reserved | Introduce `onHand` / `reserved` / `sellable=onHand-reserved` or keep decrement model but forbid absolute set below reserved | Unverified under race |
| 5 | Seller-wise inventory isolation | Store A stock ≠ Store B | Unique `(storeId, productId)` | **Done** | — | `StoreProductPricing.js` L11 | Compound unique index | Keep | Schema inspection |
| 6 | Reserved / available / allocated / damaged / returned buckets | Explicit inventory states | Only `stockQuantity` + `isAvailable` | **Missing** | **Medium** (feature) | `StoreProductPricing.js` | Schema never modeled multi-bucket inventory | Optional product feature — design buckets + transitions | N/A |
| 7 | Inventory adjustment history / ledger | Append-only ledger per change | No `InventoryLedger` model; WalletLedger exists only for wallet | **Missing** | **Medium** | — | Never implemented | Add ledger rows on reserve/release/sale/cancel/manual adjust | N/A |
| 8 | Manual stock update validation | Non-negative, authz, reason | Number cast only; no reason; no audit | **Missing** | **High** | `productController.js` L632–657 | Incomplete API | Validate ≥0; require reason; write ledger; authorize store ownership | Code inspection |
| 9 | Reserve before payment initiation | Atomic hold before Razorpay open | UI: `holdStock()` then PaymentModal (`CheckoutModal.jsx` ~L447–464). API: `createRazorpayOrder` does **not** require `reservationId` | **Partial** | **High** | `CheckoutModal.jsx`; `paymentController.js` `resolvePayableAmount` / create-order | UI enforced; API not | Require active `reservationId` for checkout purpose; reject pay create without hold | UI path verified by code; API bypass unverified exploit in sandbox |
| 10 | Add to Cart must not reserve | No stock mutation on add | `CartContext.addToCart` local state only | **Done** | — | `client/src/context/CartContext.jsx` L61+ | By design | Keep | Code inspection |
| 11 | Reservation expiry + safe stock release | Expire job restores stock; **no TTL delete without release** | `expireStaleReservations` + 60s interval + on DB connect; **no** TTL index on `InventoryReservation` | **Done** | — | `inventory.js` L246–259; `server.js` L71–79; `db.js` L39–45; `InventoryReservation.js` | Application-level expire | Keep; make release atomic (`findOneAndUpdate` status) | Job present; durability of interval under PM2 crash = process-dependent |
| 12 | Abandoned checkout | Release hold | Client `releaseHold` on close; else expire job | **Partial** | **Medium** | `CheckoutModal.jsx`; `inventory.js` | Best-effort client + TTL window | Server-side abandon on attempt expire; link reservation↔attempt | Code inspection |
| 13 | Payment success / fail / pending / delayed | Reconcile without double deduct | `PaymentAttempt`, verify, webhook claim-once, auto-refund on 409 / expired hold | **Partial** | **High** | `paymentController.js`; `orderController.js` tryAutoRefund; `PaymentAttempt.js` | Several paths exist; confirm-hold race remains (row 16) | Harden confirm-before-ack; reconcile job | Unit webhook idempotency simulated; live Razorpay **not** run |
| 14 | Payment success after reservation expiry | Auto-refund; no sale without stock | Webhook/placeOrder refund paths when hold expired / stock gone | **Done** (intended) | — | `paymentController.js` webhook late path; `orderController.js` 409+refund | Explicit refund helpers | Keep; log refund failures to admin alert | Code inspection; sandbox E2E **Unverified** |
| 15 | Duplicate reservations | One active hold per checkout | `previousReservationId` released; **no** uniqueness on phone/cart | **Partial** | **Medium** | `orderController.js` L234–248 | Soft replace only | Dedupe by attempt/idempotency key; cap concurrent holds per phone | Unverified |
| 16 | Duplicate stock deduction | Confirm hold → no second `$inc` | `stockMode === 'confirm_hold'` skips decrement (`orderController.js` L460). **Bug:** confirm runs **after** `Order.create` and is non-blocking (L688–693). If confirm never persists, expire job **releases** sold stock → phantom inventory | **Partial / Bug** | **Critical** | `orderController.js` L688–693; `inventory.js` L246–259, L187–203 | Order committed before confirm; expire treats still-`held` as releasable | Confirm hold **inside** same success path before 201; or expire skips holds with linked placed `PaymentAttempt`/`orderId`; use `findOneAndUpdate({status:'held'},{status:'confirmed'})` | Confirmed by code path analysis |
| 17 | Duplicate reservation release | Release once | `releaseInventoryHold` checks `status !== 'held'` then loops release — **TOCTOU** under concurrency | **Partial** | **High** | `inventory.js` L187–203 | Non-atomic read-modify-write | `findOneAndUpdate({_id, status:'held'}, {$set:{status:'released'}})` then restore only if modifiedCount=1 | Unverified race |
| 18 | Reservations survive server restart | Mongo persistence | `InventoryReservation` + `PaymentAttempt` + `VerifiedPayment` in Mongo | **Done** | — | models + `verifiedPayments.js` | Durable docs | Keep | Code inspection |
| 19 | Customer cancellation | Request → approve → restore eligible qty | Customer only sets `cancellationRequest` pending (`customerController.js` L385–429). Admin approve sets `cancelled` **without** `releaseOrderStock` (`adminController.js` L842–874) | **Missing** (restore) | **Critical** | `customerController.js` L385–429; `adminController.js` L842–874 | Cancel decision path omits inventory restore | On approve: call `releaseOrderStock` once with `stockRestored` flag; trigger refund workflow | Confirmed bug via code |
| 20 | Seller cancellation | Cancel + restore once | `PATCH /orders/:id/status` → `cancelled`/`rejected` calls `releaseOrderStock` (`orderController.js` L847–856) | **Done** (this path) | — | `orderController.js` L847–856 | Status handler restores | Align admin paths to same helper | Code inspection |
| 21 | Admin cancellation (direct status) | Restore stock | `updateOrderAdmin` `findByIdAndUpdate` for `status` **does not** restore stock (L877–889) | **Missing** | **Critical** | `adminController.js` L833–889 | Separate code path from `updateOrderStatus` | Route all cancels through shared `cancelOrderAndRestoreStock` | Confirmed bug |
| 22 | Full vs partial cancellation | Partial line restore | Only full-order status cancel; no line-level cancel | **Missing** | **Medium** (feature) | `Order.js` | Not modeled | Optional: partial cancel schema + restore per line | N/A |
| 23 | Simultaneous cancel requests | Idempotent single restore | No `stockRestored` / distributed lock; seller path guards `prevStatus` | **Partial** | **High** | `orderController.js` L847–856; Order schema | Missing idempotency flag | Add `inventoryRestoredAt`; restore only if unset via atomic update | Unverified |
| 24 | Cancel during payment processing | Release hold or complete order consistently | Hold release on pay dismiss; cancel of unpaid order not tied to `PaymentAttempt` | **Partial** | **Medium** | Checkout/Payment modals; PaymentAttempt | Incomplete state machine | Cancel attempt → release reservation; block cancel after `paid` until order exists | Code inspection |
| 25 | Cancel during shipment | Policy: block or restock rules | Customer blocked at `out_for_delivery` (`customerController.js` L394). Seller/admin can still cancel + full restore even after ship | **Partial** | **High** | `customerController.js` L394; `orderController.js` L847–856 | No shipment-aware restore policy | Block stock restore after `out_for_delivery` unless RTO received | Code inspection |
| 26 | Restore only eligible quantities | Don’t restore damaged / unreceived | Always restores full `order.items` qty | **Missing** | **High** | `inventory.js` `releaseOrderStock` L105–116 | No eligibility | Eligibility flags per line; RTO workflow | N/A |
| 27 | Prevent duplicate stock restoration | Restore exactly once | No `stockRestored` on Order; admin paths may never restore; seller path can restore once per status transition | **Partial** | **Critical** | Order model; cancel handlers | Incomplete idempotency | Atomic `findOneAndUpdate({stockRestored:{$ne:true}}, …)` | Code inspection |
| 28 | Return requested / approved / received | Full returns state machine | **No** return models, routes, or UI found | **Missing** | **High** (ops) | — | Feature absent | Design ReturnRequest + stock rules | N/A |
| 29 | Quality inspection / damaged / non-sellable | Damaged not returned to sellable | Not implemented | **Missing** | **High** (ops) | — | Feature absent | Damaged bucket; don’t `$inc` sellable | N/A |
| 30 | Partial returns | Line-level return | Not implemented | **Missing** | **Medium** | — | Feature absent | Per-line return qty | N/A |
| 31 | Failed delivery / RTO | Restock after physical receipt | Delivery model tracks delivery; **no** RTO→inventory bridge | **Missing** | **High** | `models/Delivery.js`; delivery controllers | Ops gap | RTO status → inspect → restore | N/A |
| 32 | Mongo atomic conditional updates | `$gte` before decrement | Implemented for reserve | **Done** | — | `inventory.js` L83–91 | Correct pattern | Extend to hold release claim | Unit + inspection |
| 33 | Transactions + deployment compatibility | Replica-set transactions or safe fallback | `withOptionalTransaction` falls back on standalone (`orderController.js` L38–74) | **Partial** | **Medium** | `orderController.js` L38–74 | Standalone Mongo common on small VPS | Document prod must use replica set **or** accept compensatory rollback loops | Fallback path exists |
| 34 | Transaction rollback | Multi-doc atomicity | On txn: abort. On standalone: best-effort `releaseStockLine` for lines reserved in request | **Partial** | **High** | `orderController.js` L487–495; `inventory.js` createHold catch L170–183 | Compensating actions can fail mid-way | Replica set in prod; outbox/ledger for reconciliation | Unverified failure injection |
| 35 | Unique indexes | Prevent dup keys | `(storeId,productId)` unique; `orderNumber` unique; **no** unique sparse index on `razorpayPaymentId` | **Partial** | **Medium** | `Order.js` L13, L34; `StoreProductPricing.js` L11 | Payment id uniqueness only app-level idempotent find | Add sparse unique on `razorpayPaymentId` | Schema inspection |
| 36 | Idempotency keys | Dup pay → one order | placeOrder returns existing order by payment id; webhook `webhookProcessedAt` claim | **Partial** | **Medium** | `orderController.js` ~L320–370; `paymentController.js` webhook | Good for payment id; COD lacks idempotency key | Client idempotency-key header for COD | Code inspection |
| 37 | Inventory ledger | Auditable stock truth | Missing | **Missing** | **Medium** | — | Not built | Implement | N/A |
| 38 | Reservation expiry processing | Reliable release | Interval 60s + connect + opportunistic on APIs | **Done** | — | `server.js` L71–79 | In-process timer (not separate worker) | Optional: dedicated worker / agenda for multi-instance | Multi-instance: duplicate expire jobs OK if release atomic |
| 39 | TTL deletion must not replace safe release | Don’t TTL-delete holds with stock still reserved | `InventoryReservation` has **no** TTL delete index (good). `VerifiedPayment` TTL 30d is unrelated to stock | **Done** | — | `InventoryReservation.js`; `VerifiedPayment.js` L17–18 | Correct choice for holds | Keep | Schema inspection |
| 40 | Recovery after DB/server failure | Durable verification + holds | Holds/attempts/verified payments in Mongo; in-memory cache is secondary | **Partial** | **Medium** | `verifiedPayments.js`; PaymentAttempt | Restart-safe for verify if Mongo up; mid-write crash windows remain | Reconciliation cron: paid attempts without orders | Code inspection |
| 41 | Concurrent load 2 / 10 / 100 / 500 | Never negative; sales+holds ≤ stock | Only **simulated** loop for 100 in unit tests | **Unverified** | **High** | `server/tests/abuseScenarios.test.js` | No isolated Mongo stress harness in repo | Add testcontainer/local Mongo stress job; never prod | Unit pass ≠ production proof |
| 42 | Confirmed sales + active holds ≤ allocatable | Invariant monitoring | No metric/job enforcing sum(held)+sold ≤ onHand | **Missing** | **Medium** | — | No invariant checker | Nightly reconciliation report | N/A |
| 43 | Pay without valid reservation blocked | Server rejects | UI reserves first; API create-order allows checkout without reservation | **Missing** | **High** | `paymentController.js` | Missing guard | Require `assertHoldActive(reservationId)` before Razorpay order create | Code inspection |
| 44 | Late/duplicate successful payments reconciled | One order or refund | Idempotent place + webhook claim + refund on fail | **Partial** | **High** | payment + order controllers | Confirm-hold expire race (row 16) can desync stock | Fix row 16 + refund monitoring | Sandbox **Unverified** |
| 45 | Paid customer always gets order or tracked refund | No silent money loss | Auto-refund best-effort; failures only `console.error` | **Partial** | **Critical** | `orderController.js` `tryAutoRefund` | Refund failure not surfaced to admin alerts / PaymentAttempt reliably in all paths | Admin alert + manual queue on refund fail | Code inspection |

---

## Confirmed bugs (must-fix) vs missing optional features

### Confirmed bugs / correctness gaps

1. **Critical — Sold hold can be released after order**  
   `placeOrder` confirms hold only after order create, and swallows confirm errors (`orderController.js` L688–693). `expireStaleReservations` will later restore that stock (`inventory.js` L246–259).

2. **Critical — Admin cancel approve does not restore stock**  
   `adminController.updateOrderAdmin` cancellationDecision `approved` (`L850–854`) sets `cancelled` without `releaseOrderStock`.

3. **Critical — Admin direct status→cancelled does not restore stock**  
   Same controller `findByIdAndUpdate` path (`L877–889`).

4. **High — Manual stock can be set negative**  
   `productController.updateStorePricing` (`L645`).

5. **High — Checkout payment API can start without reservation**  
   `paymentController.createRazorpayOrder` for `purpose=checkout` does not require active hold.

6. **High — Hold release not atomic**  
   `releaseInventoryHold` TOCTOU (`inventory.js` L187–203) can double-restore under concurrency.

7. **High — No `stockRestored` idempotency on Order**  
   Duplicate restore risk across mixed admin/seller cancel paths.

### Missing optional / ops features (not bugs in “never built” sense)

- Multi-bucket inventory (allocated/damaged/returned)  
- Inventory ledger / adjustment history  
- Returns, inspection, RTO restock workflows  
- Partial cancel / partial return  
- Production Mongo concurrency harness (2–500)

---

## Concurrent testing statement

| Scale | Result |
|------|--------|
| 2 / 10 | **Unverified** against Mongo |
| 100 | **Simulated** in `server/tests/abuseScenarios.test.js` (in-process counter), **pass** |
| 500 | **Unverified** |

Repository `npm test` covers pricing/fee/coupon/idempotency **invariants**, not isolated multi-connection Mongo stress. **Do not treat unit pass as production concurrency proof.**

---

## What is working well (keep)

- Atomic conditional decrement for checkout/hold lines.  
- Cart add does not reserve.  
- Mongo-backed 10-minute holds + expire job (not TTL-delete).  
- Single-store cart isolation.  
- Server quote / DB prices for place + Razorpay amount.  
- PaymentAttempt + accessToken + VerifiedPayment durability direction.  
- Webhook claim-once pattern for duplicate events.

---

## Recommended fix order (after your approval only)

1. Atomic confirm-hold **before** order ack; expire must never release `confirmed` or holds tied to placed orders.  
2. Shared `cancelOrderAndRestoreStock` used by seller status, admin decision, admin status — with `stockRestored` flag.  
3. Require active reservation for Razorpay checkout create-order.  
4. Atomic hold release (`findOneAndUpdate` status transition).  
5. Manual stock validation (≥0) + ledger.  
6. Isolated Mongo concurrency suite (2/10/100/500).  
7. Returns/RTO design (separate product approval).

---

## Sign-off

| Item | Value |
|------|-------|
| Code modified in this audit? | **No** |
| UI/CSS changed? | **No** |
| Production DB touched? | **No** |
| Live Razorpay used? | **No** |
| Awaiting | **Your approval before implementing fixes** |

---

*Report generated from repository source inspection of Japto.in / ecommerce-online-store-app.*

---

## Post-approval implementation (2026-12-06)

Approved correctness fixes were implemented. See **`INVENTORY_FIX_REPORT.md`** for per-issue Fixed/Partial/Unverified status, Mongo IT results (9/9 on isolated test DB), and deployment prerequisites.

**Not implemented (still deferred):** full returns/RTO/multi-bucket inventory modules.
