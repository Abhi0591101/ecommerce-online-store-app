# Return management plan

Date: 2026-12-12. Inspection only. No return flow was added, and no refund, fee, commission, wallet, stock, or database record was changed.

Sources: `server/models/Order.js`, `server/models/Product.js`, `server/models/RefundJob.js`, `server/models/FinancialPosting.js`, `server/models/Complaint.js`, `server/utils/orderCancelService.js`, `server/utils/fulfillmentExclusive.js`, `server/utils/inventory.js`, `server/utils/refundService.js`, `server/utils/financialPosting.js`, `server/controllers/customerController.js`, `server/controllers/orderController.js`, `server/controllers/adminController.js`, `client/src/components/MyOrdersModal.jsx`, `client/src/pages/AdminPanel.jsx`, and `DELIVERY_BUSINESS_POLICY_DECISIONS.md` section 10.

## Current boundary

Cancel is allowed only before pickup, from `placed`, `accepted`, `packing`, or `ready_for_pickup`. `out_for_delivery`, a delivery already `picked_up` or later, and a `completed` order are rejected. The message is “Cancellation after pickup is not available. No return policy is approved.” Stock is not restored and a Razorpay refund is not queued on that rejection. Delivered orders cannot be reopened.

That pre-pickup cancel is not a return. It restores every line, and for a paid Razorpay order it enqueues one refund job keyed by `refund:${paymentId}`. A completed order has already posted seller settlement, and a Japto completion has already posted the rider earning and franchise commission.

`ORD-8F8A91681` stays paid. The processed ₹250 refund `rfnd_UB2IemIkJwVhTH` stays as it is. This plan does not refund either payment.

## Feature findings

### Product-level return eligibility and return windows

Existing: `Product` has name, category, price, photos, and approval. It has no return flag, no return window, and no perishable or restockable marker. An order line copies product id, name, unit, quantity, and prices. It does not copy a return rule.

Missing: eligibility by product, a window measured from delivery, and a stored copy of that rule on the order line so a later catalog edit cannot change a completed order.

Files: `server/models/Product.js`, `server/models/Order.js`.

Risk: a window read from the live catalog would disagree with the product the customer bought. Grocery items may be ineligible, and that choice is not in the data.

Policy required: which products can be returned, how many hours or days after delivery, and whether the seller or the platform sets the rule.

### Customer return requests for delivered orders

Existing: a customer can request cancel only while the order is not completed, cancelled, rejected, or out for delivery. That writes `cancellationRequest` and waits for an admin. My Orders shows “Request cancel” and hides it after delivery. There is no return request.

Missing: a request that starts from `completed`, with its own status. Complaints can name an order, but a complaint does not hold quantity, stock, or money.

Files: `server/controllers/customerController.js` (`requestCancel`), `server/routes/customerRoutes.js`, `client/src/components/MyOrdersModal.jsx`, `server/models/Complaint.js`.

Risk: reusing cancel on a delivered order would hit the 409, or, if that guard were removed, would restock and refund the whole order.

Policy required: who may open a return, and whether it is allowed only after `completed`.

### Full and partial item returns

Existing: cancel restores every line on the order. The refund job, when created without an amount, asks the gateway for the remaining captured amount. One job exists per payment id.

Missing: a return of one line, or of part of a line, with its own amount. A second refund for the same payment cannot be enqueued while the first job’s key is `refund:${paymentId}`.

Files: `server/utils/inventory.js` (`releaseOrderStock`), `server/utils/refundService.js` (`enqueueRefund`).

Risk: a partial return that calls the current restore would put the whole quantity back. A partial refund that reuses the current key would be ignored or would try the remaining full balance.

Policy required: whether partial lines are allowed, and how the refund amount is calculated from unit price, discount, GST, and delivery fee.

### Return quantity validation

Existing: order lines require a quantity of at least 1. Stock restore uses that full quantity and the key `order_restore:${orderId}:${productId}`, so the same line cannot be restored twice.

Missing: a check that the requested quantity is at least 1 and no greater than the delivered quantity minus quantities already accepted on other returns.

Files: `server/models/Order.js`, `server/utils/inventory.js`.

Risk: without a separate returned-quantity total, two requests could each ask for the full line.

Policy required: whether a line can be split across more than one request.

### Return reasons and supporting evidence

Existing: cancel requires a text reason. Admin can store `adminNote`. Complaints store a subject and message. Product photos exist on the catalog, not on a return.

Missing: a return reason list, customer photos, and a place to keep them with the request. There is no file field on a return because there is no return record.

Files: `server/controllers/customerController.js`, `server/models/Complaint.js`, `server/models/Product.js`.

Risk: a free-text complaint is not proof that the item came back.

Policy required: which reasons are allowed, whether a photo is required, and who can see the photo.

### Seller and admin approval or rejection

Existing: admin approves or rejects a cancellation request. Approval calls `cancelWithFulfillment`. Seller and admin can also set status to cancelled or rejected through the order status update, which uses the same pre-pickup cancel. A delivered order cannot be moved backward. The seller is not a return approver.

Missing: seller approval, admin override, and a rejection that leaves the delivered order completed and unpaid items untouched.

Files: `server/controllers/adminController.js` (`updateOrderAdmin`), `server/controllers/orderController.js` (status update).

Risk: the Payments tab “Set refund” control writes `refundStatus` on the order without calling Razorpay. That must not become the way a return is marked refunded.

Policy required: seller first or admin only, what rejection does to the goods, and whether the customer can ask again.

### Return pickup and customer drop-off

Existing: Japto, seller-own, and customer pickup are fulfillment methods for the original order. After the rider has picked up, that assignment is not cancelled and is not turned into a return trip. Offer timeout and reassignment are not implemented.

Missing: a return pickup, a drop-off at the store, a rider assignment for the way back, and a status for “waiting for the item.”

Files: `server/utils/fulfillmentExclusive.js`, `server/models/Delivery.js`.

Risk: reusing the original delivery row would revive a delivered job or cancel a completed trip. A new trip needs its own assignment and must not create a second earning for the original delivery.

Policy required: who collects the item, whether the customer brings it back, and whether a return trip is paid.

### Inspection and condition

Existing: nothing records that a returned unit was received, or whether it is resaleable. `inventoryRestoreStatus` includes `blocked_pending_return`, and `markInventoryBlockedPendingReturn` exists, but no caller uses it. Post-pickup cancel returns 409 before that helper can run.

Missing: receipt, inspector, condition, and a decision that stock and refund wait for that result.

Files: `server/utils/orderCancelService.js`, `server/models/Order.js`.

Risk: restocking on request, before the item is in hand, would increase stock for goods still with the customer.

Policy required: who inspects, which conditions are restockable, and whether a rejected condition still earns a refund.

### Stock restoration

Existing: pre-pickup cancel claims `inventoryRestoreStatus` from `none` or `pending` to `pending`, restores every line through the inventory ledger, then marks `restored`. A crash leaves `pending`, and `reconcilePendingInventoryRestores` retries only cancelled or rejected orders. The ledger key stops a second restore of the same line. The replica-set reconciler does not apply pending stock rows and does not invent a return.

Missing: restock of a received, approved quantity only. No path adds stock for a completed order.

Files: `server/utils/inventory.js`, `server/utils/orderCancelService.js`, `server/utils/deliveryConsistency.js`.

Risk: calling `releaseOrderStock` for a return would use the cancel key and could block a later partial line, or restore units that were not received. Damaged units must not share that key.

Policy required: restock only after physical receipt, and only for conditions named as restockable.

### Damaged or non-restockable products

Existing: no condition field and no write-off stock reason for a customer return. Cancel uses `order_cancel_restore`.

Missing: a received-but-not-sellable outcome that does not increase `stockQuantity`.

Files: `server/utils/inventory.js`.

Risk: treating “damaged” as a normal restore puts unsaleable stock back on the shelf.

Policy required: refund or no refund when the item cannot be resold, and who bears that cost.

### Online payment refunds

Existing: a paid order with `razorpayPaymentId` gets one `RefundJob` on pre-pickup cancel. The worker lists gateway refunds first, caps the amount at the unrefunded balance, and marks success only when a refund id is `processed`. A pending gateway refund does not create another refund. Exhausted failed jobs can be recovered by a superadmin, who does not mark success by hand. The admin Refunds screen lists those jobs and does not create one. A paid order with no Razorpay id is only marked `refundStatus: requested`.

Missing: a return-sized refund, a second refund when a cancel refund already used `refund:${paymentId}`, and any link from a return line to a job. Wallet credit on cancel is not implemented.

Files: `server/utils/refundService.js`, `server/models/RefundJob.js`, `server/controllers/refundController.js`, `client/src/components/AdminRefundJobs.jsx`.

Risk: enqueueing the full remaining balance for a one-item return would refund the whole payment, including the ₹500 order if that payment were selected. The Payments dropdown can say `processed` without a gateway refund.

Policy required: the refund amount for a partial return, whether the delivery fee is refunded, and that wallet credit stays out until its own policy is approved.

### COD refund handling

Existing: COD stays unpaid until the approved collector confirms. A verified deposit reduces that collector’s outstanding cash. It does not pay the customer. Cancel of unpaid COD does not refund cash that was never collected. There is no cash-out or wallet credit for a collected COD order that is later returned.

Files: `server/utils/codCollection.js`, `server/utils/codRemittance.js`, `DELIVERY_BUSINESS_POLICY_DECISIONS.md` section 8.

Risk: marking the order refunded without returning cash would clear a liability the collector still holds, or the opposite, would pay the customer twice if both wallet and a manual cash refund were used.

Policy required: how a collected COD return is paid back, and whether the collector’s outstanding cash changes.

### Seller settlement and paid payouts

Existing: completion posts `seller-settlement:${orderId}` for the stored `sellerEarning`. A superadmin can reserve and confirm a payout against payable earnings. Confirm and cancel do not change the earning amount. There is no reversal kind. A paid payout is not pulled back. `POST /api/admin/payouts/:id/not-sent` only closes a flagged payout that was never sent.

Missing: a reduction of a posted settlement when some lines are returned, and a way to recover an amount already paid out.

Files: `server/utils/financialPosting.js`, `server/utils/payoutSettlement.js`, `server/models/FinancialPosting.js`, `server/models/EarningPayout.js`.

Risk: editing `sellerEarning` on the order would change reports for a sale that already happened. Subtracting from a later payout without a posting can be done twice.

Policy required: whether the seller earning is reduced by the returned lines, and what happens when that earning is already paid.

### Rider earnings, franchise commission, and delivery fee

Existing: the rider earning posts once on OTP completion. Franchise commission posts the amount stored at checkout, once, and pickup stores zero. The delivery fee is frozen for the life of the order. Cancel after delivery does not reverse these. Rider pay for a cancel or a return trip is not approved.

Missing: any clawback or return-trip earning.

Files: `server/utils/financialPosting.js`, `DELIVERY_BUSINESS_POLICY_DECISIONS.md` sections 2, 3, and 9.

Risk: reversing the original rider earning because the customer returned an item would unpaid a completed delivery. Paying the return trip with the same `rider-earning:${deliveryId}` key would pay nothing extra, or would be blocked as a duplicate.

Policy required: whether the original delivery fee, rider earning, and franchise commission stay, and whether a return trip has its own fee.

### Duplicate return, duplicate refund, and excess quantity

Existing: one refund job per payment id, one stock-restore key per order line, one seller settlement, one rider earning, and one franchise commission per order. A repeated cancel does not restock again. The refund worker will not create a second gateway refund while one is pending or already processed for the target amount.

Missing: the same guarantees for more than one return, or for a quantity smaller than the line.

Files: `server/utils/refundService.js`, `server/utils/inventory.js`, `server/models/FinancialPosting.js`.

Risk: a new return flow that does not use a unique key per return line can restock or refund twice. A flow that reuses the cancel key cannot represent a second partial quantity.

Policy required: one open request per line or several, and the key that makes a retry safe.

### Authorization, status history, and crash recovery

Existing: customer cancel requests are limited to that customer’s orders. Seller status updates require the store owner or a superadmin. Refund list and recovery require a superadmin. Cancel writes a short `cancellationRequest` status, not a full history. Inventory restore has `pending` and a reconciler for cancelled orders. Refund jobs have attempt, lease, and recovery fields. Financial postings have `pending` and are applied once. There is no return status history.

Missing: roles for creating, approving, receiving, and restocking a return, and a crash path that does not depend on the order already being cancelled.

Files: `server/routes/customerRoutes.js`, `server/routes/orderRoutes.js`, `server/routes/adminRoutes.js`, `server/utils/orderCancelService.js`, `server/utils/refundService.js`.

Risk: a return restored by the cancel reconciler would run only after the order is cancelled, which is the wrong state for a delivered return. A crash between receipt and restock needs its own pending record.

Policy required: which role may approve, reject, receive, and restock.

### Customer, seller, and admin screens

Existing: My Orders lists, tracks, and requests cancel before delivery. Seller orders confirm fulfillment and COD collection. Admin orders approve cancellation. Admin Payments can set a refund label. Admin Refunds lists gateway jobs. Admin complaints are a message thread. None of these is a return screen.

Missing: customer request and status, seller inspection, and admin override, each using the existing confirmation dialog if a later build adds actions.

Files: `client/src/components/MyOrdersModal.jsx`, `client/src/pages/SellerPanel.jsx`, `client/src/pages/AdminPanel.jsx`, `client/src/components/AdminRefundJobs.jsx`.

Risk: building the screens before the stock and refund rules would let a button call cancel or the refund dropdown.

Policy required: what each role is allowed to see and do. No screen should be added until those rules exist.

## Recommended sequence

Do not start this sequence until the policy items above are approved. No step below is authorized by this inspection.

1. Write the approved rules for eligibility, window, partial quantity, reasons, evidence, who approves, pickup or drop-off, inspection conditions, restock, damaged goods, refund amount, COD, wallet, seller clawback, rider and franchise amounts, and return-trip pay.
2. Add a return record that is not an order cancel, with status history and one idempotency key per return.
3. Validate quantity against the delivered line and against returns already accepted.
4. Let the seller or admin approve or reject without changing stock or payment.
5. Record pickup or drop-off, then inspection. Restock only after receipt, and only for a restockable condition, through the existing ledger with a new key. Do not call `releaseOrderStock` for the whole order.
6. For an approved online amount, enqueue the existing refund worker with an explicit paise amount capped at the gateway remainder, and a new idempotency key. Do not mark the refund successful in the admin Payments dropdown. Do not refund `pay_UApWR9rsmDJnUe` or send another refund for `pay_UAnbI2z1I8ruz4`.
7. Add COD and wallet outcomes only if those policies are approved. Until then, leave collected COD and the wallet debit unchanged.
8. Adjust seller, rider, and franchise amounts with new posting keys. Do not rewrite a posted settlement or a confirmed payout in place.
9. Add customer, seller, and admin screens only after those API rules exist. Reuse the current confirmation dialog, and do not add a control that creates an arbitrary refund.

## What this inspection did not change

Application code, UI, database records, fees, commissions, wallets, stock, and the two Test Mode payments were left as they are. Previous tests were not run again. Nothing was deployed.
