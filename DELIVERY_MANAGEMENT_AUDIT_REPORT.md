# Japto.in — Delivery Management, Fulfillment Safety & Confirmation Popup Audit

**Date:** 2026-12-07  
**Scope:** Audit-only (no application source fixes applied)  
**Environment:** Local codebase inspection + static probes + existing unit tests  
**Production DB / live Razorpay / VPS:** Not touched  
**Mode:** Read-only code audit. No source code was modified.

---

## Executive summary

The Seller Panel exposes **Japto Delivery Rider**, **Seller Manual Delivery (Own delivery)**, and **Customer Pickup (Customer picked up)** actions with:

- **No Yes/No confirmation popup** on any of the three delivery method actions.
- **No fulfillment exclusivity lock** — a seller can flip delivery method while a `Delivery` job is `offered`, `accepted`, or in transit.
- **No backend gate** that blocks method switching after a rider is assigned.
- **Non-atomic rider accept** (last-write-wins) — two riders can believe they own the same job.
- **Order cancellation never revokes** pending/assigned `Delivery` jobs.
- **Unauthenticated, unowned** `PATCH /api/orders/:id/status` endpoint (no `protect`, no seller ownership).
- **Public delivery APIs** leak OTP, complete orders without auth, and create `Delivery` records unauthenticated.

The primary concern raised by the user is **confirmed**: a seller can select Japto Delivery Rider, then later select Seller Manual Delivery / Customer Pickup while the previous rider request or assignment is still active. Nothing cancels the `Delivery`, notifies riders, or blocks the switch.

**Production-readiness verdict: NOT PRODUCTION-READY** for delivery-method exclusivity, rider assignment safety, OTP security, or confirmation UX. Critical and High issues remain unresolved.

---

### Issue counts by severity (confirmed)

| Severity | Count |
|---|---|
| Critical | 8 |
| High | 14 |
| Medium | 9 |
| Low | 4 |
| **Total confirmed issues** | **35** |

### Test tally (§15)

| Result | Count |
|---|---|
| Passed | 1 (existing inventory/quote/abuse regression subset — 36 pass / 0 fail) |
| Failed (static / code-proven) | 28 |
| Unverified (needs runtime harness / dual-tab / DB race) | 33 |
| Skipped / Not Applicable | 1 |
| **Total listed cases** | **63** |

---

## 1. Existing delivery architecture

### 1.1 Conceptual model (today)

Two orthogonal fields on `Order`:

| Field | Values | Who sets it |
|---|---|---|
| `orderType` | `delivery` \| `pickup` | Customer at checkout (`fulfillmentMode`) |
| `deliveryMethod` | `japto` \| `seller_own` (default `japto`) | Seller via status PATCH (or default) |

**There is no `deliveryMethod: 'customer_pickup'`.** “Customer pickup” in the Seller UI is a **completion** action (`status → completed`) when `orderType === 'pickup'` (and on the Orders tab also when `deliveryMethod === 'japto'` — conflation bug).

Rider work is modeled as a single `Delivery` document per order (`orderId` unique). `RiderRequest` is **KYC/profile admin tickets**, not dispatch tickets.

### 1.2 Key files

| Area | Path |
|---|---|
| Seller UI | `client/src/pages/SellerPanel.jsx` |
| Rider UI | `client/src/pages/RiderHub.jsx` |
| Order API | `server/controllers/orderController.js`, `server/routes/orderRoutes.js` |
| Rider API | `server/controllers/deliveryBoyController.js`, `server/routes/deliveryBoyRoutes.js` |
| Public delivery API | `server/controllers/deliveryController.js`, `server/routes/deliveryRoutes.js` |
| Cancel / transitions | `server/utils/orderCancelService.js` |
| Sockets | `server/sockets/trackingSocket.js`, `server/server.js` |
| Schemas | `server/models/Order.js`, `Delivery.js`, `RiderNotification.js`, `RiderRequest.js` |
| Fees | `server/utils/deliveryFee.js`, `checkoutQuote.js`, `franchiseCommission.js` |
| Confirm modal (Admin only) | `client/src/pages/AdminPanel.jsx` (`ConfirmModal` local, not shared) |
| Platform context | `client/src/context/PlatformContext.jsx` |

### 1.3 Intended happy path vs actual

```
Customer checkout
  ├─ orderType=delivery → Order status=placed → seller Accept(Japto|Own)
  │     ├─ japto → Delivery offered → rider accept → … → OTP complete
  │     └─ seller_own → seller Out for delivery → Mark delivered
  └─ orderType=pickup → Order status=accepted immediately
        → seller Mark ready → Customer picked up → completed
```

**Actual gaps:**

- `placeOrder` **always** creates `Delivery` with `status: 'offered'` — including pickup orders (`orderController.js` 792–810).
- Pickup defaults `deliveryMethod: 'japto'`, so pickup orders can appear on rider radar (`listAvailableOrders` filters `seller_own` only, not `orderType=pickup`).
- Seller can flip `deliveryMethod` on active statuses without cancelling `Delivery`.
- Seller can complete Japto orders at `ready_for_pickup` without rider OTP (“Handed to rider / Done”).

---

## 2. Current fulfillment workflow

### 2.1 Order status transitions (`orderCancelService.js` 10–19)

| From | Allowed to |
|---|---|
| placed | accepted, packing, ready_for_pickup, cancelled, rejected |
| accepted | packing, ready_for_pickup, out_for_delivery, cancelled, rejected |
| packing | ready_for_pickup, out_for_delivery, cancelled, rejected |
| ready_for_pickup | completed, cancelled, rejected, out_for_delivery |
| out_for_delivery | completed, cancelled |
| completed / cancelled / rejected | ∅ |

`canTransition(from, to)` returns **true when `from === to`** (line 22) — enables same-status `deliveryMethod` patches.

### 2.2 Delivery status (`deliveryBoyController.js`)

Enum includes `offered → accepted → reached_pickup → picked_up → on_the_way → reached_customer → delivered` (+ legacy aliases, `cancelled` unused in writers).

`updateDeliveryStatus` only checks membership in `STATUS_FLOW` — **no sequential enforcement**.

### 2.3 Rider dispatch (“radar”)

- Poll: `GET /api/delivery-boy/orders/available` every ~20s (`RiderHub.jsx`).
- Socket: `order:radar` only on seller `ready_for_pickup` (`orderController.js` 1045–1049).
- No geo / city / franchise matching; any approved rider can see offered jobs.
- No offer TTL / timeout worker.

---

## 3. Existing confirmation popup implementation

| Requirement | Status |
|---|---|
| Yes/No before Japto Delivery Rider | **Missing** |
| Yes/No before Seller Manual Delivery | **Missing** |
| Yes/No before Customer Pickup | **Missing** |
| Reusable ConfirmModal for Seller | **Missing** (Admin has local `ConfirmModal` at `AdminPanel.jsx` 222–254; defaults OK/Cancel; not exported) |
| Avoid `window.confirm` | Seller already avoids it — but also has **no** custom modal |
| Disable Yes while processing | N/A (no modal) |
| No API before Yes | **Failed** — `patchOrder` fires immediately |

**Static probe:** `SellerPanel_no_ConfirmModal`, `SellerPanel_no_window_confirm` = CONFIRMED.

`patchOrder` (`SellerPanel.jsx` 291–300) immediately calls `updateOrderStatus` API, then `updateLocalOrder` (`PlatformContext.jsx` 494–507), which fires a **second** PATCH **without** `deliveryMethod`.

---

## 4. Delivery method switching rules (current vs required)

| Current status / situation | Required (spec) | Current behaviour | Status |
|---|---|---|---|
| No method selected | Allow choose | Default is already `japto`; UI always shows both | Partial |
| Searching / pending rider | Allow after cancel previous | Method switch does **not** cancel `Delivery` | Missing |
| Rider accepted | Lock / authorized cancel only | Seller can still PATCH method + complete | Missing |
| Rider travelling / arrived / picked up | No direct switch | No lock | Missing |
| Out for delivery / delivered / cancelled | No switch | UI still shows method buttons on OFD; completed not in active list | Partial |
| Confirmation before switch | Mandatory Yes/No | None | Missing |

**Authorized cancellation workflow for reassignment:** **Missing** — report only; do not invent policy without approval.

---

## 5. Rider assignment architecture

### Creation

1. `placeOrder` always `Delivery.create({ status: 'offered' })` (`orderController.js` 792–810).
2. `listAvailableOrders` may backfill `Delivery` for open orders with `deliveryMethod ≠ seller_own` (475–524).

### Accept (`acceptDelivery` 539–593)

```js
const d = await Delivery.findById(id);
// guard: if driverId set AND status !== 'offered' → 409
// else overwrite driverId, status=accepted, save()
Order.findByIdAndUpdate(orderId, { status: 'accepted' }); // can rewind packing/ready
```

**Not atomic.** Concurrent accepts last-write-wins. `status === 'offered'` bypasses “already assigned” even if `driverId` set.

### Reject (`rejectDelivery` 595–617)

Re-offers same doc; **no** `driverId === req.user` check — any rider can unassign another’s job.

### Cancel order

`cancelOrderAndRestore` never touches `Delivery` — offered/assigned jobs survive.

---

## 6. Database schemas and relationships

```
Order 1 ──1 Delivery (unique orderId)
Order.deliveryMethod ∈ {japto, seller_own}
Order.orderType ∈ {delivery, pickup}
Delivery.driverId → User (rider)
RiderNotification.riderId → User
RiderRequest → KYC tickets (not order dispatch)
```

### Order (`server/models/Order.js`)

- `deliveryMethod` enum: `['japto', 'seller_own']` (line 75–79). **No `customer_pickup` value.**
- `orderType` enum: `['delivery', 'pickup']` (line 16).
- `status` enum: `['placed', 'accepted', 'packing', 'out_for_delivery', 'ready_for_pickup', 'completed', 'cancelled', 'rejected']` (line 67–71).
- Indexes: `{storeId, status}`, partial unique `{razorpayPaymentId}`, partial unique `{idempotencyKey}`.
- **No `deliveryMethodHistory` array.** **No `fulfillmentLock` / `assignmentVersion`.**

### Delivery (`server/models/Delivery.js`)

- `orderId` unique (line 5) — one row/order; does **not** serialize accept races.
- `status` enum includes `offered, assigned, accepted, rejected, reached_pickup, arrived_at_store, picked_up, on_the_way, out_for_delivery, reached_customer, delivered, cancelled` (lines 10–25).
- `earningPaid: { type: Boolean, default: false }` (line 47) — **never set / never used**.
- `cancelled` enum value exists; **never written** by cancel path.
- Index: `{driverId: 1, status: 1}` (line 52) non-unique. **No partial unique “one active assignment”.**

### RiderNotification (`server/models/RiderNotification.js`)

- `type` enum includes `cancellation`, `reassignment` (lines 8–17) — types exist but **cancellation/reassignment are never written** by any cancel/switch path.

---

## 7. Relevant API endpoints

### Orders (`/api/orders`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| PATCH | `/:id/status` | **None** | Sets status + optional `deliveryMethod`; no seller ownership |
| GET | `/` | **None** | Can leak orders / OTP |
| POST | `/` | optionalAuth | placeOrder |
| POST | `/quote` | optionalAuth | |
| POST | `/reserve-stock` | optionalAuth | |
| GET | `/payment-attempt/:id` | | token-gated |

### Delivery-boy (`/api/delivery-boy`, JWT driver)

| Method | Path | Notes |
|---|---|---|
| GET | `/orders/available` | Poll + lazy Delivery create |
| POST | `/deliveries/:id/accept` | Non-atomic |
| POST | `/deliveries/:id/reject` | No ownership |
| PATCH | `/deliveries/:id/status` | Non-sequential |
| POST | `/deliveries/:id/pickup` | No cancel guard |
| POST | `/deliveries/:id/verify-otp` | Earnings; no idempotency |

### Public delivery (`/api/delivery`) — **no auth**

| Method | Path | Risk |
|---|---|---|
| GET | `/track/:orderNumber` | Returns **otpCode** |
| POST | `/update-location` | Can create Delivery as OFD |
| POST | `/verify-otp` | Completes order unauthenticated |

---

## 8. Confirmed bugs / issues table

| ID | Situation | Expected Behaviour | Current Behaviour | Status | Severity | Root Cause | Affected Files | Recommended Fix | Test Result |
|---|---|---|---|---|---|---|---|---|---|
| DM-001 | Seller clicks Japto / Own / Customer pickup | Yes/No ConfirmModal; API only on Yes | Immediate PATCH | Missing | High | No modal wired | `SellerPanel.jsx` 291–300, 1186–1271, 1325–1373; extract from `AdminPanel.jsx` 222–254 | Shared ConfirmModal; gate all three actions | Failed (static) |
| DM-002 | Double-click Yes / rapid method clicks | Single request; Yes disabled while pending | Unlimited parallel `patchOrder` | Missing | High | No in-flight lock | `SellerPanel.jsx` 291–300 | Per-order busy map + disable buttons | Failed (static) |
| DM-003 | `patchOrder` then `updateLocalOrder` | One authoritative PATCH with extras | Second PATCH without `deliveryMethod` | Confirmed | High | Context helper always re-PATCHes status only | `SellerPanel.jsx` 294; `PlatformContext.jsx` 494–507 | Optimistic local update only; do not re-PATCH | Failed (static) |
| DM-004 | Japto then Own while Delivery active | Cancel/revoke prior assignment first | Method flips; Delivery remains | Missing | Critical | No Delivery revoke on method switch | `orderController.js` 1008–1021; `orderCancelService.js` | Atomic switch service: CAS Delivery → cancelled, then set method | Failed (static) |
| DM-005 | Japto then Customer pickup complete | Block if rider assigned; else confirm | Seller can `completed` while Delivery offered/accepted | Missing | Critical | No Delivery check on complete | `SellerPanel.jsx` 1253–1261; `updateOrderStatus` | Reject complete if active Japto Delivery unless authorized | Failed (static) |
| DM-006 | Rider already accepted; seller switches method | Locked unless authorized cancel | Allowed via same-status PATCH | Missing | Critical | No assignment lock | `orderController.js` 1001–1021; `acceptDelivery` | Block method change when Delivery ∈ accepted…picked_up | Failed (static) |
| DM-007 | Two riders accept same Delivery | One winner; other 409 | Last `save()` wins | Missing | Critical | Non-atomic accept; offered bypass | `deliveryBoyController.js` 539–563 | `findOneAndUpdate({status:'offered', driverId:null}, …)` | Unverified (runtime race); code Confirmed unsafe |
| DM-008 | Order cancelled after offer/assign | Delivery cancelled; rider notified | Delivery untouched; rider can still progress | Missing | Critical | Cancel ignores Delivery | `orderCancelService.js` 81–235 | After order CAS cancel: set Delivery cancelled, notify | Failed (static) |
| DM-009 | PATCH order status by stranger | 401/403; seller ownership | Open endpoint | Missing | Critical | No `protect` / ownership | `orderRoutes.js` 23; `orderController.js` 949–1057 | `protect` + store owner / admin roles | Failed (static) |
| DM-010 | Public track returns OTP | OTP only to entitled parties | `otpCode` in JSON | Confirmed | Critical | Public track payload | `deliveryController.js` 46; `deliveryRoutes.js` 10 | Remove OTP from public track | Failed (static) |
| DM-011 | Public verify-otp | Auth + ownership | Completes any order by OTP | Confirmed | Critical | Unauthenticated complete | `deliveryController.js` 168–234; `deliveryRoutes.js` 12 | Remove or protect; require assigned rider | Failed (static) |
| DM-012 | Pickup order on rider radar | Never offer pickup | Offered (default japto + Delivery create) | Confirmed | High | placeOrder always creates Delivery; listAvailable ignores orderType | `orderController.js` 714, 792–810; `deliveryBoyController.js` 491–494 | Skip Delivery for pickup; filter `orderType≠pickup` | Failed (static) |
| DM-013 | Seller_own on radar | Hidden | Filtered by method ≠ seller_own (OK) but switch back to japto re-offers stale | Partial | High | No cancel on switch away from japto | listAvailable + method switch | Cancel Delivery when leaving japto | Failed (static) |
| DM-014 | Delivery status transitions | Sequential only | Any STATUS_FLOW member accepted | Missing | High | No prev-step check | `deliveryBoyController.js` 619–664 | Enforce adjacency + order not cancelled | Failed (static) |
| DM-015 | Socket room mismatch | Clients receive status | Emit `order:` vs join `order_` | Confirmed | High | Colon vs underscore | `deliveryBoyController.js` 657, 715 | Unify rooms to `order_${n}` | Failed (static) |
| DM-016 | rejectDelivery by other rider | Only assignee | Any rider can re-offer | Confirmed | High | Missing ownership | `deliveryBoyController.js` 595–612 | Require `driverId === req.user` | Failed (static) |
| DM-017 | Rider earnings double credit | Once per delivery | OTP complete can repeat; `earningPaid` unused | Missing | High | No idempotency | `deliveryBoyController.js` 681–712; `Delivery.js` 47 | CAS `earningPaid:false→true` | Unverified runtime; code Confirmed |
| DM-018 | Franchise commission duplicate | Once | Concurrent complete paths can `$push` twice | Partial | High | Flag not atomic with all paths | `franchiseCommission.js`; public verify + seller complete + rider OTP | Single CAS poster | Unverified runtime |
| DM-019 | Fee on method switch | Policy-driven recompute or freeze | Never recomputes; japto fee stays on seller_own | Missing | Medium | No fee logic on PATCH | `orderController.js` 1008–1021; `deliveryFee.js` | Needs business approval then implement | N/A policy |
| DM-020 | COD collector | Explicit rider vs seller | Rider OTP marks paid; seller complete leaves pending; `codCollected` unused | Missing | High | No collector model | `verifyOtpComplete` 697; `updateOrderStatus` 1030 | Policy + enforce | Unverified |
| DM-021 | Seller UI after method select | Highlight + disable others + Change action | Both stay enabled; highlight only | Missing | High | No lock UI | `SellerPanel.jsx` Delivery/Orders tabs | Selected lock + Change when allowed | Failed (static) |
| DM-022 | Multi-tab sync | Backend authority | Seller uses local refresh; ignores `delivery:assigned` | Missing | Medium | No socket in SellerPanel | `SellerPanel.jsx`; `PlatformContext.jsx` 405–450 | Subscribe + refetch; normalize `deliveryMethod` | Failed (static) |
| DM-023 | orderType vs method conflation | Separate flows | Orders tab: pickup OR japto share complete button | Confirmed | High | UI condition | `SellerPanel.jsx` 1253–1260 | Split: Customer picked up vs Handed to rider | Failed (static) |
| DM-024 | confirmPickup on cancelled order | Reject | Allowed if driverId matches | Missing | High | No order status guard | `deliveryBoyController.js` 666–678 | Guard terminal statuses | Failed (static) |
| DM-025 | OTP complete on cancelled order | Reject | Overwrites to completed | Missing | Critical | No guard | `deliveryBoyController.js` 681–698 | Abort if order cancelled/completed | Failed (static) |
| DM-026 | Public update-location | Auth rider | Unauth; can create Delivery OFD | Confirmed | High | Open route | `deliveryController.js` 86–118 | protect + assignment check | Failed (static) |
| DM-027 | GET /api/orders public | Scoped auth | Open list; OTP leak risk | Confirmed | High | No auth | `orderRoutes.js` 22 | protect / minimize fields | Failed (static) |
| DM-028 | Rider offer timeout | Expire / reassign | Never expires | Missing | Medium | No worker | `server.js` intervals inventory-only | TTL + reoffer policy (**approval**) | Unverified |
| DM-029 | Cancellation notifications to riders | Notify + invalidate UI | `cancellation` type never written | Missing | High | No writer | `RiderNotification.js`; cancel path | Write on revoke | Failed (static) |
| DM-030 | Delivery method history | Preserve audit trail | Overwrite only | Missing | Low | No history array | `Order.js` | Optional history log (**approval**) | N/A |
| DM-031 | Accept rewinds order status | Never rewind packing/ready | Forces `accepted` | Confirmed | Medium | Blind Order update | `deliveryBoyController.js` 563 | Only set accepted if still placed/accepted | Failed (static) |
| DM-032 | Wallet on cancel | Credit back | Debit only at place | Missing | Medium | Cancel omits wallet | `orderCancelService.js` | Policy + credit (**approval**) | Unverified |
| DM-033 | Seller-own delivery fee retention | Clear who keeps fee | Customer charged japto fee; seller not credited fee; franchise % still applies | Missing | Medium | Fee model | `checkoutQuote.js`; `franchiseCommission.js` | **Business approval** | Unverified |
| DM-034 | Admin ConfirmModal not reusable | Shared Yes/No component | Local to AdminPanel; OK/Cancel labels | Partial | Low | Not extracted | `AdminPanel.jsx` 222–254 | Extract `components/ConfirmModal.jsx` with Yes/No | Failed (static) |
| DM-035 | Tracking socket join unauthenticated | Authn rooms | Anyone can `join:order` / `join:riders` | Confirmed | Medium | Socket auth gap | `trackingSocket.js` | Authenticate joins | Unverified harness |

---

## 9. Potential race conditions (summary)

| Race | Mechanism | Mitigation today | Residual risk |
|---|---|---|---|
| Dual rider accept | findById + save | Unique orderId only | **Critical** — two riders believe they own job |
| Seller method switch vs rider accept | Independent Order PATCH vs Delivery save | None | Conflicting fulfillment |
| Dual-tab seller clicks | Two browsers PATCH | Order status CAS only if status changes; same-status method OK | Last writer wins method |
| Cancel vs OTP complete | Cancel order; OTP overwrites completed | None | Paid rider + cancelled inventory semantics broken |
| Duplicate OTP complete | Earnings += every time | None | Financial loss |
| Lazy Delivery.create races | Concurrent pollers | Unique orderId → 500s possible | Operational noise |

**MongoDB transactions:** used optionally in `placeOrder` only. Accept/cancel/switch are **not** transactional. Standalone Mongo without replica-set cannot use multi-doc transactions — report remaining risk; do not silently fall back to unsafe ops. Prefer **single-document CAS** (`findOneAndUpdate` predicates) as primary defense.

---

## 10. Missing functionality (explicit)

1. Mandatory Yes/No confirmation for all three fulfillment actions.  
2. Fulfillment exclusivity + assignment lock after rider accept.  
3. Authorized cancel/reassign workflow for locked assignments.  
4. Delivery revoke + rider cancellation notifications.  
5. Offer timeout / no-rider SLA.  
6. Sequential Delivery status graph enforcement.  
7. COD collector assignment by method.  
8. Fee recompute / settlement rules on method switch (needs approval).  
9. `deliveryMethod` history.  
10. SellerPanel live sync on `delivery:assigned`.  
11. Shared ConfirmModal component for seller.  
12. Idempotent rider earnings (`earningPaid`).  

---

## 11. Security vulnerabilities

| ID | Issue | Severity |
|---|---|---|
| DM-009 | Unauthenticated order status / method / complete / cancel | Critical |
| DM-010 | Public OTP disclosure via track | Critical |
| DM-011 | Unauthenticated OTP complete | Critical |
| DM-026 | Unauthenticated location + Delivery create | High |
| DM-027 | Public order listing | High |
| DM-016 | Cross-rider reject | High |
| — | OTP returned on place + rider available enrich | High |
| DM-035 | Unauth socket room join | Medium |

---

## 12. Financial risks

- Duplicate rider earnings on repeated OTP complete.  
- Franchise commission double-post under concurrent completes.  
- Seller can complete COD without marking paid (collector ambiguity).  
- Method switch does not adjust fees; seller_own may keep japto-priced fee incorrectly.  
- Franchise % of deliveryFee may still apply on seller_own.  
- Cancel does not reverse wallet debit.  
- Spoofed/unauth `completed` can block inventory restore / refund paths.  
- Spoofed/unauth `cancelled` can enqueue real Razorpay refunds.

**Impact on existing inventory / Razorpay safety:** Delivery fixes must **not** weaken hold confirm, refund leases, or cancel restock CAS. Highest leverage first steps are **authz on PATCH status** and **Delivery revoke on cancel** without changing quote/refund math until policies approved.

---

## 13. Database consistency risks

- Order cancelled + Delivery accepted/delivered divergence.  
- Order `seller_own` + Delivery still offered to riders.  
- Pickup order + Delivery offered.  
- Order completed by seller while Delivery still offered.  
- Interrupted method switch leaves both “active” semantically.  
- `earningPaid` unused → no durable earnings claim flag.

**Required DB changes (recommended; not applied):**

1. Application-level CAS discipline on accept (unique `orderId` exists; add `driverId: null` predicate).  
2. Always write `Delivery.status='cancelled'` on order cancel / leave-japto.  
3. Use `earningPaid` with CAS.  
4. Optional: `fulfillmentLock` / `assignmentVersion` on Order (**approval**).  
5. Optional: `deliveryMethodHistory[]` (**approval**).  
6. Do **not** destructive-migrate production without approval.

---

## 14. Exact changes required (implementation plan — awaiting approval)

### 14.1 Mandatory Yes/No confirmation popups (frontend)

1. Extract reusable `client/src/components/ConfirmModal.jsx` from Admin pattern; labels **Yes / No**; Escape / backdrop / No = dismiss without action; do not call `onYes` on dismiss.  
2. In `SellerPanel.jsx`, wrap:
   - Japto → title `Are you sure?` / message `Are you sure you want to request a Japto Delivery Rider for this order?`
   - Own → `Are you sure you want to deliver this order yourself?`
   - Customer pickup → `Are you sure you want to mark this order for customer pickup?`
3. On Yes: set per-order `busy`, disable Yes + method buttons, call API once, toast success/error, refresh order, clear busy.  
4. Remove duplicate PlatformContext re-PATCH (`updateLocalOrder` should be local-only or accept extras without second network call).

### 14.2 Prevent duplicate / conflicting rider assignments (backend)

1. Protect `PATCH /api/orders/:id/status` + seller ownership (or admin).  
2. Atomic `acceptDelivery` CAS.  
3. On cancel / switch away from japto: cancel Delivery + notify riders.  
4. Reject method change when Delivery past `accepted` unless authorized cancel workflow exists (until approved, **hard-block** and surface reason).  
5. Do not create / offer Delivery for `orderType=pickup` or `deliveryMethod=seller_own`.  
6. Guard OTP complete / pickup / status against cancelled orders.  
7. Lock down public `/api/delivery/*` OTP leak and unauth complete.

### 14.3 Prioritized implementation plan

| Priority | Items | Rationale |
|---|---|---|
| P0 | DM-009, DM-010, DM-011, DM-025 | Auth + OTP security |
| P0 | DM-007, DM-008, DM-004, DM-006 | Assignment exclusivity |
| P1 | DM-001, DM-002, DM-021, DM-003 | Confirmation UX + click safety |
| P1 | DM-012, DM-023, DM-016, DM-024, DM-029 | Pickup/radar + reject + notify |
| P2 | DM-014, DM-015, DM-017, DM-018, DM-020 | Transitions, sockets, money idempotency |
| P3 | DM-019, DM-028, DM-030, DM-032, DM-033 | Policy-dependent |

---

## 15. Mandatory test cases — results

Legend: **Passed** = executed successfully · **Failed** = executed/inspected and does not meet expected · **Unverified** = not executed in runtime harness · **N/A** = not applicable / blocked on policy

### Confirmation popup tests

| # | Case | Result | Evidence |
|---|---|---|---|
| 1 | Japto opens confirm | **Failed** | No ConfirmModal in SellerPanel (probe) |
| 2 | Own opens confirm | **Failed** | Same |
| 3 | Customer pickup opens confirm | **Failed** | Same |
| 4 | Yes executes action | **Failed** | No modal; action is immediate |
| 5 | No performs no action | **Failed** | No modal |
| 6 | Close performs no action | **Failed** | No modal |
| 7 | Escape performs no action | **Failed** | No modal / no key handler |
| 8 | Outside click no action | **Failed** | Admin modal closes via onNo; Seller unused |
| 9 | Double-click Yes → one request | **Failed** | No lock on patchOrder |
| 10 | API failure restores buttons | **Unverified** | No busy-state machinery to restore |
| 11 | Stale confirm cannot execute | **Unverified** | No modal versioning |

### Delivery method tests

| # | Case | Result | Evidence |
|---|---|---|---|
| 12 | Japto → Own | **Failed** | Method switch without Delivery cancel (code) |
| 13 | Japto → Customer pickup | **Failed** | Complete allowed; Delivery survives |
| 14 | Own → Japto | **Failed** | Allowed; may leave inconsistent fees |
| 15 | Pickup → Japto | **Failed** | Method buttons on pickup; Delivery already exists |
| 16 | Own → Pickup complete | **Unverified** | Needs runtime order |
| 17 | Pickup → Own | **Failed** | Method PATCH allowed; orderType unchanged |
| 18 | Rapid three buttons | **Failed** | No frontend serialization |
| 19 | Two browser tabs | **Unverified** | Needs dual-session harness |
| 20 | Repeat same method | **Failed** | No-op allowed; no idempotent assignment guard |
| 21 | Change after rider accept | **Failed** | Not locked server-side |
| 22 | Change after rider arrival | **Failed** | Not locked |
| 23 | Change after pickup | **Failed** | Not locked |
| 24 | Change after delivered | **Partial** | Completed leaves activeOrders; Past list has no method buttons |

### Rider assignment tests

| # | Case | Result |
|---|---|---|
| 25 | Two riders accept | **Unverified** (code Confirmed unsafe — DM-007) |
| 26 | Accept while seller changes method | **Unverified** |
| 27 | Accept cancelled request | **Failed** (cancel does not cancel Delivery) |
| 28 | Accept expired request | **N/A** / **Missing** feature (no expiry) |
| 29 | Rider rejects | **Partial** (works but any rider can reject) |
| 30 | Request timeout | **Failed** (no timeout) |
| 31 | No rider available | **Partial** (stays offered forever) |
| 32 | Reassignment | **Missing** authorized workflow |
| 33 | Duplicate assignment API | **Unverified** |
| 34 | Duplicate notifications | **Unverified** |
| 35 | Delayed notify after cancel | **Failed** (no cancel notify) |

### Cancellation and status tests

| # | Case | Result |
|---|---|---|
| 36 | Cancel during searching | **Failed** (Delivery not revoked) |
| 37 | Cancel after assignment | **Failed** |
| 38 | Cancel while accept | **Unverified** race |
| 39 | Cancel while pickup | **Unverified** / **Failed** guards missing |
| 40 | Manual complete while Japto assigned | **Failed** (allowed) |
| 41 | Customer pickup while Japto active | **Failed** |
| 42 | Invalid transition | **Partial** (Order table exists; Delivery/rider paths bypass) |
| 43 | Duplicate delivery complete | **Failed** (earnings not idempotent) |

### Financial tests

| # | Case | Result |
|---|---|---|
| 44–52 | Fee / earnings / COD / settlement cases | **Unverified** (no deliveryMethod tests in suite). Existing quote tests prove client fee ignore for delivery PIN rules only. |

### Security and recovery tests

| # | Case | Result |
|---|---|---|
| 53 | Unauthorized seller API | **Failed** (endpoint open — anyone succeeds) |
| 54 | Unauthorized rider API | **Partial** (driver routes protected; public delivery not) |
| 55 | Unauthorized customer API | **Failed** (public track/verify) |
| 56 | Direct API bypass of disabled buttons | **Failed** (buttons not disabled; API open) |
| 57 | Invalid delivery OTP | **Partial** (compare works; no lockout; public path exists) |
| 58–62 | Restart / DB failure mid-switch | **Unverified** |
| 63 | Inventory + Razorpay regression | **Passed** — `inventoryAtomic` + `checkoutQuote` + `abuseScenarios` unit run: **36 pass / 0 fail** (2026-12-07). Delivery-method exclusivity **not** covered by these tests. |

### Existing automated suite note

Grep of `server/tests`: **zero** matches for `seller_own`, `deliveryMethod`, `pickupAvailable`. Delivery exclusivity suite is **not implemented**.

---

## 16. Business decisions requiring approval

Do **not** implement new policy without explicit approval:

1. **Seller_own fee:** charge customer? who keeps the fee (seller vs platform)?  
2. **Franchise commission on seller_own / pickup:** keep, zero, or change?  
3. **Method switch after rider accept:** hard-block vs paid cancel/reassign workflow?  
4. **Offer timeout / auto-reoffer SLA.**  
5. **COD collector** rules (rider vs seller vs pickup).  
6. **Wallet refund on cancel.**  
7. **Whether seller may ever mark Japto orders completed** without rider OTP.  
8. **Whether switching method recalculates delivery fee** after customer already paid (must not silently increase paid amount).  
9. **Delivery method history** storage.  
10. **pickupAvailable** hard-enforce on server.

---

## 17. Impact on inventory, Razorpay, refund, COD, settlement

| Area | Impact if delivery fixes done carefully | Risk if careless |
|---|---|---|
| Inventory holds / cancel restore | Should remain intact if Delivery revoke is post-CAS side effect | Completing via unauth path still blocks restock |
| Razorpay refunds | Keep enqueue only on authorized cancel of paid orders | Open PATCH cancel can still refund |
| COD | Needs collector policy; seller complete currently leaves pending | Dual collection risk |
| Settlement / franchise | Needs idempotent post + method rules | Double ledger |
| Quote / placeOrder | Prefer not to change until pickup fee / Delivery-create policy approved | Unique Delivery index conflicts if dual creators |

---

## 18. Production-readiness verdict

**NOT PRODUCTION-READY** for Delivery Management / fulfillment exclusivity.

Blocking themes:

1. Unauthenticated order status & public OTP complete/leak (**Critical**).  
2. No rider assignment exclusivity / cancel revoke (**Critical**).  
3. Seller can switch or complete across methods while Japto assignment lives (**Critical/High**).  
4. No confirmation popups (**High** — mandatory requirement unmet).  
5. Financial idempotency gaps on rider earnings / franchise (**High**).

**Do not claim production-readiness while Critical or High issues remain unresolved.**

Stop here. **No fixes will be implemented until this audit report is approved.**

---

## Appendix A — Static probe results (2026-12-07)

```
CONFIRMED  SellerPanel_no_ConfirmModal
CONFIRMED  SellerPanel_no_window_confirm
CONFIRMED  SellerPanel_has_Japto_button
CONFIRMED  SellerPanel_has_Own_button
CONFIRMED  SellerPanel_has_Customer_picked_up
CONFIRMED  orderRoutes_status_unauthenticated
CONFIRMED  acceptDelivery_uses_save_not_CAS
CONFIRMED  cancelOrderAndRestore_no_Delivery
CONFIRMED  track_returns_otpCode
CONFIRMED  public_verifyOtp_completes_order
CONFIRMED  deliveryMethod_enum_japto_seller_own_only
CONFIRMED  placeOrder_always_creates_Delivery
CONFIRMED  AdminPanel_has_local_ConfirmModal
CONFIRMED  listAvailable_excludes_seller_own
CONFIRMED  listAvailable_does_not_exclude_pickup
```

## Appendix B — Test commands used

```bash
# Existing regression (Passed 36)
cd server
npm test -- --testPathPattern="inventoryAtomic|checkoutQuote|abuseScenarios" --forceExit

# Static probe (temporary audit helper; not a product test)
node server/tmp_delivery_audit_probe.js
```

Delivery exclusivity / dual-rider / dual-tab harness: **not present** → cases marked Unverified where runtime required.

---

**End of audit report. Awaiting approval before implementing fixes.**