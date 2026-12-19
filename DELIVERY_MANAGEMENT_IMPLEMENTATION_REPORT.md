# Delivery management implementation report

Date: 2026-12-12. This report records what was built after the 2026-12-07 audit. It does not replace that audit. Sources are `DELIVERY_PROGRESS.md`, `DELIVERY_MANAGEMENT_AUDIT_REPORT.md`, `FINANCIAL_SETTLEMENT_VERIFICATION_REPORT.md`, `DELIVERY_DATABASE_MIGRATION_PLAN.md`, and `DELIVERY_BUSINESS_POLICY_DECISIONS.md`. No application code was changed for this report, and no test suite was run again.

## How to read a status

| Status | Meaning |
| --- | --- |
| Implemented and tested | The behavior is in the product and a recorded test or browser check covers it. |
| Implemented, not fully verified | The behavior is in the product. The recorded checks do not cover every path named here. |
| Actual gateway verification | A Razorpay Test Mode payment or refund was read or created. This is not a fake-gateway test. |
| Automated test, fake gateway | The suite stubs Razorpay. It does not prove the live gateway. |
| Skipped | The case was present and was not executed. |
| Unapproved policy | The choice is still open. The new rule was not built. |
| Production blocker | The local result is not a production migration or a production deploy. |

The original audit verdict was not production-ready. That verdict is historical. Production is still not deployed. Production indexes were not built.

## DM-001 through DM-035

| ID | Original issue | Status |
| --- | --- | --- |
| DM-001 | Seller Japto, Own, and Customer picked up had no Yes/No dialog | Implemented and tested. Shared Yes/No dialog. No, Escape, and backdrop do not call the API. |
| DM-002 | Repeated Yes could send many updates | Implemented and tested. Yes shows “Please wait…” and a second click is ignored. |
| DM-003 | A status update was followed by a second status-only update | Implemented and tested. The context helper updates local state. The seller confirmation calls the status API once, then reloads. |
| DM-004 | Japto to seller-own left the rider job active | Implemented and tested. Allowed only while the offer is pending. The offer is cancelled, the assignment version increases, the rider is notified, and `delivery:revoked` is sent before the method changes. |
| DM-005 | Seller could complete a Japto order, or pickup while a rider was assigned | Implemented and tested. Japto completion is the assigned rider’s OTP. Pickup confirmation is refused while a rider assignment is active. |
| DM-006 | Method change stayed open after the rider accepted | Implemented and tested. After acceptance, arrival, pickup, transit, or a terminal order the change returns 409. Seller-own can return to Japto only before `out_for_delivery`. |
| DM-007 | Two riders could accept the same job | Implemented and tested. One conditional update. The other rider and a stale version get 409. |
| DM-008 | Cancel left the rider job in place | Implemented and tested. Pre-pickup cancel revokes the offer or assignment, writes one notice, and emits `delivery:revoked`. |
| DM-009 | Order status could be changed without auth | Implemented and tested. Store owner or superadmin, and the store must be owned. |
| DM-010 | Public tracking returned the OTP | Implemented and tested. Tracking omits the OTP, customer name, phone, address, items, payment mode, payment ids, and view token. |
| DM-011 | OTP completion had no auth | Implemented and tested. Driver or superadmin only. A different rider is rejected. The assigned rider needs the order OTP. |
| DM-012 | Pickup orders were offered to riders | Implemented and tested. Pickup creates no delivery at place time. A leftover pickup job is cancelled on accept. |
| DM-013 | Seller-own could still be offered, and leaving Japto left a stale job | Implemented and tested. Seller-own is not offered. Leaving Japto cancels the open job. Listing available jobs cancels offers that are no longer allowed. |
| DM-014 | Rider status could skip or rewind | Implemented and tested. One step at a time. A location ping does not change status. |
| DM-015 | Socket rooms did not match, and joins were open | Implemented and tested. Rooms are `order_${orderId}`, `store_${storeId}`, `user_${userId}`, `riders`, and `admins`. Joins are authorized. |
| DM-016 | Any rider could reject another rider’s job | Implemented and tested. Only the assigned rider can reject. |
| DM-017 | Rider earnings could be added more than once | Implemented and tested. Key `rider-earning:${deliveryId}`. A pending row is applied once on recovery. |
| DM-018 | Franchise commission and seller settlement could post twice | Implemented and tested. One franchise key and one seller-settlement key per order. |
| DM-019 | Delivery fee was not recomputed when the method changed | Not implemented. Unapproved. The checkout fee stays as stored. Method-lock tests observed that fee unchanged. No new fee rule was added. |
| DM-020 | COD had no collector, and completion could mark cash paid | Implemented and tested. Completion alone does not mark COD paid. Cash is recorded only when the approved collector confirms, once per order. |
| DM-021 | Both method buttons stayed enabled after a choice | Implemented and tested. The chosen method stays highlighted. Change is shown only while a switch is still allowed. |
| DM-022 | Seller, rider, customer, and admin views could stay stale | Implemented and tested for refetch, room join, and stale version rejection. Two seller browser tabs were not opened together. Parallel HTTP sessions were tested. |
| DM-023 | Pickup and Japto shared one complete button | Implemented and tested. Home delivery offers Japto or Own. Pickup offers Mark ready, then Customer picked up. The seller cannot change `orderType`. Pickup is rejected when `pickupAvailable` is false. |
| DM-024 | Pickup of a cancelled assignment was allowed | Implemented and tested. Returns 409. |
| DM-025 | OTP could complete a cancelled order | Implemented and tested. Returns 409 and does not mark the order completed. |
| DM-026 | Location updates were public and could create a delivery | Implemented and tested. Only the assigned rider on an active assignment. Status stays unchanged. |
| DM-027 | The order list was public | Implemented and tested. Customers, sellers, and admins are scoped. Guests use a one-time view token. |
| DM-028 | Rider offers never expired | Not implemented. Unapproved. An offer stays until accept, leave-Japto, or cancel. |
| DM-029 | Riders were not notified on cancel | Implemented and tested. One notice per `meta.dedupeKey`. A repeat does not write a second notice or restock again. |
| DM-030 | Delivery method history was overwritten | Implemented and tested. `fulfillmentHistory` is stored. Repeating the same choice does not add another row. A missing row can be restored by the replica-set reconciler. There is no separate history screen. |
| DM-031 | Accept forced the order back to `accepted` | Implemented and tested. Accept sets `accepted` only from `placed`. Ready or packing is not rewound. Completion is only from the allowed step for that method. |
| DM-032 | Cancel did not credit the customer wallet | Not implemented. Unapproved. Cancel still does not credit the wallet. |
| DM-033 | Seller-own kept the home-delivery fee and franchise share | Not implemented as a new rule. Unapproved. Stored fee and stored franchise amount stay as they were at checkout. |
| DM-034 | The confirm dialog was local to Admin and used OK/Cancel only | Implemented and tested. Seller uses Yes/No on the shared dialog, including the warning that a pending rider offer will be cancelled. Admin confirmations stay OK/Cancel on that shell. |
| DM-035 | Anyone could join order and rider socket rooms | Implemented and tested. The same join checks as DM-015. A guest needs a valid view token for an order room. |

`DELIVERY_BUSINESS_POLICY_DECISIONS.md` section 7 still says no COD collector is approved and cash stays pending. That section is the note from before collection was added. Collection and remittance were implemented afterward. The other nine policy items in that file are still unapproved.

## Delivery method exclusivity

A home order starts with no method selected. That is not Japto. Pickup locks to pickup and gets no rider job. A Japto delivery is created only after the seller confirms Japto and the order is `ready_for_pickup`. The same delivery row is reused if Japto is confirmed again. One active method is stored, with a lock and an epoch. Legacy `japto` rows that were never explicitly confirmed are not given a new automatic offer.

Switching Japto to seller-own is only while the offer is still pending. After the rider accepts, the seller cannot switch. Seller-own can return to Japto only before the seller marks it out for delivery. Eight parallel method requests left one method and a matching delivery row.

## Rider assignment, tracking, OTP, and authorization

Accept is one conditional update. A stale assignment version loses. If the order is no longer Japto, a winning accept is cancelled. Reject is limited to the assigned rider and offers that same row again. There is no admin reassignment and no offer timer.

Tracking does not return the OTP or customer payment data. OTP completion, location, and reject require the assigned rider. Status moves one step at a time. Live events use the order id, not the order number. Views refetch on assignment, revoke, status, and completion, and about every 20 seconds. Reconnect joins the authorized rooms again.

## Inventory and cancellation

Pre-pickup cancel revokes the rider job, restores stock once, and keeps the existing Razorpay refund idempotency key. A repeated cancel does not restock again. Cancel during accept leaves one cancelled job and one notice. Cancel during pickup restores stock once. Cancel after pickup, or while the order is `out_for_delivery`, returns 409. Stock is not restored and a refund is not queued. Returns and RTO are not implemented. The inventory regression suite remained passing. It does not by itself prove delivery exclusivity.

## COD collection, remittance, and outstanding

Japto cash is confirmed by the assigned rider. Seller delivery and customer pickup cash are confirmed by the owning store. The dialog shows the server total. No, a wrong OTP, or a failed request leaves the order unpaid. Online-paid orders are refused. One `cod-collection:${orderId}` posting is applied. Eight parallel confirms still leave one posting.

A collector can submit a partial or full deposit. It stays pending until a superadmin verifies or rejects it. Pending and rejected deposits do not reduce outstanding. One verification moves the reserve once. A deposit cannot exceed outstanding minus pending deposits.

The admin report keeps period totals and adds the balance carried from earlier dates. Opening outstanding is collected cash before the report start minus deposits verified before that start. Closing outstanding = opening + collected in the period − verified deposits in the period. Period outstanding is only the amounts inside the selected dates. Unpaid COD stays in Pending and is not collected cash. Seller earnings, platform fees, franchise commission, and rider earnings are separate fields.

The first COD report run recorded 1 pass. The later cross-period run recorded 2 pass. The 2-pass result is the current recorded result for that file. The earlier 1-pass result is the run before that case existed.

## Seller, rider, and franchise settlements

Seller earning remains item total minus the platform fee. The delivery fee is not added to it. Rider earning is posted once from the delivery charge, or ₹30 when that charge is missing, and only after a valid OTP. Franchise commission is the amount stored at checkout, posted once, and skipped for pickup. Seller-own does not clear a franchise amount that was already stored.

A superadmin reserves a payout against payable earnings, then confirms it with a unique reference. Cancel releases a pending reserve. No bank transfer is started. COD earnings stay held until that order’s collected cash is covered by verified deposits. Confirming a rider payout moves `pendingPayout` into `paidPayout` once. An uncertain payout can be confirmed with a reference or closed with `POST /api/admin/payouts/:id/not-sent`. That close needs a note, stores the admin and the time, releases the reserve once, and rejects a second close. Payouts do not credit a store balance or the customer wallet.

`FINANCIAL_SETTLEMENT_VERIFICATION_REPORT.md` records 27 pass across payout, earning statement, remittance, report, collection, safety, and posting tests, with the report file at 1 pass. The later report run is 2 pass. Do not add those two report runs together.

## Earnings dashboards and admin payouts

Seller, rider, and franchise screens show earned, held, payable, reserved, and paid for the logged-in party only. A query party id is ignored. The view reloads every 5 seconds and those requests stopped after the screen was left and after logout. Admin ids and payout actions are not on the recipient screen. COD cash stays on its own panel.

Admin → Orders & finance → Earnings payouts reserves, confirms, cancels, and flags uncertain payouts. Franchise “add payment” opens that screen and does not write an arbitrary payment. COD deposits are a separate admin screen with Pending, Verified, and Rejected filters.

## Razorpay ₹500 checkout

Actual gateway verification, read-only. Payment `pay_UApWR9rsmDJnUe`, Razorpay order `order_UApWIGRxBypAME`, captured for 50000 paise, method wallet, amount refunded 0, no refunds. `VerifiedPayment` source is `verify`. Order `ORD-8F8A91681` is placed, paid, WALLET, ₹500, one Fevicol. Fevicol stock stayed 499 after one reserve. `webhookProcessedAt` is not set.

Verify was not replayed. Webhook replay was not executed against this payment. That replay is not passed. The Razorpay integration suite was not run for this payment, because that suite creates a new Test Mode payment.

## Razorpay ₹250 refund

Actual gateway verification. Payment `pay_UAnbI2z1I8ruz4` was a captured Test Mode payment with no paid order. Job `6b1c1f2202653eedeacc3603` had failed 12 of 12 with the stored text `[object Object]`. A superadmin recovery reopened the job and did not create a refund. The worker sent one refund of 25000 paise. Razorpay first returned `rfnd_UB2IemIkJwVhTH` as pending, so the job stayed uncertain. The next worker run found that same refund processed and only then marked the job succeeded. No second refund was created. `ORD-8F8A91681` stayed paid. Elkos Liana pen stock stayed 7. Fevicol stock stayed 499.

Paragraphs in `DELIVERY_PROGRESS.md` under the payment-verification and refund-recovery headings that still say this job is failed are the notes from before that recovery. They were kept. They are not the current state.

Automated tests of the same rules use a fake gateway: `tests/refundRecovery.test.js`, 5 pass. They do not replace the one real refund above.

## Admin refund management

Orders & finance → Refunds lists jobs already created by checkout and cancellation. It shows the order number when one exists, payment id, refund id, payment amount, intended amount, processed amount, reason, status, attempts, last attempt time, the saved gateway error, and the admin recovery record. A succeeded job with a refund id shows the processed amount. Any other status with a refund id is pending at the gateway, with a processed amount of zero.

Search, status filters, and pagination are on the list. It refreshes every five seconds while the tab is open and stops when the tab is left or the admin logs out. Recover is only for a superadmin, and only for an exhausted failed or uncertain job. It uses the existing confirmation dialog and the existing recovery API. A second click is ignored while the request runs. The screen cannot create a refund and cannot mark one successful.

`tests/refundAdminList.test.js`: 2 pass, fake gateway, isolated database. A seller is rejected from the list and from recovery. The browser showed the processed ₹250 row, search, an empty failed filter, and polling that stopped. Recover was not clicked in the browser. The real ₹250 recovery had already been done through the API, before this screen existed.

## Database consistency, migration, and rollback

Required unique indexes are specified for delivery `orderId`, order idempotency and Razorpay ids, rider cancellation notices, inventory ledger keys, refund jobs, and financial postings. `verifyDeliveryIndexes()` and `reconcileDeliveryConsistency()` were tested on replica set `japto-delivery-test`, port 27117: 9 pass. A crashed transaction rolls back. A stale offer, a pre-pickup assignment left after cancel, a missing history row, and a pending financial posting are repaired inside a transaction. The reconciler throws `REPLICA_SET_REQUIRED` on standalone MongoDB and does not write a non-transaction fallback.

`node scripts/diagnoseDelivery.js` only reads. Its tests include a script with no write calls. It was not run against production.

Production was not migrated. Do not run index builds or reconciliation until there is a backup and an explicit approval. If a new unique index fails, drop only that new index and resolve duplicate groups manually. Do not drop the existing unique delivery `orderId` index. Reconciliation is forward. Restoring the backup is the rollback. Do not delete financial, refund, or ledger rows to undo a run. The full steps are in `DELIVERY_DATABASE_MIGRATION_PLAN.md`.

The local application database is standalone. Checkout, accept, and cancel keep using single-document conditional updates there. Those updates are not a substitute for the reconciler.

## Unapproved policies

These were not implemented:

- Seller delivery fee ownership, including crediting the fee to the seller.
- A different franchise commission for seller-own.
- Rider pay on cancel or rejection.
- Post-acceptance reassignment.
- Offer timeout.
- Automatic reoffer SLA.
- Wallet credit on cancel.
- Recalculating the delivery fee after checkout.
- Returns and RTO.

## Production blockers

- Not deployed.
- Production indexes were not built and production data was not reconciled.
- The reconciler cannot run on the standalone local MongoDB.
- Webhook replay of `pay_UApWR9rsmDJnUe` was not executed and is not passed.
- The automated Razorpay suite still has one skipped live-refund case. The API cannot create a captured card payment. The separate ₹250 recovery was one existing Test Mode payment, not that skipped case.
- Returns, RTO, rider reassignment, and offer timeout are not implemented.
