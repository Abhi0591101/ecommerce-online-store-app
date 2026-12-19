# Delivery database migration plan

This plan describes index requirements and how to reconcile interrupted delivery writes. It does not migrate production. Do not run `syncIndexes`, index builds, or `reconcileDeliveryConsistency()` against the production database until a backup and an explicit approval are in place.

The reconciler refuses a standalone MongoDB. There is no fallback that writes the same repair without a transaction.

## Current limitation

The development server on `127.0.0.1:27017` is standalone (`hello.setName` is empty). Multi-document transactions are not available there. Earlier fulfillment paths stay on single-document conditional updates for that reason.

Transaction and crash checks for this plan run on an isolated one-node replica set, `japto-delivery-test`, started on port `27117` with its own data directory. That process is not the production or `japto_inventory_test` database.

## Index requirements

Create these only after a duplicate-key audit returns zero groups. Do not drop an existing index to recreate it in the same step.

| Collection | Key | Rule | Why |
|---|---|---|---|
| `deliveries` | `orderId` | unique | One assignment row per order. Keep this index. |
| `orders` | `idempotencyKey` | unique, partial `$gt: ''` | One checkout document per client key. Empty keys are not indexed. |
| `orders` | `razorpayPaymentId` | unique, partial `$gt: ''` | One order per captured payment. |
| `ridernotifications` | `meta.dedupeKey` | unique, sparse | One cancellation notice per delivery version. |
| `inventoryledgers` | `idempotencyKey` | unique, partial `$gt: ''` | One stock ledger row per mutation key. |
| `refundjobs` | `idempotencyKey` | unique | One refund job per `refund:${paymentId}`. |
| `financialpostings` | `idempotencyKey` | unique | One rider earning, franchise commission, or seller settlement per key. |

`deliveries` also keeps the non-unique `{ driverId: 1, status: 1 }` lookup index. `orders` keeps `{ storeId: 1, status: 1 }`.

`assignmentVersion` on Delivery and `fulfillmentEpoch`, `fulfillmentLock`, and `fulfillmentHistory` on Order are fields, not new indexes. Legacy rows may omit `assignmentVersion`; readers already treat that as version 0.

## Legacy compatibility

- A delivery status of `assigned` without a driver is still an offer. With a driver it is an acceptance. `arrived_at_store` and delivery-level `out_for_delivery` stay as aliases. Reconciliation does not rewrite those aliases.
- An order may still say `deliveryMethod: japto` without `fulfillmentSelected`. That is not treated as a new Japto choice. An open offer on that order is stale and can be cancelled. The order method is not changed.
- `fulfillmentHistory` may be empty on older selected orders. Repair appends one entry from the current lock or method and does not change the method, the lock, or `fulfillmentEpoch`.
- Cancellation notices use `cancel:${deliveryId}:${assignmentVersion}`. A missing field on the sparse index is not a duplicate key.
- Partial unique indexes ignore empty `idempotencyKey` and `razorpayPaymentId` strings. Do not backfill empty strings with generated keys.

## What reconciliation repairs

`reconcileDeliveryConsistency()` checks the replica set, then commits each repair in its own transaction.

- An open offer (`offered` or `assigned`) whose order is missing, cancelled, rejected, completed, pickup, seller-own, or not an explicit Japto selection is cancelled. `assignmentVersion` increases by one and `statusHistory` gains `cancelled`.
- A pre-pickup assignment (`accepted`, `reached_pickup`, or `arrived_at_store`) left on a cancelled or rejected order is cancelled the same way. The previous rider is stored on `revokedRiderId` and receives one cancellation notice for that version.
- A selected order with an empty `fulfillmentHistory` gets one history row.
- A delivery missing `assignmentVersion` gets `0` only when the field is absent.
- A pending `financialpostings` row is applied and marked `applied` in one transaction. The rider credit uses the existing earning key, so a second run does not add the amount again. Seller settlement and franchise commission keep their existing keys and amounts.

## What it does not change

- It does not assign a COD collector, mark COD paid, or change `paymentMode` / `paymentStatus`.
- It does not cancel a delivery that is already `picked_up` or later. A cancelled order in that state is reported. No return path is invented.
- It does not cancel a live accepted assignment just because the order method now conflicts. That case is reported for review.
- It does not choose a winner when `fulfillmentLock` and `deliveryMethod` disagree. That case is reported.
- It does not finish an interrupted Japto-to-manual switch by guessing the destination. The order write is the durable method. A crash after the offer is revoked and before the order write leaves Japto in place with a cancelled offer, which the existing ready-order offer path can reopen.
- It does not apply pending inventory ledger rows and does not call Razorpay. Pending stock rows and refund jobs are reported. Refund execution stays in the existing refund worker. Stock repair stays on the existing ledger review path.
- It does not delete financial, refund, or ledger rows.

## Standalone limitation

If `hello` has no `setName`, `assertReplicaSet()` throws `REPLICA_SET_REQUIRED` and no repair is written. Do not catch that error and run the same updates one document at a time. A crash between the delivery update and the notice, or between the balance update and the posting status, is the case the transaction is there to undo.

Single-document conditional updates already used by checkout, accept, and cancel can keep running on standalone. They are not a substitute for this reconciler.

## Rollback

1. Take a backup immediately before any index build or reconciliation apply. The rollback is to restore that backup.
2. Index build: if a new unique index fails because of duplicates, drop only that new index. Do not drop `deliveries.orderId` unique, and do not delete the duplicate documents automatically. Export the duplicate groups and resolve them manually.
3. Reconciliation writes are forward. A cancelled stale offer is not reopened by a rollback function. Restoring the backup is the rollback. Do not delete `financialpostings`, `refundjobs`, or `inventoryledgers` rows to undo a run.
4. Notices use a unique `meta.dedupeKey`. A restored backup plus a second reconcile must not insert a second notice for the same delivery version.
5. Run `verifyDeliveryIndexes()` on a staging replica set before production. `ok: false` means the unique index is missing. Do not start the application change that depends on it until the index is present and the duplicate audit is clear.

## Production

No production migration is included. No script in this change connects to the production URI or builds indexes there.
