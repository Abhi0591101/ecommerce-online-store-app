# Delivery management progress

Reference: `DELIVERY_MANAGEMENT_AUDIT_REPORT.md`.

## Completed issue IDs

- DM-009 — `PATCH /api/orders/:id/status` requires auth, role `store_owner` or `superadmin`, and store ownership. Other sellers, customers, drivers, and anonymous callers cannot cancel, complete, or otherwise change status (no refund / inventory restore).
- DM-027 — `GET /api/orders` requires auth. Customers see only their `customerId`. Sellers see only owned stores. Admins keep filters. Guests use `GET /api/orders/view` with a one-time `viewToken`.
- DM-005 — Seller cannot complete a Japto home-delivery order (rider OTP only) and cannot confirm customer pickup while a rider assignment is active.
- DM-012 — Pickup orders do not get a Delivery at place time, are excluded from rider offers, and an accept of a leftover pickup job is cancelled.
- DM-013 — Switching home delivery from Japto to seller-own cancels an offered/assigned job. Seller-own orders are not offered to riders. Open leftover jobs are cancelled when a rider lists available orders.
- DM-023 — Seller buttons follow `orderType`. Home delivery: Japto or Own only. Pickup: Mark ready, then Customer picked up. Seller cannot change `orderType`. Pickup is rejected when `pickupAvailable` is false.
- Fulfillment exclusivity — one active method per order. New home orders start `deliveryMethod: unselected` and `fulfillmentLock: none`, which is not Japto. Pickup locks to `pickup` and gets no rider job. A Japto Delivery is created only after the seller confirms Japto and the order is `ready_for_pickup`. Repeating that choice does not add history or a second offer. Leaving Japto cancels the open offer; the same Delivery row is reused if Japto is confirmed again. Accept is one winner via conditional update and `assignmentVersion`. Legacy `japto` rows without `fulfillmentSelected` keep existing offers and are not given new automatic ones. Rider listing no longer lazy-creates offers.
- DM-004 — Japto can switch to seller-own only while the offer is still pending. The offer is cancelled and `assignmentVersion` is bumped, the assigned rider is notified, and `delivery:revoked` is emitted before the order method changes.
- DM-006 — A method change is rejected with 409 after rider acceptance, arrival, pickup, transit, or a terminal order. Seller-own can return to Japto only before `out_for_delivery`.
- DM-007 — Rider accept is one conditional update (`offered` and no driver, plus the client version when sent). The other rider and any stale version get 409. If the order is no longer Japto, the winning accept is compensated back to cancelled. Pickup uses the same version check and is rejected after cancellation.
- DM-001 — Seller Panel uses a shared Yes/No dialog for Japto Delivery Rider, Seller Manual Delivery, Customer Picked Up, and Change Delivery Method on the Orders and Delivery tabs. No, Escape, backdrop, and dismissal do not call the API. `window.confirm` is not used.
- DM-002 — Yes is disabled while the request runs, shows “Please wait…”, and a second click is ignored. Success and error use the existing seller flash. Authoritative orders are reloaded after success, a stale snapshot, or a failed request.
- DM-003 — `PlatformContext.updateOrderStatus` only updates local state. Seller fulfillment confirmation calls `updateOrderStatus` once, then `refreshAll`.
- DM-034 — Leaving Japto warns that the pending rider offer will be cancelled. Admin confirmations stay OK/Cancel on the same dialog shell.
- DM-008 — Seller and admin cancellation revokes a pre-pickup offer or assignment, bumps `assignmentVersion`, writes one rider cancellation notice, and emits `delivery:revoked` before the order is cancelled. The rider id is cleared so the job leaves rider lists.
- DM-024 — Pickup of a cancelled assignment returns 409.
- DM-025 — OTP completion of a cancelled order returns 409 and does not mark the order completed.
- DM-029 — Cancellation notices use a unique `meta.dedupeKey`. A repeated cancel does not write a second notice or restock again.
- DM-014 — Rider status moves one step at a time: offered, accepted, reached pickup, picked up, on the way, reached customer, delivered. Legacy `assigned`, `arrived_at_store`, and delivery `out_for_delivery` map onto that sequence. Skips, rewinds, and reopening a delivered order return 409. A location ping does not change status.
- DM-031 — Accepting a Japto offer sets the order to `accepted` only when it is still `placed`. A ready or packing order is not rewound. Japto completion is rider OTP from `reached_customer` only. Seller-own completion is only from `out_for_delivery`. Customer pickup completion is only from `ready_for_pickup`. Handing an order to a Japto rider does not mark it delivered. Franchise commission is claimed once.
- DM-021 — After a method is selected, that button stays highlighted and both method buttons are disabled. Change Delivery Method is shown only while a switch is still allowed (pending Japto offer, or seller-own before `out_for_delivery`). The card shows the assignment status and the lock reason. Pickup shows that it does not use a rider.
- DM-015 — Live events use `order_${orderId}`, `store_${storeId}`, `user_${userId}`, `riders`, and `admins`. The order number is not a room name. Joins are authorized: owning seller, customer, assigned rider, superadmin, or a matching view token. An invalid socket token is rejected. Approved drivers and superadmins can join `riders`. Only superadmins can join `admins`.
- DM-035 — The same join checks close the unauthenticated `join:order` / `join:riders` gap. A missing token can still connect as a guest and can enter an order room only with a valid view token.
- DM-022 — Seller, rider, customer, and admin order views refetch on assignment, revoke, status, and completion, and again about every 20 seconds. Reconnect replays the authorized room joins and refetches. An older `fulfillmentEpoch` or assignment version is ignored unless the epoch moved forward. Listing available jobs cancels offers that are no longer allowed for that order.
- DM-017 — Rider earnings use the key `rider-earning:${deliveryId}`. The rider counters increase in the same write that stores that key, so a repeated or concurrent OTP completion adds the delivery charge once (or 30 when the charge is missing). A pending row is applied on the next recovery without a second credit.
- DM-018 — Franchise commission uses `franchise-commission:${orderId}` and pushes one ledger row for that order. Seller settlement uses `seller-settlement:${orderId}` and records the existing `sellerEarning` and `platformFee`. Completion from the rider, seller, or admin path posts through the same helper. `earningPaid` and `franchiseCommissionPosted` are updated only after the entry is in place.
- DM-020 — Rider, seller, and admin completion do not mark COD paid and do not increment `codCollected`. A repeated completion still posts one seller settlement. Online-paid orders stay on their payment method and are not rewritten as unpaid COD. Fulfillment switching keeps `paymentMode` and `paymentStatus`. Seller and admin order updates cannot change the payment method, payment reference, or mark COD collected.
- COD reports — Admin reports read applied `cod_collection` rows, one amount per order. Pending COD is unpaid `grandTotal` only. Collected COD and outstanding unreconciled cash use those records. Rider and store totals use the same rows. Seller earnings, platform fees, franchise commission, and rider earnings stay on their own fields. No settlement, wallet credit, or fee deduction was added.
- COD collection — `POST /api/orders/:id/cod-collection` records cash only after the approved collector confirms. The same request completes a seller delivery that is out for delivery, a pickup that is ready, or a Japto job at the customer when the OTP matches, then writes `cod-collection:${orderId}` for the server `grandTotal`. A wrong OTP, No, or a failed request does not mark the order paid. Online-paid orders are refused. A repeat or eight parallel confirms leave one applied posting and increase `codCollected` once. A pending posting is recovered without a second increment. Seller and rider screens use the existing Yes/No dialog and show that server total. Cancelled orders, the wrong collector, and a mismatched amount are refused. Delivery fees, platform fees, franchise commission, and seller earnings are unchanged.
- Delivery database consistency — Required unique indexes are checked for Delivery `orderId`, order idempotency and Razorpay ids, rider cancellation notices, inventory ledger keys, refund jobs, and financial postings. Reconciliation of a stale offer, a pre-pickup assignment left after cancel, a missing fulfillment history row, and a pending financial posting commits only inside a replica-set transaction. Standalone writes are refused. A crashed transaction does not leave the partial update. Production was not migrated. The plan is `DELIVERY_DATABASE_MIGRATION_PLAN.md`.
- Delivery diagnostic — `node scripts/diagnoseDelivery.js` only reads. It reports active rider assignments on pickup, seller-own, cancelled, and completed orders, orphan deliveries, invalid status or ownership, duplicate financial postings, and legacy `japto` orders without explicit confirmation. The repair plan is dry-run and is not applied.
- Business policy record — `DELIVERY_BUSINESS_POLICY_DECISIONS.md` documents seller delivery fees, franchise commission, rider cancel pay, post-acceptance reassignment, offer timeout, reoffer SLA, COD collector, wallet refunds, fee recalculation, and returns. No new policy was implemented.
- DM-010 — Public `GET /api/delivery/track/:orderNumber` does not return the OTP, customer name, phone, address, items, payment mode, payment ids, or view token.
- DM-011 — `POST /api/delivery/verify-otp` requires a driver or superadmin. An unassigned job and a different rider are rejected. The assigned rider can complete only with the order OTP.
- DM-016 — `POST /api/delivery-boy/deliveries/:id/reject` requires the assigned rider. Another rider cannot re-offer the job.
- DM-026 — `POST /api/delivery/update-location` requires the assigned rider on an active assignment. A missing rider, another rider, and a cancelled, delivered, offered, or completed assignment are rejected. Valid coordinates are saved and the delivery status stays unchanged.

## Files changed

- `server/utils/orderAccess.js`
- `server/utils/checkoutQuote.js`
- `server/utils/fulfillmentExclusive.js`
- `server/utils/franchiseCommission.js`
- `server/models/Delivery.js` (`assignmentVersion`, `revokedRiderId`)
- `server/models/Order.js` (`viewTokenHash`)
- `server/controllers/orderController.js`
- `server/controllers/deliveryBoyController.js`
- `server/controllers/deliveryController.js`
- `server/controllers/adminController.js`
- `server/models/RiderNotification.js` (`meta.dedupeKey` unique)
- `server/models/FinancialPosting.js`
- `server/models/User.js` (`earningCreditKeys`)
- `server/utils/financialPosting.js`
- `server/utils/franchiseCommission.js`
- `server/tests/financialPosting.test.js`
- `server/utils/codSafety.js`
- `server/utils/codCollection.js`
- `server/utils/codReport.js`
- `server/tests/codReport.test.js`
- `server/tests/codSafety.test.js`
- `server/tests/codCollection.test.js`
- `server/utils/deliveryConsistency.js`
- `server/tests/deliveryConsistency.test.js`
- `DELIVERY_DATABASE_MIGRATION_PLAN.md`
- `server/utils/deliveryDiagnostic.js`
- `server/scripts/diagnoseDelivery.js`
- `server/tests/deliveryDiagnostic.test.js`
- `DELIVERY_BUSINESS_POLICY_DECISIONS.md`
- `server/tests/deliveryAccess.test.js`
- `server/tests/deliveryMethodLock.test.js`
- `server/routes/orderRoutes.js`
- `server/tests/orderAccess.test.js`
- `server/tests/fulfillmentSplit.test.js`
- `server/tests/fulfillmentExclusive.test.js`
- `server/tests/fulfillmentRace.integration.test.js`
- `server/tests/riderTransition.test.js`
- `client/src/services/api.js`
- `client/src/components/CheckoutModal.jsx`
- `client/src/components/MyOrdersModal.jsx`
- `client/src/context/PlatformContext.jsx`
- `client/src/pages/SellerPanel.jsx`
- `client/src/pages/AdminPanel.jsx`
- `client/src/components/ConfirmModal.jsx`
- `client/src/utils/sellerFulfillmentConfirm.js`
- `client/src/utils/sellerFulfillmentConfirm.test.js`
- `server/utils/deliverySync.js`
- `server/sockets/trackingSocket.js`
- `server/tests/deliverySync.test.js`
- `client/src/utils/deliveryMethodUi.js`
- `client/src/utils/deliveryMethodUi.test.js`
- `client/src/services/socket.js`
- `client/src/context/AuthContext.jsx`
- `client/src/pages/RiderHub.jsx`
- `client/src/components/LiveTrackingModal.jsx`
- `DELIVERY_PROGRESS.md`

## Test results

- `node --test tests/orderAccess.test.js` — 7 pass, 0 fail, 0 skipped.
- `node --test tests/fulfillmentSplit.test.js` — 3 pass, 0 fail, 0 skipped (policy + Mongo handlers on `japto_inventory_test`).
- `node --test tests/fulfillmentExclusive.test.js` — 2 pass, 0 fail, 0 skipped.
- `node --test tests/fulfillmentRace.integration.test.js` — 6 pass, 0 fail, 0 skipped. Real parallel HTTP on `japto_inventory_test`: two accepts, stale version, Japto-to-manual, live-rider block, switch-versus-accept, cancel-versus-accept, cancel-versus-pickup.
- `node --test src/utils/sellerFulfillmentConfirm.test.js` (from `client/`) — 5 pass, 0 fail, 0 skipped. Covers copy, No/Escape/backdrop, duplicate Yes, stale snapshot, and API failure.
- `node --test tests/riderTransition.test.js` — 6 pass, 0 fail, 0 skipped. Sequence, legacy aliases, no rewind on accept, OTP only from reached customer, seller and pickup completion, location ping, one franchise commission under two parallel posts. Re-run after the financial posting change.
- `node --test tests/inventoryHardening.integration.test.js` — 21 pass, 0 fail. `out_for_delivery` cancel is rejected and stock stays unchanged.
- `node --test tests/deliverySync.test.js` — 3 pass, 0 fail, 0 skipped. One order-id room, stale epoch and version, and join authorization.
- `node --test src/utils/deliveryMethodUi.test.js` (from `client/`) — 2 pass, 0 fail, 0 skipped. Active method, Change visibility, lock reason, and stale events.
- `node --test tests/financialPosting.test.js` — 3 pass, 0 fail, 0 skipped. Concurrent completion, credit interrupted before the balance update, and balance saved while the posting was still pending.
- `node --test tests/codSafety.test.js` — 6 pass, 0 fail, 0 skipped. Online vs COD, named collector with no collection on completion, payment rewrite block, completion without cash collection, method switch keeps payment, one seller settlement.
- `node --test tests/codReport.test.js` — 1 pass, 0 fail, 0 skipped. Unpaid and cancelled COD stay out of collected cash. Two records for one order count once. Rider cash, store cash, and outstanding match the collection records. Seller earning, platform fee, and franchise commission stay separate.
- `node --test tests/codCollection.test.js` — 4 pass, 0 fail, 0 skipped. Rider, seller, and pickup authorization, online refusal, amount mismatch, cancelled and too-early orders, OTP required before Japto completion, eight parallel confirms, one posting, and recovery of a pending collection. Fees and seller earnings stayed unchanged.
- `node --test src/utils/sellerFulfillmentConfirm.test.js` (from `client/`) — 8 pass, 0 fail, 0 skipped. Cash copy uses the server total. Dismissal and a failed request do not collect. A completed unpaid order can still be confirmed.
- `node --test tests/deliveryConsistency.test.js` — 9 pass, 0 fail, 0 skipped. Index match, standalone refusal, unique `orderId`, crash rollback, stale-offer repair, one cancellation notice, fulfillment history, one financial apply, inventory ledger left pending. Replica set `japto-delivery-test` on port 27117. No standalone write fallback.
- `node --test tests/deliveryDiagnostic.test.js` — 4 pass, 0 fail, 0 skipped. Conflicting assignments, orphans, invalid owners, duplicate postings, legacy Japto, and a script with no write calls.
- `node --test tests/deliveryAccess.test.js` — 5 pass, 0 fail, 0 skipped. Public track omits OTP and customer payment data. Location, OTP, and reject cover anonymous, unassigned, wrong-rider, and assigned-rider calls. Inactive and invalid coordinates are rejected. An assigned ping keeps status.
- `node --test src/utils/sellerFulfillmentConfirm.test.js` (from `client/`, re-run) — 7 pass, 0 fail, 0 skipped. Close dismisses without the action. Conflicting method clicks keep the first request.
- `node --test tests/deliveryMethodLock.test.js` — 2 pass, 0 fail, 0 skipped. Arrival, pickup, and completed delivery reject a method change with the row unchanged. Eight parallel seller sessions leave one method and a matching delivery.

Seller panel was not opened in a browser for the suites above. The browser check in Final verification below did open it.

## Final verification (2026-12-11)

Re-ran on isolated `japto_inventory_test` and replica set `japto-delivery-test` (port 27117). Razorpay Test Mode key `rzp_test_…` only. No previously refunded payment was reused.

| Suite | Pass | Fail | Skipped |
|---|---|---|---|
| `npm test` (checkoutQuote, abuseScenarios, inventoryAtomic) | 36 | 0 | 0 |
| `npm run test:it:all` | 30 | 0 | 0 |
| `npm run test:it:razorpay` | 10 | 0 | 1 |
| orderAccess, fulfillmentSplit, fulfillmentExclusive, fulfillmentRace, riderTransition, deliverySync, financialPosting, codSafety, deliveryDiagnostic, deliveryAccess, deliveryConsistency | 54 | 0 | 0 |
| client `sellerFulfillmentConfirm` + `deliveryMethodUi` | 7 | 0 | 0 |

The skipped Razorpay case is the live gateway refund. The API cannot create a captured card payment (`rzp.payments.create is not a function`). A fresh captured Test Mode payment id is required before that case can run.

Audit scenarios 1–63, from the tests above:

| # | Result | What ran |
|---|---|---|
| 1–5, 7–11 | Passed | Confirmation copy for Japto, own, and pickup; Yes runs once; No, Escape, and backdrop do not; duplicate Yes is one call; API failure leaves the method unchanged and clears busy; a stale snapshot does not mutate |
| 6 | Passed | `close` dismisses and does not run the action. A second click while busy is ignored |
| 12–17, 20–21 | Passed | Japto to seller-own cancels the offer; seller cannot complete Japto; seller-own returns to Japto only before dispatch and is blocked after `out_for_delivery`; pickup cannot change `orderType` or method; seller-own completes from `out_for_delivery`; repeating Japto does not add a second offer; method change after accept is HTTP 409 |
| 18 | Passed | The first conflicting method is the only mutation. A second open while that request is in flight is ignored |
| 19 | Passed | Eight parallel HTTP sessions on one order, Japto against seller-own. The saved method, lock, and delivery row stay in one state, and every 200 response matches that method |
| 22–24 | Passed | Method change after `reached_pickup`, `arrived_at_store`, `picked_up`, and completed `delivered` is rejected. Method, lock, epoch, fee, rider, and assignment version stay unchanged |
| 25–27, 29, 33–43 | Passed | Parallel HTTP: one accept winner, switch-versus-accept stays consistent, cancel-versus-accept cancels the job and writes one notice, cancel-versus-pickup restores stock once, post-pickup cancel is 409. Assigned rider can reject; another rider gets 403. Unique `orderId` rejects a second delivery. Seller cannot complete an active Japto job or a pickup that still has a rider. Rider skips and rewinds return 409. Concurrent completion posts earnings, franchise, and seller settlement once |
| 28, 30–32 | Unverified | Offer expiry, reoffer SLA, and post-acceptance reassignment are not approved and were not executed |
| 44–46, 50–52 | Passed | One rider credit, one franchise ledger row, one seller settlement. COD completion does not mark paid and does not assign a collector. A foreign seller cannot complete or cancel |
| 47–49 | Unverified | Delivery-fee freeze, franchise commission on seller-own, and wallet credit on cancel were not executed. Policy is still unapproved |
| 53–57 | Passed | Anonymous and wrong-role status changes are rejected. Public track omits OTP and customer payment data. OTP complete and location require the assigned rider. A wrong OTP does not complete the order. A method change after accept is 409 even as a direct PATCH |
| 58–62 | Passed | Replica-set crash: an interrupted transaction rolls back, a stale offer is repaired, a pre-pickup assignment left after cancel is cancelled with one notice, missing fulfillment history is restored, and a pending financial posting is applied once |
| 63 | Passed | Inventory and Razorpay regression suites above. Live gateway refund remains skipped |

Browser check on local orders at `http://localhost:5174` (seller `9100000101`, rider `9100000102`, removed after the run):

- Japto, Own, and Customer picked up each opened the Yes/No dialog. No, Escape, and the backdrop left the order unchanged.
- Yes showed “Please wait…”. A second click did not send another status request. The confirmed order stayed highlighted on Japto, with both method buttons disabled.
- A failed status request showed “Network Error”, left the order `placed` / `unselected`, and re-enabled the method buttons.
- After the rider accepted `ORD-UI-LOCK`, the seller card read “Rider accepted · UI Rider” and “A rider has accepted this order”. Change Delivery Method was gone.
- Changing `ORD-UI-VANISH` to Own warned that the pending offer would be cancelled. The seller card then showed Own highlighted and “Rider offer removed”. The rider Orders tab had no remaining offer. The accepted run stayed on the rider dashboard.

## COD collection (2026-12-11)

Approved collectors confirm cash from the seller panel or rider dashboard. One request completes the delivery and records the collection, so the two steps cannot wait on each other. A wrong OTP or No leaves the order unpaid. Online orders do not show the cash dialog.

Browser check on local orders at `http://localhost:5174` (removed after the run):

- Seller own delivery opened “Cash received? Collect ₹95”. No left the order out for delivery and unpaid. Yes completed it, recorded ₹95 once, and left the seller earning and fees unchanged.
- Customer pickup opened “Cash received? Collect ₹80”. No left it ready and unpaid. Yes completed it and recorded ₹80.
- The online order showed Mark delivered with no cash dialog. It completed as UPI and did not write a cash record.
- Japto showed Payable ₹95. A wrong OTP and No left the job at the customer and unpaid. Yes with the delivery OTP completed it, recorded ₹95 on the rider, and posted the existing delivery earning once.

Admin reports on `http://localhost:5174` (fixture removed after the run) showed Pending COD ₹41, Collected COD ₹177, and outstanding ₹177. The rider row was ₹96 and the store row was ₹81. A second collection record for the rider order was not added again. The payment table kept sales and commission apart from `pendingCod` and `collectedCod`. The delivery-partner COD column showed ₹96 rather than the old counter.

| Path | Collector | Record |
| --- | --- | --- |
| Japto delivery | Assigned rider on the delivered job | `cod-collection:${orderId}` for `grandTotal`, then `paymentStatus: paid` and one `codCollected` increase |
| Seller manual delivery | Owning store owner | Same record on that seller |
| Customer pickup | Owning store owner | Same record on that seller |
| Online-paid | Nobody | Request is rejected. Payment mode stays unchanged |

A wrong collector, a mismatched amount, a cancelled order, and an order that is not ready to complete do not write the posting. Eight parallel confirms and a repeated confirm keep one applied posting. A pending posting is recovered without a second increment. Delivery fee, platform fee, franchise commission, and seller earning were unchanged in the tests. Older completed COD orders are not marked paid unless that collector confirms.

## COD remittance inspection (2026-12-11)

No code was changed.

| Need | What exists |
| --- | --- |
| Partial or full cash deposit | No rider or seller deposit. Franchise payment accepts any amount and does not touch COD |
| Admin verification | No verify or reject step for collected cash. `commissionPaid` only marks the platform fee |
| Outstanding balance | Outstanding equals collected COD. Verified deposits are not subtracted |
| Transaction history | Collection rows and `codCollected` exist. `payoutHistory` and `paidPayout` are never written. Wallet ledger is a customer debit at checkout |
| Duplicate deposit prevention | Nothing to repeat. Collection itself is already one row per order |

Rider `pendingPayout` is the delivery earning. Seller settlement records `sellerEarning` and does not pay a balance. Neither is a cash handover. Customer wallet credit is still unapproved and must not receive COD.

Recommended only after approval. Do not change delivery fees, platform fees, franchise commission, seller earnings, or rider earnings.

- A deposit is a separate record from the collector who holds the cash. Japto cash stays with the rider. Seller delivery and pickup cash stay with the store owner.
- The collector submits a partial or full amount. It stays pending until an admin verifies it. Rejected and pending deposits do not reduce outstanding.
- Outstanding is collected COD minus verified deposits for that collector. A deposit cannot exceed that outstanding balance.
- One deposit key is verified once. A retry does not subtract the cash twice. History keeps the amount, collector, status, and time.
- Do not credit the customer wallet and do not deduct the deposit from earnings, fees, or commissions.

## COD remittance (2026-12-11)

Backend only. Riders and owning sellers submit a partial or full deposit against their own collected COD. The row stores an idempotency key, collector, amount, reference, status, and timestamps. Status is pending, verified, or rejected. Only a superadmin can verify or reject.

Outstanding is collected COD minus verified deposits. Pending and rejected deposits do not reduce it. A new deposit cannot exceed outstanding minus pending deposits. One key is reserved once, and one verification moves that reserve once. A crash before the deposit row, or after verification before the reserve is settled, is repaired by the existing financial recovery pass. Earnings, fees, commissions, and the customer wallet are unchanged.

`POST /api/cod-remittance/deposits` and `GET /api/cod-remittance` are for the collector. `GET /api/admin/cod-deposits`, `POST /api/admin/cod-deposits/:id/verify`, and `POST /api/admin/cod-deposits/:id/reject` are superadmin only. The admin report outstanding now subtracts deposits verified inside that report window. Collected cash on the report is unchanged.

`node --test --test-concurrency=1 tests/codRemittance.test.js`: 5 pass. Authorization, duplicate keys, partial deposits, rejection, eight-way over-deposit, and crash recovery. `tests/codReport.test.js`: 1 pass. No frontend changes.

## COD remittance panels (2026-12-11)

Rider Earnings and Seller Earnings show collected COD, verified deposits, pending deposits, outstanding cash, and the amount still available for a new deposit. A partial or full deposit asks for an amount and a reference, then uses the existing Yes/No modal. No leaves the balance unchanged. The deposit button stays disabled while that dialog is open. An amount above the available cash is refused before the request. History shows pending, verified, and rejected.

The open panel reloads the balance every few seconds, so an admin verify or reject updates the figures without a new deposit. Earnings, payout, platform fee, and wallet figures stayed unchanged.

Browser check on local orders: rider collected ₹95, a ₹200 deposit was blocked, No left history empty, Yes recorded ₹40 pending and left outstanding at ₹95. After admin verification the panel showed verified ₹40 and outstanding ₹55. Seller collected ₹80, No did not record a deposit, Yes recorded ₹25, and rejection restored the available amount while outstanding stayed ₹80. A later ₹20 verification showed verified ₹20 and outstanding ₹60. Net earnings stayed ₹0. Fixture rows were deleted.

## Admin COD deposits (2026-12-11)

Admin Panel → Orders & finance → COD deposits. Pending, Verified, and Rejected filters. Each row shows the collector, role, amount, reference, submission time, status, and that collector’s outstanding cash. Verify and Reject appear only on pending rows. Both actions use the existing OK/Cancel dialog. Reject stays disabled until a reason is entered. While a dialog is open, the other action buttons are disabled, and a second confirm does not send a second decision.

Outstanding stays the same after Cancel and after rejection. It drops only after verification succeeds. The verified row shows the decision time and the admin’s name. The list reloads on its own and again after each decision. Rider payout, seller earnings, and wallet balances were unchanged.

Browser check: rider ₹40 stayed pending at outstanding ₹95 after Cancel, then verified to outstanding ₹55 with the admin name. Seller Reject was disabled with an empty reason. Cancel left ₹25 pending at ₹80. Confirming reason “Count short” rejected it, outstanding stayed ₹80, and the history showed the admin and the reason. Fixture rows were deleted.

## Settlement inspection (2026-12-11)

No code was changed.

Seller earning is `itemsTotal` minus the platform fee on every completed order. Online, Japto COD, seller manual COD, and customer pickup use that same amount. The delivery fee is not part of it. The seller screen sums those completed orders. There is no seller pending, payable, or paid balance. The settlement row stores `sellerEarning` and does not pay the store.

Rider payable is `pendingPayout`, increased once by the delivery charge after a Japto delivery with a valid OTP. Seller manual and pickup do not add it. `paidPayout` and `payoutHistory` are shown and never written. Franchise commission is a percentage of the delivery fee, skipped for pickup, and posted once onto the franchise ledger when the order completes. `commissionPaid` only flags the platform fee. Franchise “add payment” accepts any client amount and can be submitted again.

COD remittance does not change these amounts. A verified cash deposit does not make an earning payable or paid, and an earning is not reduced by cash still outstanding. Collection, seller settlement, rider earning, and franchise commission each already have one posting key per order. There is no payout key, so a real payout could be repeated.

Recommended only after approval. Do not change seller earning, platform fee, franchise commission, or rider earning amounts.

- Keep COD cash and earnings as separate liabilities. Remitting cash does not pay an earning. Paying an earning does not clear outstanding COD.
- A payout is a new record: party, amount, source posting, status, and time. It stays pending until an admin confirms it. One key is paid once.
- Seller payable is the sum of unpaid seller-settlement rows. Rider payable is `pendingPayout` not yet moved to `paidPayout`. Franchise payable is posted commission still pending, not an arbitrary payment.
- Do not credit the customer wallet. Do not treat held COD as already-paid earnings.

## Earning payouts (2026-12-11)

A superadmin creates a pending payout against applied seller, rider, or franchise earnings, then confirms it with a unique payment reference. Cancel releases a pending reserve. No bank transfer is started.

Earned, held, payable, reserved, and paid are tracked separately. Online earnings are payable after the order is completed and `paymentStatus` is paid. COD earnings stay held until that order’s collected cash is fully covered by verified deposits, oldest collection first. A payout does not change COD outstanding, earning amounts, fees, commissions, or the customer wallet. Confirming a rider payout moves `pendingPayout` into `paidPayout` once. A franchise ledger row is marked paid only when its posting is fully paid. `POST /api/admin/franchises/:id/payments` no longer writes a payment or a commission.

`GET /api/admin/payouts`, `POST /api/admin/payouts`, `POST /api/admin/payouts/:id/confirm`, and `POST /api/admin/payouts/:id/cancel` are superadmin only. One idempotency key reserves once. Recovery finishes a reserving payout, drops a reserve with no payout, and settles a confirmed payout once.

`node --test --test-concurrency=1 tests/payoutSettlement.test.js`: 6 pass. Authorization, COD hold, franchise partial pay, eight-way create and confirm, crash recovery, and an uncertain payout that blocks another payment until the same row is confirmed.

## Checkout token (2026-12-11)

Guest checkout reached Razorpay, then place-order failed with `checkout_token_required` and the sentence “Payment auto-refund initiated.” twice.

`CheckoutModal.finalizeOrder` passed `checkoutToken` into `buildCheckoutPayload`. That builder in `client/src/context/CartContext.jsx` (the object that ends with `reservationId`, `paymentAttemptId`, `city`, `lat`, `lng`) did not copy `checkoutToken`. The payment payload did, so create-order could prove the hold. `POST /orders` is optional auth. For a guest, `verifyHoldOwnership` then returned `checkout_token_required` (`server/utils/checkoutOwnership.js`). `placeOrder` threw `Inventory reservation invalid (checkout_token_required)` and the catch in `server/controllers/orderController.js` appended the refund sentence that the throw had already included.

The payload now includes `checkoutToken`. The modal keeps the token when the address changes and falls back to the checkout session. `PaymentAttempt.checkoutTokenHash` is the hash proven at create-order. The held reservation stores that Razorpay order id and payment attempt id. Razorpay notes store the reservation id, not the token. A paid attempt with no order, or an open attempt for a different amount, returns 409 and does not open another Razorpay order. The same amount still reuses the open attempt. The refund sentence is added once. A verified payment can complete a hold only when the attempt’s reservation, Razorpay order id, and token hash match. A wrong token is not accepted. COD pricing is unchanged.

`node --test --test-concurrency=1 tests/checkoutToken.test.js`: 4 pass. Missing token refunds once and leaves the hold. Guest COD places once, confirms the hold, and stock stays deducted on the idempotent retry. A linked verified payment places one paid order and does not deduct again. An unresolved paid attempt blocks a new Razorpay order until that attempt is placed.

Browser, guest, PIN 201301, Ajay enterprises, Ink Pot. COD doorstep `ORD-7755EB180` placed, payment pending, reservation confirmed for 5 units. The storefront then showed live tracking for that order. Ink Pot stock is 1995 after that deduction. A later online hold of 4 units dropped it to 1991 and was released back to 1995 because payment was not captured.

Online checkout opened Razorpay Test Mode for `order_UAoQ2sthhmY0TY` (₹230). The reservation and payment attempt share that order id and the same token hash. The hosted checkout is a cross-origin iframe, so the contact and card fields could not be filled, and the payment attempt count stayed 0. `POST /v1/payments` with the Admin test keys returned 401. No online order was created. Fees, commissions, and settlement were not changed. Not deployed.

## Manual Razorpay check (2026-12-11)

Checked the local store database and the Admin Razorpay test account after the reported storefront payment. No new captured payment is present.

The newest Razorpay payment is still `pay_UAnbI2z1I8ruz4` on `order_UAnatlEihrRGJe`, the earlier `checkout_token_required` failure. Its refund job is the existing failed job. The newer test orders `order_UAoQ2sthhmY0TY` (₹230) and `order_UAoGAHYaWCTD5H` (₹275) are still `created` with 0 payment attempts. No paid online order was written. The latest order is still COD `ORD-7755EB180`. Ink Pot stock is 1995 (`stockVersion` 5): one reserve of 5 for that COD order, and the later reserve of 4 was released. No second stock deduction and no new refund job.

The local storefront tab still shows the unpaid Razorpay test checkout and tracking for the COD order. A second verify and a webhook replay were not sent, because there is no new payment id.

`node server.js` listening for the API was started at 10:46 PM, after `orderController.js`, `paymentController.js`, `PaymentAttempt.js`, and `CartContext.jsx` were saved at 9:54 PM. Those files contain the checkout token fix. Not deployed.

## Admin earning payouts (2026-12-11)

Admin Panel → Orders & finance → Earnings payouts. A superadmin picks a seller, rider, or franchise and sees earned, held, payable, reserved, and paid. Partial and full amounts reserve payable earnings only. Confirm asks for the external payment reference and does not start a bank transfer. Cancel is available only on an unpaid pending row. The same idempotency key and the same payment reference do not create a second payout or a second confirmation.

If the external transfer is uncertain, Uncertain flags that pending row. Cancel is removed and another payout for that party stays blocked until the flagged row is confirmed with its bank reference. COD deposits stay on their own screen. Franchise Add payment and the list Payment button now open Earnings payouts. Earlier fee payments stay visible and are not written by that action.

`POST /api/admin/payouts/:id/reconcile` sets the flag. It does not change earning amounts, fees, commissions, COD cash, or the customer wallet.

`node --test --test-concurrency=1 tests/payoutSettlement.test.js`: 6 pass.

Browser on the local admin panel, using a temporary seller with ₹80 payable: reserved ₹30, payable became ₹50, then flagged. Reserve stayed disabled and Cancel was hidden. Confirming reference `BANK-UI-541` moved ₹30 to paid. Reserving the remaining ₹50 and cancelling it restored payable to ₹50 and left paid at ₹30. The history showed the admin name and both timestamps. Franchise rows open the same screen with that franchise selected. COD deposits still shows Pending, Verified, and Rejected. The temporary store, order, payout, and admin login were removed. Not deployed.

## Earnings dashboards (2026-12-12)

Seller, rider, and franchise screens read their own settlement through `GET /api/seller/earnings`, `GET /api/delivery-boy/earnings`, and `GET /api/franchise/earnings`. The party comes from the logged-in user. A query party id is ignored, so each seller, rider, and franchise sees only their own party. A customer, superadmin, or other role receives 401 or 403. The response has earned, held, payable, reserved, and paid, plus payout amount, reference, date, and status. An uncertain payout is labeled Uncertain and has no reference until Admin confirms it. Admin ids, idempotency keys, and payout actions are not included. COD collected cash, deposits, and outstanding stay on the existing cash panel.

The earnings view reloads every 5 seconds, so an admin confirm or cancel shows up without a new payout action on the recipient screen. Fees, commissions, and earning amounts are unchanged.

`node --test --test-concurrency=1 tests/earningStatement.test.js`: 1 pass. It covers all three roles, authorization, a COD hold that stays out of payable, an uncertain payout, confirm, and cancel. Seller wallet stayed 4, rider wallet stayed 2, and `pendingPayout` moved from 80 to 50 only for the confirmed ₹30.

Browser, seller earnings: earned ₹100.00, held ₹20.00, payable ₹80.00, reserved ₹0.00, paid ₹0.00, no payout rows, and no reserve or confirm buttons. COD cash remained a separate panel. The temporary seller, store, and orders were removed. Not deployed.

## Financial settlement verification (2026-12-12)

Checked the existing payout, earning-statement, COD collection, COD remittance, COD report, COD safety, and financial posting tests. 27 passed, one suite at a time. Seller, rider, and franchise partial and full payouts, the earned = held + payable + reserved + paid identity, COD holds, duplicate and concurrent confirms, pending cancellation, crash recovery, authorization, and paise rounding all passed. No fee, commission, or earning formula was changed.

An uncertain payout could be confirmed with a bank reference, but it could not be closed when the transfer was not sent, so the reserve stayed locked and there was no evidence note. `POST /api/admin/payouts/:id/not-sent` now closes only a flagged pending payout when the admin records why it was not sent. The note, admin, and time stay on the payout, the reserve returns once, and a second close is rejected. Confirming a flagged payout with a unique reference is unchanged.

The admin COD report still totals each selected period on its own: collected cash in that window minus deposits verified in that window. It does not carry an opening outstanding into the next period. That cross-period opening and closing balance is not part of the approved report and was left unchanged.

Browser, temporary rider: earned ₹25.00, held ₹0.00, payable ₹25.00, reserved ₹0.00, paid ₹0.00, no payout actions, COD cash separate at ₹0. Leaving Earnings and logging out stopped further earnings requests. Temporary franchise: earned ₹12.00, payable ₹12.00, held, reserved, and paid ₹0.00, no payout actions. Leaving Commission and logging out stopped further earnings requests. Those rows were deleted. Not deployed. Full notes are in `FINANCIAL_SETTLEMENT_VERIFICATION_REPORT.md`.

## COD report across periods (2026-12-12)

The admin COD report now keeps the existing period totals and adds the balance carried from earlier dates. Opening outstanding is collected cash before the report start minus deposits verified before that start. Collected COD and verified deposits stay inside the selected dates. Closing outstanding = opening outstanding + collected COD − verified deposits. The same four figures are on the overall report and on each rider and store row. Pending and rejected deposits do not reduce outstanding. Unpaid COD stays in Pending and is not collected cash. Period outstanding remains collected COD minus verified deposits for that period only, so it is separate from the carried balance.

`node --test --test-concurrency=1 tests/codReport.test.js`: 2 pass. Earnings, fees, commissions, payouts, and wallets were not changed.

Browser, admin Reports: Pending COD ₹275, collected COD ₹0, verified deposits ₹0, period outstanding ₹0, opening outstanding ₹0, closing outstanding ₹0. Rider and store tables show Opening, Collected this period, Verified deposits, and Closing. The temporary admin login was removed. Not deployed.

## Razorpay payment verification (2026-12-12)

This section is the read-only check before the ₹250 refund was recovered. The sentences below that say that refund is still failed describe that moment. The current refund state is in “Razorpay test refund”.

Latest Test Mode payment is `pay_UApWR9rsmDJnUe` on Razorpay order `order_UApWIGRxBypAME`. A read-only fetch shows status captured, amount 50000 paise, method wallet, amount refunded 0, and no refunds. `VerifiedPayment` source is `verify`, amount 50000, and it was used when the order was placed. That record is written only after the payment signature check succeeds.

Exactly one paid order exists: `ORD-8F8A91681`, status placed, payment status paid, mode WALLET, total ₹500, one Fevicol. The payment attempt, Razorpay payment id, Razorpay order id, and order id all point at each other. The reservation is confirmed, not released. The stock ledger has one `hold_reserve` of −1, balance after 499, and Fevicol stock is still 499. No second deduction and no refund job for this payment. `webhookProcessedAt` is not set.

Verify and webhook were not replayed against this payment. `tests/razorpayTestMode.integration.test.js` was not run, because it creates a new Test Mode payment instead of inspecting this one. No code was changed. Not deployed.

Earlier failed refund job `6b1c1f2202653eedeacc3603` for `pay_UAnbI2z1I8ruz4` is still failed after 12 of 12 attempts. Its reason is `Inventory reservation invalid (checkout_token_required)`. Its saved error is the literal text `[object Object]`, so the gateway error text was not stored. `razorpayRefundId` is empty and `gatewayRefundSucceededAt` is empty. A read-only fetch shows that payment is still captured for 25000 paise, amount refunded 0, refund status empty, and the refund list is empty. The refund was not retried and the successful order was not refunded.

## Razorpay refund recovery (2026-12-12)

This section is the recovery code, before the one Test Mode refund. “was not recovered” below is that earlier result. The refund was recovered in the next section.

The refund worker saved Razorpay’s error object with `String(err)`, which is `[object Object]`. That is why `pay_UAnbI2z1I8ruz4` has no gateway code or description. The same failure was retried until 12/12 because every gateway error was treated as retryable. A refund was also marked successful when `amount_refunded` was above zero, even without a processed refund id, and the refund request did not send an amount, so a partial refund could be followed by another charge for the full payment.

Gateway errors now keep the HTTP status, error code, and description, with key material redacted. A 4xx business error is permanent and is not retried. A timeout or 5xx after the refund request is uncertain: the next run reads the refund list before creating another refund. Success is recorded only when Razorpay shows a processed refund id. The request amount is capped at the amount still unrefunded. A superadmin can recover an exhausted job. Recovery first reads the gateway. It does not create a refund itself. `pay_UAnbI2z1I8ruz4` was not recovered and was not retried. `ORD-8F8A91681` was not refunded. Its payment is still paid.

The Razorpay client is already pointed at the Test Mode keys in site settings. No key or host change was required. The old job’s gateway text cannot be reconstructed without calling the refund API, which was not called. Its current gateway state is unchanged: captured, ₹250, no refund.

`node --test --test-concurrency=1 tests/refundRecovery.test.js`: 5 pass. The tests use a fake gateway and `japto_inventory_test`. Fees, commissions, wallets, and inventory were not changed. Not deployed.

## Razorpay test refund (2026-12-12)

The effective Razorpay key in site settings is a Test Mode key. `pay_UAnbI2z1I8ruz4` was captured for 25000 paise on Razorpay order `order_UAnatlEihrRGJe`. That payment has no paid order. The gateway refund list was empty. The successful payment `pay_UApWR9rsmDJnUe` and order `ORD-8F8A91681` were left out of the refund.

A superadmin called `POST /api/admin/refunds/6b1c1f2202653eedeacc3603/recover`. Recovery reopened the exhausted job and did not create a refund. The running refund worker then sent one refund for 25000 paise. Razorpay first returned `rfnd_UB2IemIkJwVhTH` as pending, so the job stayed uncertain and was not marked successful. The next worker run found that same refund processed for 25000 paise and only then marked the job succeeded. No second refund was created. The successful payment is still captured with nothing refunded.

Elkos Liana pen stock stayed 7, Fevicol stock stayed 499, `ORD-8F8A91681` stayed paid, wallet balances stayed 0, and financial postings stayed 0. The temporary superadmin login was removed. Not deployed.

## Admin refund management (2026-12-12)

Orders & finance → Refunds lists the refund jobs already created by checkout and cancellation. Each row shows the order number when one exists, the Razorpay payment id, the refund id, the payment amount, the intended amount, and the processed amount. A succeeded job with a refund id shows the processed amount. A refund id on any other status is shown as pending at the gateway, with a processed amount of zero. The row also shows the reason, status, attempt count, last attempt time, the saved gateway status, code, and description, and the admin name and time when recovery was used.

Search matches payment id, refund id, or order number. Status filters are pending, processing, uncertain, failed, and succeeded. The list is paged. It refreshes every five seconds while the tab is open and stops when another admin tab is opened or the admin logs out.

Recover is shown only to a superadmin, and only for a failed or uncertain job that is exhausted or permanent. It uses the existing OK/Cancel dialog and the existing recovery API. A second click is ignored while that request is in progress. The screen has no control that creates a refund and no control that marks one successful. The processed ₹250 refund (`pay_UAnbI2z1I8ruz4`, `rfnd_UB2IemIkJwVhTH`) appears as succeeded, processed, ₹250 intended and ₹250 processed, with no Recover button. `ORD-8F8A91681` is still paid for ₹500 and was not refunded.

`node --test --test-concurrency=1 tests/refundAdminList.test.js`: 2 pass, on `japto_inventory_test` with a fake gateway. A seller is rejected from the list and from recovery. Recovery in that test records the admin and does not call the refund API. Browser check on `http://localhost:5174`: search returned the ₹250 row, the failed filter was empty, polling stopped after leaving Refunds and after logout, and Recover was not clicked. The temporary superadmin login was removed. Fees, commissions, wallets, inventory, and settlements were not changed. Not deployed.

## Delivery documentation (2026-12-12)

`DELIVERY_MANAGEMENT_IMPLEMENTATION_REPORT.md` and `DELIVERY_MANAGEMENT_FINAL_VERIFICATION_REPORT.md` were written from the existing progress, audit, settlement, and migration notes. No suite was run again and no application code was changed.

Of the original 63 cases, 56 are passed on the recorded tests and browser checks. Seven were not executed because the policy is still unapproved: offer expiry, offer timeout, no-rider SLA, reassignment, delivery-fee change, seller-own franchise change, and wallet credit on cancel. Webhook replay of `pay_UApWR9rsmDJnUe` was not executed and is not passed. The skipped live refund inside `npm run test:it:razorpay` stays skipped. The ₹250 refund `rfnd_UB2IemIkJwVhTH` is the separate Test Mode recovery and was not sent again. Returns, RTO, rider reassignment, and offer timeout are not implemented. Not deployed.

## Return management inspection (2026-12-12)

Inspection only. `RETURN_MANAGEMENT_PLAN.md` records what exists and what is missing for returns. No return flow, refund policy, stock change, fee, commission, or wallet change was added.

A customer can request cancel only before pickup. Delivered and out-for-delivery orders are rejected with no restock and no refund. Pre-pickup cancel restores every line once and, for a paid Razorpay order, enqueues one refund job per payment id. Product has no return eligibility or window. There is no partial quantity, evidence, inspection, return pickup, or return screen. `blocked_pending_return` is unused. Seller settlement, rider earning, and franchise commission are not reversed. COD cash and the wallet are not refunded. The admin Payments refund dropdown writes a label and does not call Razorpay. `ORD-8F8A91681` and `rfnd_UB2IemIkJwVhTH` were not changed. Not deployed.

## Product return settings (2026-12-12)

Approved product rules are in `RETURN_BUSINESS_POLICY.md`. A product can be marked perishable, or given a normal return window of 24 hours, 2 days, 3 days, or 7 days from confirmed delivery. Perishable products cannot have a normal return. Damaged, wrong, or defective complaints stay allowed, but complaint handling was not built. An admin can lock the settings. A seller cannot set or override that lock.

Seller and admin product forms save those fields. The storefront shows the saved rule, or “Return policy not set” when nothing has been saved. New order lines copy the product rule at purchase. The copy is not updated when the product later changes. Products and orders that already existed are not given a rule. Editing another product field does not fill one in. Return requests, refunds, and stock restoration were not added.

`node --test --test-concurrency=1 tests/returnPolicy.test.js`: 2 pass. `node --test src/utils/returnPolicyUi.test.js` from `client/`: 3 pass. Not deployed.

## Return request backend (2026-12-12)

A customer can open a return on a completed order they own. The order stays completed. The request can cover the whole order or selected lines and quantities. Each line needs a reason. Damaged and wrong lines need a photo uploaded on the customer evidence route, and that photo has to belong to the same customer. Eligibility uses the purchased line snapshot: no snapshot is not returnable, a perishable line only accepts damaged, wrong, or defective, and a normal return must still be inside its 24 hour, 2 day, 3 day, or 7 day window from confirmed delivery. Confirmed delivery is the rider OTP time or the recorded delivered time. The request has its own id, idempotency key, and status history. Quantity is reserved atomically, so concurrent requests cannot exceed the purchased quantity. The customer can list and open only their own requests. Stock, refunds, and settlements are not changed.

`node --test --test-concurrency=1 tests/returnRequest.test.js`: 2 pass. Not deployed.

## Return approval (2026-12-12)

The seller who owns the order can list its return requests and approve or reject one that is still requested. The reason is required. A customer, another seller, or a rider cannot approve. The customer who owns the return can dispute a seller approval or rejection. A superadmin then makes the final decision. Each change is one conditional update, so a repeated or concurrent decision does not add a second history row. History stores the actor, role, reason, and time.

Seller rejection is not final. Reserved quantity stays in place until a superadmin finally rejects the dispute. That release runs once for that return. Approval and a final approval do not restore stock and do not create a refund. The order stays completed.

`node --test --test-concurrency=1 tests/returnApproval.test.js`: 2 pass. Not deployed.

## Return logistics (2026-12-12)

An approved return can use Japto pickup, seller pickup, or store drop-off. That choice is stored on its own logistics record. The original delivery stays delivered and is not offered again. The first method wins. Choosing another method is rejected, and repeating the same method does not add a second history row.

Japto pickup can name an approved rider. A second assignment is rejected. The assigned rider confirms handover with the customer’s code. Another rider cannot. The owning seller then confirms the goods arrived. Seller pickup uses the same code with the seller, and does not take a rider. Store drop-off is confirmed by the owning seller with that code. A customer, another seller, or a rider cannot confirm receipt. Each step records the actor and time.

A Japto return can store a pickup charge only when that amount is sent with the method. No rate, payer, or rider pay is calculated. The charge is not copied onto the order. Delivery fees, rider earnings, and franchise commission stay as they were. Receipt does not restock or refund.

`node --test --test-concurrency=1 tests/returnLogistics.test.js`: 3 pass. Not deployed.

## Pending

Prompt 22E is complete. The next task is not started. Return logistics does not restock, refund, or change a delivery fee, rider earning, or franchise commission. Historical orders still have no return snapshot and stay ineligible. DM-010, DM-011, DM-016, and DM-026 are closed. The checkout token fix is loaded. `pay_UApWR9rsmDJnUe` is the captured Test Mode storefront payment and `ORD-8F8A91681` is still paid. The refund for `pay_UAnbI2z1I8ruz4` is processed: job `6b1c1f2202653eedeacc3603` succeeded, refund `rfnd_UB2IemIkJwVhTH`, 25000 paise. It was not refunded again. Webhook replay of the ₹500 payment was not done.

Production indexes were not built and production data was not reconciled. The reconciler throws `REPLICA_SET_REQUIRED` on standalone MongoDB.

Seller delivery fees, franchise commission on seller-own, rider cancel pay, reassignment, offer timeout, reoffer SLA, wallet refunds, and fee changes remain unapproved. Product return settings are approved. A customer can request a return, and an approved return can be collected. Restock and return refunds are not. No return pickup rate, payer, or rider pay was set. See `DELIVERY_BUSINESS_POLICY_DECISIONS.md`. Payouts do not credit a store balance or the customer wallet. 
Cancellation after pickup or `out_for_delivery` is rejected. RTO is not implemented. Pre-pickup cancel still restores stock once and keeps the existing Razorpay refund idempotency key.

Local Mongo here is standalone, so these paths use ordered conditional updates and compensation rather than a multi-document transaction. The HTTP race run showed one consistent winner and no order left both seller-own and rider-accepted.
