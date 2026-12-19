# Return business policy

Approved for product settings only on 2026-12-12. This does not approve return requests, refunds, restock, or a payout change. Those stay as described in `RETURN_MANAGEMENT_PLAN.md`.

## Approved product rules

- A product is returnable only when someone explicitly saves that setting. Nothing is returnable by default.
- The normal return window is one of 24 hours, 2 days, 3 days, or 7 days, measured from confirmed delivery. No other window is valid.
- A perishable product cannot have a normal return. Damaged, wrong, or defective product complaints stay allowed for a perishable product. Complaint handling itself is not built yet.
- A seller can set perishable, return eligibility, and the window when creating or editing a product.
- An admin can set the same fields and can lock them. A seller cannot set that lock and cannot change perishable, eligibility, or the window while the lock is on.
- The storefront shows the saved rule. If no rule has been saved, it says the return policy is not set. It does not call the product returnable.
- A new order copies the product’s saved rule onto each line at purchase. That copy does not change if the product is edited later. A product with no saved rule is copied as “not set.” It is not copied as eligible or as perishable.

## Legacy policy — not implemented

Existing products have no return fields. They stay that way until a seller or an admin saves settings. Turning a product on or off, or editing its name or price, must not fill those fields.

Existing order lines have no return snapshot. They must not be backfilled. A missing snapshot is not eligibility, ineligibility, or a perishable classification. What a later return request should do with those lines is still an open decision. Do not treat them as returnable, and do not treat them as refused, until that decision is approved.

A customer can request a return of a completed order. That request does not restore stock, issue a refund, or change a settlement. Those actions are still not approved.

Existing order lines with no snapshot stay ineligible. A missing snapshot is not treated as returnable.
