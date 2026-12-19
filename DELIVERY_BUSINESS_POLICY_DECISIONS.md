# Delivery business policy decisions

These items are not approved. This document records current behaviour and the choices still open. No new policy is implemented here.

Amounts already stored on an order stay as they were at checkout. A later fulfillment change does not reprice the customer.

## 1. Seller delivery fee

**Existing behaviour.** Home delivery is quoted before the seller chooses Japto or seller-own. Pickup is quoted at ₹0. The fee comes from the PIN rule, then the city rule, then the store base fee, and it is ₹0 when the cart reaches the free-delivery threshold. `sellerEarning` is item total minus platform commission. The delivery fee is not added to the seller earning. After checkout, switching to seller-own leaves `deliveryFee` unchanged.

**Risk.** The customer pays a Japto-priced fee even when the seller delivers. The seller is not credited that fee. The platform keeps it only because nothing else posts it.

**Options.**

- Keep the quoted home-delivery fee on every home order, including seller-own.
- Charge ₹0 when the seller will deliver, which requires the method to be known before payment.
- Credit the delivery fee, or part of it, to the seller when the method is seller-own.

**Recommendation.** Keep the fee already charged. Do not move it to the seller and do not reduce the paid total until finance approves a rule. If seller-own should be cheaper, the customer must choose that before payment.

**Financial impact.** No change to collected fees, seller earnings, or refunds until a rule is approved. A later credit to the seller would be a new cost. A later fee cut would require a refund of the difference.

**Required changes if approved.** Quote and `placeOrder` would need the method before payment. Settlement would need a new seller-fee field. Existing orders would stay on the stored `deliveryFee`.

## 2. Franchise commission

**Existing behaviour.** Pickup stores commission at 0. A home order stores `round(deliveryFee × percent / 100)` for the franchise that owns the PIN. The percent is the franchise rate, or the platform default (5 when unset). Completion posts that stored amount once. Seller-own does not clear it, because the amount was stored before the method was chosen.

**Risk.** A franchise can earn a share of a fee for a delivery the seller performed. Pickup correctly earns nothing. Posting twice is already blocked.

**Options.**

- Keep the stored percent of `deliveryFee` for every home order.
- Store 0 when the seller delivers or the customer picks up.
- Use a different percent for seller-own.

**Recommendation.** Keep amounts already stored and already posted. Do not zero them after the fact. A future rule should set the amount at checkout, not at completion.

**Financial impact.** No new ledger entries and no reversal of posted commission. Zeroing future seller-own orders would reduce franchise earnings by the current percent of the delivery fee.

**Required changes if approved.** `attachFranchiseCommissionToOrder` would need the final method. Completion would still post the stored amount once. Posted rows would not be deleted.

## 3. Rider cancellation compensation

**Existing behaviour.** A pre-pickup cancel revokes the offer or assignment, bumps `assignmentVersion`, and writes one cancellation notice. It does not pay the rider. Earnings are posted only after OTP completion, from `deliveryCharge` or ₹30 when the charge is missing. The assigned rider can reject their own job; the same delivery is offered again and no compensation is written. Cancel after pickup is rejected.

**Risk.** A rider who reached the store and is then cancelled is unpaid. Paying them without a rate would invent a payout. The ₹30 fallback is only for a completed delivery with no charge.

**Options.**

- No compensation for cancel or rejection.
- A fixed fee after the rider has accepted or reached the store.
- A share of the delivery fee, only when the cancel is after acceptance.

**Recommendation.** Pay nothing for cancel or rejection until a rate and a trigger status are approved. Do not reuse the completion earning as a cancel fee.

**Financial impact.** None today. An approved fee would increase rider payout and would need its own idempotency key so a retry cannot pay it twice.

**Required changes if approved.** A new posting kind, a status gate, and a unique key per delivery version. Pre-pickup cancel would call it once. Rejection would not pay unless the rule says so.

## 4. Post-acceptance reassignment

**Existing behaviour.** After a rider accepts, the seller cannot switch the method. The same block applies through arrival, pickup, transit, and completion. The assigned rider can reject their own job, which clears the driver and offers the same row again. No other rider can reject it. There is no admin reassignment and no paid handoff.

**Risk.** A stuck rider cannot be replaced by the seller. Forcing a switch would leave two active methods or a rider holding a cancelled job without a rule for pay.

**Options.**

- Keep the hard block.
- Allow an authorised reassignment only before pickup, with the current rider notified and the version bumped.
- Allow it after pickup only as part of a return, which is not approved.

**Recommendation.** Keep the block. A reassignment workflow needs its own approval, including whether the first rider is paid.

**Financial impact.** None while the block stays. A reassignment fee would be a new rider posting and must not also pay completion earnings.

**Required changes if approved.** A separate reassignment action, not the seller method switch. It would revoke the current assignment, notify that rider, and offer again. It would stop at pickup.

## 5. Offer timeout

**Existing behaviour.** An offer stays `offered` until a rider accepts, the seller leaves Japto, or the order is cancelled. No timer expires it. The server intervals do not scan offers.

**Risk.** A ready order can sit unseen. Auto-expiring it would hide the order or switch the method without a rule for who delivers next.

**Options.**

- Leave offers open.
- Expire the offer after an approved number of minutes and notify the seller.
- Expire it and switch to seller-own. That changes who delivers and is a separate decision.

**Recommendation.** Do not expire offers until the minutes and the next step are approved. Do not switch the method on timeout.

**Financial impact.** None. A timeout that changes the method must not change the fee the customer already paid.

**Required changes if approved.** A worker, an expiry field on the delivery, and a seller notification. It would not cancel the order or refund it.

## 6. Automatic reoffer SLA

**Existing behaviour.** Any approved rider can see an open offer. There is no distance or franchise match. When the assigned rider rejects, the same delivery returns to `offered` immediately. There is no second SLA and no limit on how many riders may reject it.

**Risk.** Immediate reoffer is only the assigned rider’s own rejection. A timeout reoffer is not defined, so adding one could reoffer a job the seller has already taken over.

**Options.**

- Keep immediate reoffer only after that rider rejects.
- After an approved SLA, reoffer once to riders, then tell the seller.
- Stop reoffering after a set number of rejections and leave the order with the seller.

**Recommendation.** Keep the current reject-and-reoffer. Do not add an automatic SLA reoffer until the wait, the retry count, and the seller handoff are approved.

**Financial impact.** None. Reoffer must not create a second delivery row or a second earning.

**Required changes if approved.** The same delivery row, a higher `assignmentVersion`, and a stop when the order is no longer explicit Japto.

## 7. COD collector

**Existing behaviour.** No collector is approved for Japto, seller delivery, or pickup. Completion does not mark COD paid and does not increment `codCollected`. Online-paid orders stay on their payment method. Seller and admin updates cannot mark COD collected. Cash remains `pending`.

**Risk.** Nobody is recorded as holding the cash. Marking it paid on rider OTP or seller completion would claim a collector that was not approved and could record the same cash twice.

**Options.**

- Leave COD pending until a collector is named.
- Japto: the rider collects. Seller-own: the seller collects. Pickup: the store collects.
- The platform collects outside this flow. Not represented in the order today.

**Recommendation.** Leave COD pending. Do not name a collector in code until each method has an approved collector.

**Financial impact.** No cash is marked collected and no COD total is added to a rider or seller. An approved collector would set `paymentStatus` to paid once, with a unique collection key, and would not change online-paid orders.

**Required changes if approved.** One collector per method, a single collection posting, and no change to Razorpay-paid orders.

## 8. Wallet refunds

**Existing behaviour.** Wallet use is capped by the balance and the amount due, then debited at place with a wallet ledger debit. Cancel does not credit the wallet. A paid Razorpay order is queued for a gateway refund with key `refund:${paymentId}`. A paid order without a Razorpay id is only marked refund requested. COD cancel does not refund cash that was never marked collected.

**Risk.** The customer loses the wallet amount on cancel. Crediting the wallet and also refunding Razorpay for the same grand total would pay the customer twice, because the wallet portion was never charged to Razorpay.

**Options.**

- Leave the wallet debit in place.
- Credit the wallet amount once on an approved pre-pickup cancel.
- Credit the wallet and refund only the Razorpay remainder.

**Recommendation.** Do not credit the wallet until the split between wallet and Razorpay is approved. Do not refund the full grand total through both paths.

**Financial impact.** None until approved. A wallet credit must use one ledger key per order so a retry cannot credit twice. The Razorpay refund must stay on the captured payment only.

**Required changes if approved.** A wallet credit in the cancel path after the order cancel succeeds, idempotent per order, and no second credit when cancel is repeated.

## 9. Delivery fee recalculation

**Existing behaviour.** The fee is stored at checkout and is not recomputed when the seller switches method, a rider accepts, or the order is cancelled. The paid total is not increased or decreased.

**Risk.** Seller-own keeps the home-delivery fee. Recalculating upward would charge more than the customer paid. Recalculating downward without a refund would show a new total the payment does not match.

**Options.**

- Freeze the stored fee for the life of the order.
- Reduce the fee when the method changes and refund only the difference.
- Requote only before payment.

**Recommendation.** Freeze the fee. Do not raise a paid total. A reduction, if ever approved, must refund the difference once and must not change orders already completed.

**Financial impact.** None while the fee stays frozen. A difference refund would be a partial refund with its own idempotency key, not a second full refund.

**Required changes if approved.** A quote difference stored on the order and a partial refund path. Method switch would still refuse to increase `grandTotal`.

## 10. Returns and RTO

**Existing behaviour.** Cancel is allowed only before pickup, from `placed`, `accepted`, `packing`, or `ready_for_pickup`. After pickup, or when the order is `out_for_delivery`, cancel returns 409: cancellation after pickup is not available and no return policy is approved. Stock is not restored and a refund is not queued. A delivery that is already `picked_up` or later is not cancelled by reconciliation.

**Risk.** A customer cannot return a picked-up order in the product. Adding a return without a condition, a fee, and a refund timing would restock goods that may not come back or refund money still with the rider.

**Options.**

- Keep post-pickup cancel blocked.
- Approve a return only before the rider reaches the customer, with stock restored only after the goods are back.
- Approve a full RTO with a return fee and a stated refund.

**Recommendation.** Keep the block. Do not restore stock or refund after pickup until a return policy names the fee, the stock condition, and who is paid for the return trip.

**Financial impact.** None. A future return must not run the pre-pickup restock and must not repeat a Razorpay refund that already succeeded.

**Required changes if approved.** A separate return status, not a reuse of cancel. Stock restore only after a received-back step. Rider return pay as its own posting. Refund only for the approved amount.

## Not in scope

Seller completion of a Japto order without rider OTP stays blocked. Delivery-method history is already stored. `pickupAvailable` is already enforced at checkout. Those are not reopened here.
