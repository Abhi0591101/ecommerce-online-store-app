# Delivery management final verification report

Date: 2026-12-12. This report uses the results already written in `DELIVERY_PROGRESS.md`, `DELIVERY_MANAGEMENT_AUDIT_REPORT.md`, `FINANCIAL_SETTLEMENT_VERIFICATION_REPORT.md`, and `DELIVERY_DATABASE_MIGRATION_PLAN.md`. The 2026-12-07 audit results are the original evidence. Later rows are the results recorded after implementation. No suite was run again for this report. No application code was changed. Nothing was deployed.

## Result labels

| Label | Meaning |
| --- | --- |
| Passed | The recorded run matched the expected behavior. |
| Passed, then extended | The first recorded pass still stands. A later approved feature added a path that was also tested. |
| Not executed | The case depends on a policy that was not approved, so it was not run. |
| Skipped | A test existed and was not executed. |
| Actual gateway | Razorpay Test Mode was read or a refund was created there. |
| Fake gateway | The suite stubbed Razorpay. |
| Not passed | The check was required and was not done. It is not treated as a pass. |

The original audit counted 63 cases: 1 passed, 28 failed, 33 unverified, 1 skipped. Those counts are the 2026-12-07 tally. They are not the current tally.

## Current tally of the 63 cases

| Current result | Cases | Count |
| --- | --- | --- |
| Passed | 1–27, 29, 33–46, 50–57, 58–62, and the automated part of 63 | 56 |
| Not executed (unapproved) | 28, 30, 31, 32, 47, 48, 49 | 7 |
| Total | | 63 |

Case 19 passed as parallel HTTP, not as two open browser tabs. Case 63’s automated regression passed. Webhook replay of the latest captured payment is not part of that pass. The live gateway refund inside `npm run test:it:razorpay` stayed skipped. The separate ₹250 Test Mode refund is actual gateway evidence and is not a reclassification of that skipped case.

## Confirmation popup (1–11)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 1 | Japto opens confirm | Failed | Passed | Seller dialog copy and browser Yes/No for Japto |
| 2 | Own opens confirm | Failed | Passed | Same for Own |
| 3 | Customer pickup opens confirm | Failed | Passed | Same for Customer picked up |
| 4 | Yes executes the action | Failed | Passed | Yes runs once |
| 5 | No does nothing | Failed | Passed | No does not call the API |
| 6 | Close does nothing | Failed | Passed | Close dismisses without the action |
| 7 | Escape does nothing | Failed | Passed | Escape does not call the API |
| 8 | Outside click does nothing | Failed | Passed | Backdrop does not call the API |
| 9 | Double-click Yes is one request | Failed | Passed | Automated lock, and the browser second click sent no second status request |
| 10 | API failure restores the buttons | Unverified | Passed | Failed request leaves the method unchanged and clears busy. Browser showed “Network Error” and re-enabled the buttons |
| 11 | A stale confirm cannot apply | Unverified | Passed | Stale snapshot does not mutate |

`client` `sellerFulfillmentConfirm` was recorded at 5 pass, then 7 pass, then 8 pass as cash confirmation was added. The 8-pass run is the latest recorded result for that file. The earlier counts are earlier runs, not failures.

## Delivery method (12–24)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 12 | Japto to Own | Failed | Passed | The offer is cancelled |
| 13 | Japto to customer pickup | Failed | Passed | Seller cannot complete Japto |
| 14 | Own to Japto | Failed | Passed | Allowed only before `out_for_delivery`, blocked after |
| 15 | Pickup to Japto | Failed | Passed | Pickup cannot change `orderType` or method |
| 16 | Own to pickup complete | Unverified | Passed | Seller-own completes from `out_for_delivery` |
| 17 | Pickup to Own | Failed | Passed | Method and `orderType` stay pickup |
| 18 | Rapid conflicting clicks | Failed | Passed | The first method request is the only mutation |
| 19 | Two sessions at once | Unverified | Passed | Eight parallel HTTP sessions left one method. Two browser tabs were not opened |
| 20 | Repeat the same method | Failed | Passed | Repeating Japto does not add a second offer |
| 21 | Change after accept | Failed | Passed | HTTP 409. Browser: Change was gone after accept |
| 22 | Change after arrival | Failed | Passed | Rejected. Fee, rider, and version stay unchanged |
| 23 | Change after pickup | Failed | Passed | Rejected. Row unchanged |
| 24 | Change after delivered | Partial | Passed | Completed delivery rejects the change |

Browser, local seller and rider, later removed: Japto stayed highlighted with both method buttons disabled. After accept, the card showed the rider and the lock. Switching another order to Own removed the rider offer.

## Rider assignment (25–35)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 25 | Two riders accept | Unverified | Passed | One winner. The other gets 409 |
| 26 | Accept while the seller changes method | Unverified | Passed | Switch-versus-accept stays consistent |
| 27 | Accept a cancelled request | Failed | Passed | Cancel-versus-accept cancels the job and writes one notice |
| 28 | Accept an expired request | Not applicable | Not executed | No offer expiry. Unapproved |
| 29 | Rider rejects | Partial | Passed | Assigned rider can reject. Another rider gets 403 |
| 30 | Request timeout | Failed | Not executed | No timer. Unapproved |
| 31 | No rider available | Partial | Not executed | The offer stays open. No SLA was added |
| 32 | Reassignment | Missing | Not executed | No post-acceptance reassignment. Unapproved |
| 33 | Duplicate assignment | Unverified | Passed | Unique `orderId` rejects a second delivery |
| 34 | Duplicate notifications | Unverified | Passed | One cancellation notice |
| 35 | Notice after cancel | Failed | Passed | Cancel writes the notice. A repeat does not write another |

## Cancellation and status (36–43)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 36 | Cancel while searching | Failed | Passed | The offer is revoked |
| 37 | Cancel after assignment | Failed | Passed | Pre-pickup assignment is revoked |
| 38 | Cancel while accept | Unverified | Passed | One cancelled job and one notice |
| 39 | Cancel while pickup | Unverified | Passed | Stock restores once. Post-pickup cancel is 409 |
| 40 | Seller completes an active Japto job | Failed | Passed | Refused |
| 41 | Customer pickup while Japto is active | Failed | Passed | Refused while a rider is assigned |
| 42 | Invalid rider transition | Partial | Passed | Skips and rewinds return 409 |
| 43 | Complete the delivery twice | Failed | Passed | Earnings, franchise, and seller settlement post once |

Returns and RTO were not part of these cases and are not implemented. Inventory hardening recorded 21 pass, including `out_for_delivery` cancel leaving stock unchanged.

## Financial cases (44–52)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 44 | Rider credit once | Unverified | Passed | One rider credit. Fake data, not a gateway |
| 45 | Franchise ledger once | Unverified | Passed | One ledger row |
| 46 | Seller settlement once | Unverified | Passed | One seller settlement |
| 47 | Delivery-fee change on method switch | Unverified | Not executed | Unapproved. The stored fee was observed unchanged in cases 22–24. No new fee rule was tested |
| 48 | Franchise commission changed for seller-own | Unverified | Not executed | Unapproved. The stored amount still posts once |
| 49 | Wallet credit on cancel | Unverified | Not executed | Unapproved. Cancel does not credit the wallet |
| 50 | COD completion and paid | Unverified | Passed, then extended | The 2026-12-11 pass is that completion alone does not mark COD paid. Later, the approved collector confirmation marks it paid once. Both are recorded |
| 51 | Who holds COD cash | Unverified | Passed, then extended | The 2026-12-11 pass is that completion alone assigns nobody. Later tests assign the rider for Japto and the store owner for seller delivery and pickup, only after that person confirms |
| 52 | Another seller completes or cancels | Unverified | Passed | A foreign seller is rejected |

`DELIVERY_BUSINESS_POLICY_DECISIONS.md` section 7 still describes cash as always pending. That paragraph is earlier than the collection work. It is not the current product behavior. Sections 1–6 and 8–10 of that file are still the unapproved items.

## Security (53–57)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 53 | Unauthorized seller API | Failed | Passed | Anonymous and wrong-role status changes are rejected |
| 54 | Unauthorized rider API | Partial | Passed | Location, OTP, and reject reject anonymous, unassigned, and wrong-rider callers |
| 55 | Unauthorized customer tracking and OTP | Failed | Passed | Public track omits the OTP and payment data. OTP complete requires the assigned rider |
| 56 | Direct API bypass of a disabled button | Failed | Passed | A method change after accept is 409 as a direct update |
| 57 | Invalid delivery OTP | Partial | Passed | A wrong OTP does not complete the order. Browser: wrong OTP left the Japto job unpaid |

## Recovery (58–62)

| # | Case | 2026-12-07 | Current | Evidence on record |
| --- | --- | --- | --- | --- |
| 58 | Crash during a multi-document repair | Unverified | Passed | Interrupted replica-set transaction rolls back |
| 59 | Stale offer repair | Unverified | Passed | Stale offer is cancelled in a transaction |
| 60 | Assignment left after cancel | Unverified | Passed | Pre-pickup assignment is cancelled with one notice |
| 61 | Missing fulfillment history | Unverified | Passed | The missing row is restored |
| 62 | Pending financial posting | Unverified | Passed | Applied once |

These five passed on replica set `japto-delivery-test`, port 27117, in `tests/deliveryConsistency.test.js` (9 pass). They were not run on the standalone application database. On standalone the reconciler throws `REPLICA_SET_REQUIRED` and writes nothing. Production was not reconciled.

## Inventory and Razorpay regression (63)

| Check | Result |
| --- | --- |
| `npm test` for checkout quote, abuse scenarios, and inventory atomic, 2026-12-11 | Passed. 36 pass, 0 fail, 0 skipped |
| `npm run test:it:all`, 2026-12-11 | Passed. 30 pass, 0 fail, 0 skipped |
| `npm run test:it:razorpay`, 2026-12-11 | 10 pass, 0 fail, 1 skipped |
| Webhook replay of `pay_UApWR9rsmDJnUe` | Not executed. Not passed |
| Second verify of that payment | Not executed. Not passed |
| `tests/razorpayTestMode.integration.test.js` against that payment | Not run. It would create a new Test Mode payment |

The skipped Razorpay case is the live gateway refund inside that suite. The suite cannot create a captured card payment. That skip remains a skip.

Case 63 is passed for the automated regression that was run. It is not a pass for webhook replay.

## Actual gateway verification

These are separate from the fake-gateway refund tests.

| Item | Result |
| --- | --- |
| `pay_UApWR9rsmDJnUe` / `order_UApWIGRxBypAME` | Actual gateway read. Captured, 50000 paise, wallet, amount refunded 0, refund list empty |
| `ORD-8F8A91681` | Paid, placed, ₹500, one Fevicol. Stock 499. One `hold_reserve`. No refund job. `webhookProcessedAt` is not set |
| `pay_UAnbI2z1I8ruz4` refund | Actual gateway refund. One refund `rfnd_UB2IemIkJwVhTH` for 25000 paise. Pending first, then processed. Job succeeded. No second refund |
| `ORD-8F8A91681` after that refund | Still paid. Its payment was not refunded |

## Automated tests that use a fake gateway

| File | Recorded result | What it does not prove |
| --- | --- | --- |
| `tests/refundRecovery.test.js` | 5 pass | Does not call Razorpay. Does not refund the ₹250 payment |
| `tests/refundAdminList.test.js` | 2 pass | Seller list and recover return 403. Recovery records the admin and does not create a refund. The browser Recover button was not clicked |

## Other recorded automated results

These overlap across dates. They are listed as recorded runs, not added into one new total.

| Run | Result |
| --- | --- |
| orderAccess, fulfillmentSplit, fulfillmentExclusive, fulfillmentRace, riderTransition, deliverySync, financialPosting, codSafety, deliveryDiagnostic, deliveryAccess, deliveryConsistency, 2026-12-11 group | 54 pass |
| `deliveryMethodLock` | 2 pass |
| `deliveryMethodUi` | 2 pass, included in the client 7-pass group that day |
| `codSafety` | 6 pass |
| `codCollection` | 4 pass |
| `codRemittance` | 5 pass |
| `codReport` | 1 pass, then a later run of 2 pass. The 2-pass run is the later result |
| `payoutSettlement` | 6 pass, then 7 pass after the not-sent close. The 7-pass run is the later result |
| `earningStatement` | 1 pass |
| `financialPosting` | 3 pass |
| `checkoutToken` | 4 pass |
| Financial settlement bundle, 2026-12-12 | 27 pass, with `codReport` still at 1 pass. The extra report case is the later 2-pass run |

`FINANCIAL_SETTLEMENT_VERIFICATION_REPORT.md` contains both the 1-pass report line and the later 2-pass section. Both stay. The later section is the current report result.

## Browser checks already recorded

Local `http://localhost:5174`. Fixture users were removed after each check. These were not repeated for this report.

| Screen | What was seen |
| --- | --- |
| Seller fulfillment | Yes/No, one request, lock after accept, Own removes the offer |
| COD collection | Seller ₹95, pickup ₹80, online order with no cash dialog, Japto OTP ₹95 |
| Admin COD report, first | Pending ₹41, collected ₹177, outstanding ₹177 |
| Rider and seller deposits | Partial deposit, No, verify, reject. Earnings figures stayed on their own fields |
| Admin COD deposits | Cancel leaves pending. Verify reduces outstanding. Reject needs a reason |
| Admin earnings payouts | Reserve, flag uncertain, confirm, cancel. No bank transfer |
| Seller, rider, and franchise earnings | Own balances only. Polling stopped on leave and logout |
| Admin COD report, later | Pending ₹275, collected ₹0, opening ₹0, closing ₹0. Opening and closing columns were visible |
| Admin refunds | Processed ₹250 row, search, empty failed filter, polling stopped. Recover was not clicked |

The sentence in `DELIVERY_PROGRESS.md` that the seller panel was not opened applies only to the suites above that sentence. The final-verification browser check opened it afterward.

## Database, migration, and rollback

| Item | Verification |
| --- | --- |
| Unique index rules | Passed on the test replica set. Not built in production |
| Crash rollback | Passed on that replica set |
| Standalone application database | Reconciler refuses to write. Not a passed production repair |
| `diagnoseDelivery.js` | Tests show it has no write calls. It was not run on production |
| Rollback | Backup restore. A failed new unique index is dropped by itself. Reconciliation is not undone by deleting ledger rows |

## Remaining gaps

Unapproved and not executed: seller delivery fees, franchise commission on seller-own, rider cancel pay, post-acceptance reassignment, offer timeout, automatic reoffer, wallet refunds, fee recalculation, returns, and RTO.

Not passed: webhook replay and a second verify of `pay_UApWR9rsmDJnUe`. Skipped: the live refund case inside `npm run test:it:razorpay`.

Not fully verified in a browser: two seller tabs at once, and a superadmin click of Recover on the refund screen. Recover of the ₹250 job was done through the API before that screen existed. The screen test did not send another gateway refund.

Production blockers: no deploy, no production index build, no production reconciliation, and the reconciler cannot run on standalone MongoDB.
