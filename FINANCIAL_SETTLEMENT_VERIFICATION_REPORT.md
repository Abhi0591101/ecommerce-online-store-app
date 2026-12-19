# Financial settlement verification

Date: 2026-12-12. Isolated database `japto_inventory_test` for the automated checks. Temporary rider and franchise rows in the local app database were deleted after the browser check. No bank transfer was sent. Not deployed.

## Checks

| Check | Result |
| --- | --- |
| Seller, rider, and franchise partial and full payouts | Passed in `tests/payoutSettlement.test.js` |
| Earned = held + payable + reserved + paid | Passed. Balances are summed in paise |
| COD earnings stay held until that order’s cash is fully reconciled | Passed |
| Partial and full COD deposits | Passed in `tests/codRemittance.test.js` |
| Duplicate and concurrent payout confirmations | Passed. One reference confirms once |
| Pending cancellation restores the reserve | Passed |
| Uncertain payout blocks another payment | Passed until it is confirmed or closed as not sent |
| Uncertain transfer confirmed successful | Passed. Unique reference, admin name, and time are stored |
| Uncertain transfer confirmed not sent | Fixed. Evidence, admin, and time are stored, and the reserve returns once |
| Unauthorized financial access | Passed. Non-admin payout routes return 403. Each recipient sees only their own statement |
| Negative balances, duplicate payments, duplicate postings | Passed. Amounts that are not exact paise are rejected. Completion credits once |
| Crash recovery and idempotency | Passed for payouts, COD deposits, collections, and earning postings |
| Admin and recipient balances | Passed in `tests/earningStatement.test.js`. Recipient history has no admin actions |
| Date-filtered COD report | Passed, including opening and closing outstanding across two periods |
| Monetary rounding | Passed. `10.015` is rejected. Report and payout totals use paise |
| Earnings polling stops | Passed in the browser for rider and franchise |

## Tests

Run one file at a time with `node --test --test-concurrency=1` from `server/`:

- `tests/payoutSettlement.test.js`: 7 pass
- `tests/earningStatement.test.js`: 1 pass
- `tests/codRemittance.test.js`: 5 pass
- `tests/codReport.test.js`: 1 pass
- `tests/codCollection.test.js`: 4 pass
- `tests/codSafety.test.js`: 6 pass
- `tests/financialPosting.test.js`: 3 pass

27 passed, 0 failed.

## Defect fixed

A flagged payout could only be resolved by confirming a bank reference. If the external transfer had not been sent, Cancel returned 409 and the reserved earnings stayed locked, with no evidence on the payout.

`POST /api/admin/payouts/:id/not-sent` accepts that close only while the payout is pending and flagged, and only with a note of 8 to 240 characters. It records the note, the admin, and the time, releases the reserve once, and rejects a second close. A new payout can be reserved after that. Confirming the same flagged row with a unique reference is unchanged and remains the record that the transfer succeeded. The admin earnings screen shows Not sent beside Confirm on a flagged row. That close was proven through the payout API test. Fees, commissions, and earning amounts are unchanged.

## Browser

Seller earnings were already checked on 2026-12-12: earned ₹100.00, held ₹20.00, payable ₹80.00.

Rider earnings, temporary rider: earned ₹25.00, held ₹0.00, payable ₹25.00, reserved ₹0.00, paid ₹0.00. No reserve, confirm, or cancel controls. COD cash stayed on its own panel at ₹0. After leaving Earnings, no further earnings request was sent for 8 seconds. Logout returned to the storefront and sent none either.

Franchise commission, temporary franchise: earned ₹12.00, held ₹0.00, payable ₹12.00, reserved ₹0.00, paid ₹0.00. No payout controls. After leaving Commission, no further earnings request was sent for 8 seconds. Logout sent none either.

The temporary users, store, franchise, order, and two postings were deleted.

## COD outstanding across periods (2026-12-12)

Opening outstanding is collected cash before the report start minus deposits verified before that start. Closing outstanding = opening outstanding + collected COD in the period − verified deposits in the period. The same figures are on the overall report and on each rider and store row. Pending and rejected deposits do not reduce outstanding. Unpaid COD stays in Pending. Period outstanding is still collected COD minus verified deposits for that period only, shown separately from the carried balance.

`node --test --test-concurrency=1 tests/codReport.test.js`: 2 pass. A rider collected ₹100.50 before the period and ₹31.40 inside it, with verified deposits of ₹20.10 then ₹15.20, so opening was ₹80.40 and closing ₹96.60. The next period opened at ₹96.60. A store moved from opening ₹42.25 to closing ₹12.05. A pending deposit and a rejected deposit did not change those figures. Earnings, fees, commissions, payouts, and wallets were not changed.

The local admin Reports screen showed Pending COD ₹275, collected COD ₹0, verified deposits ₹0, period outstanding ₹0, opening outstanding ₹0, and closing outstanding ₹0. Rider and store tables showed Opening, Collected this period, Verified deposits, and Closing. Not deployed.

## Unresolved business policy

These items remain unapproved and were not implemented: seller delivery fees, franchise commission on seller-own, rider cancel pay, reassignment, offer timeout, reoffer SLA, wallet refunds, fee changes, and returns. Payouts do not credit a store balance or the customer wallet. Cancellation after pickup stays rejected. Production indexes were not built. The reconciler still requires a replica set.
