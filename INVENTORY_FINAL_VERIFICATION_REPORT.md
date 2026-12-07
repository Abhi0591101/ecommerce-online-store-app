# Inventory Final Verification Report — Japto.in

**Date:** 2026-12-07  
**Phase:** Final hardening + Razorpay Test Mode verification (post webhook setup)  
**Production DB / live Razorpay / auto-deploy:** not used  
**Production readiness verdict:** **NOT production-ready** (see blockers)

---

## Executive summary

Inventory hardening remains in place. Regenerated Test Mode credentials load from **SiteSettings** (`.env` does not override). Razorpay Test API **authentication OK**. Webhook signature verification is **mandatory**. Temporary Cloudflare tunnel used for Dashboard webhook registration.

Isolated Mongo Razorpay IT: **11/11 pass** (`japto_inventory_test`). Live **Orders API Pass**. Live **gateway refund Pass** using captured Test Mode payment `pay_U92rYFTo7DyWZD` (wallet; amount refunded in full on Razorpay).

---

## Razorpay configuration (from code inspection)

### 1. Exact credential names

**Primary (production / Admin UI) — MongoDB `SiteSettings` fields (not `.env` historically):**

| Purpose | Field / name |
|---------|----------------|
| Key Id | `razorpayKeyId` |
| Key Secret | `razorpayKeySecret` |
| Webhook secret | `razorpayWebhookSecret` |
| Checkout brand name | `razorpayCompanyName` |

Configured via **Admin → Settings** (see `server/utils/razorpayClient.js`, `server/models/SiteSettings.js`).

**Optional local / isolated Test Mode env overrides** (env wins when **both** id + secret are set):

| Purpose | Environment variable |
|---------|----------------------|
| Test Key Id | `RAZORPAY_KEY_ID` |
| Test Key Secret | `RAZORPAY_KEY_SECRET` |
| Webhook secret | `RAZORPAY_WEBHOOK_SECRET` |
| Company name (optional) | `RAZORPAY_COMPANY_NAME` |
| Optional captured payment for refund IT | `RAZORPAY_TEST_PAYMENT_ID` |

Use **`rzp_test_*` only**. Live `rzp_live_*` is refused by the IT helper.

### 2. Exact webhook endpoint URL

**Path (fixed in app):**

```http
POST /api/payments/razorpay/webhook
```

Registered in `server/server.js` with `express.raw({ type: 'application/json' })` **before** JSON parser.

**Full URLs by environment:**

| Environment | URL |
|-------------|-----|
| Local API | `http://localhost:5000/api/payments/razorpay/webhook` |
| Production (apex) | `https://japto.in/api/payments/razorpay/webhook` |
| Production (www, if API on www) | `https://www.japto.in/api/payments/razorpay/webhook` |

Razorpay Dashboard cannot reach `localhost` directly — use a tunnel (ngrok/cloudflared) pointing to local `:5000` for webhook delivery tests.

### 3. Required webhook events

**Handled in code today** (`paymentController.razorpayWebhook`):

| Event | Behavior |
|-------|----------|
| `payment.captured` | Mark verified; update order/attempt; late-pay after expired hold → enqueue refund |
| `payment.failed` | Mark pending order/attempt failed |

**Recommended in Razorpay Dashboard (minimum):**

- `payment.captured`
- `payment.failed`

Optional (not required by current handler): `payment.authorized`, `order.paid`, `refund.processed`.

### 4. Webhook secret configuration

1. Razorpay Dashboard → Webhooks → create endpoint → copy **Webhook secret**.
2. Store as:
   - Admin Settings field `razorpayWebhookSecret`, **or**
   - env `RAZORPAY_WEBHOOK_SECRET` (local/test).
3. App verifies header `x-razorpay-signature` with HMAC-SHA256 of the **raw** body (`verifyWebhookSignature`).
4. If webhook secret is **empty**, signature verification is **skipped** (insecure for production — set it before go-live).

### 5. Separate local testing environment

| Item | Value |
|------|--------|
| App Mongo (dev) | `MONGODB_URI=mongodb://localhost:27017/hyperlocal_grocery` |
| **Isolated IT Mongo** | `MONGODB_URI_TEST=mongodb://127.0.0.1:27017/japto_inventory_test` |
| Razorpay keys for IT | Prefer `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` (`rzp_test_*`) |
| Skip flags | `SKIP_MONGO_IT=1`, `SKIP_RAZORPAY_IT=1` |
| Commands | `npm run test:it:full` · `npm run test:it:razorpay` · `npm test` |

IT bootstrap refuses to use DB name `hyperlocal_grocery` or names matching `/prod/i` as the test database, and refuses `rzp_live_*`.

---

## Remaining issues — final status

| # | Issue | Status | Verification |
|---|--------|--------|--------------|
| 1 | Unsafe absolute stock without CAS | **Fixed** | API + SellerPanel + IT |
| 2 | Secure reservation ownership | **Fixed** (API) | Token/customerId; IT |
| 3 | Crash-safe inventory/ledger | **Partial** | Reconcile ITs pass; standalone Mongo non-txn |
| 4 | Order state transition safety | **Fixed** | IT cancel vs ship statuses |
| 5 | COD idempotency | **Fixed** (code + shape) | Payload hash; simultaneous HTTP still Unverified |
| 6 | Payment/refund reconciliation | **Fixed** (Test Mode) | Orders + webhook + queue + **live refund Pass** |
| 7 | Database unique indexes | **Partial / blocker** | Ledger unique still missing on local app DB |
| 8 | Mandatory Mongo ITs | **Fixed** (inventory) | 30/30 on test DB |
| 9 | Razorpay Test Mode gateway | **Fixed** (Test Mode) | Auth + Orders + Checkout capture + refund verified |

---

## Exact modified files (this Razorpay phase)

- `server/utils/razorpayClient.js` — optional `RAZORPAY_*` env overrides
- `server/.env.example` — documented Test Mode + `MONGODB_URI_TEST`
- `server/tests/helpers/razorpayTestEnv.js` — **new** isolated bootstrap (refuses live keys)
- `server/tests/razorpayTestMode.integration.test.js` — **new** Test Mode IT suite
- `server/package.json` — `test:it:razorpay`, `test:it:full`
- `INVENTORY_FINAL_VERIFICATION_REPORT.md` — this update

(Prior hardening files unchanged in intent; see previous report section.)

---

## Test commands and actual results (2026-12-07)

```text
cd server
npm test
# → 35/35 pass

npm run test:it:all
# → 30/30 pass  (japto_inventory_test)

npm run test:it:razorpay
# → 11/11 pass (with RAZORPAY_TEST_PAYMENT_ID=pay_U92rYFTo7DyWZD)
# DB=japto_inventory_test ; keys from SiteSettings via copy (rzp_test_*)

node scripts/probeRazorpayWebhook.js
# unsigned/empty → 400 ; bad sig → 400 ; good sig → 200
```

### Credential / webhook ops checks (2026-12-07)

| Check | Result |
|-------|--------|
| Keys source | SiteSettings (`source=sitesettings`) |
| `.env` Razorpay override | unset / not preferred |
| Test API auth (`orders.create`) | **Pass** |
| Webhook secret in Admin | set |
| Signature mandatory | **Pass** (missing/bad → 400) |
| Public tunnel unsigned POST | **Pass** (400) |
| Dashboard webhook URL | `https://associations-somehow-memo-builds.trycloudflare.com/api/payments/razorpay/webhook` (user created) |
| Checkout capture (user Test Mode pay) | **Pass** — `pay_U92rYFTo7DyWZD` / ₹400 wallet |
| Live refund of that payment | **Pass** — Razorpay status `refunded`, `amount_refunded=40000` |

### Razorpay Test Mode suite detail

| Test | Result |
|------|--------|
| Refuse `rzp_live_*` | **Pass** |
| Real Orders API create | **Pass** |
| create-order rejects without reservation | **Pass** |
| create-order with active guest reservation | **Pass** |
| Payment signature HMAC | **Pass** |
| Webhook `payment.captured` idempotent + late-pay refund job | **Pass** |
| Duplicate refund enqueue | **Pass** |
| Paid-without-order reconcile → refund job | **Pass** |
| Live gateway refund | **Pass** (captured Test Mode payment) |
| Inventory concurrency on test DB | **Pass** |
| Crash orphan hold reconcile | **Pass** |

### Inventory / concurrency / crash (unchanged)

| Suite | Result |
|-------|--------|
| Unit | **35/35 Pass** |
| Mongo concurrency | **9/9 Pass** |
| Mongo hardening (20+) | **21/21 Pass** |

---

## Database index verification

Unchanged from prior audit on local `hyperlocal_grocery`:

| Index | Status |
|-------|--------|
| `orders.razorpayPaymentId` unique partial | Present |
| `orders.idempotencyKey` unique partial | Present |
| `inventoryledgers.idempotencyKey` unique | **BLOCKER — index exists with `unique: false`** |
| `refundjobs.idempotencyKey` unique | Present |

No destructive index changes executed.

---

## Remaining production blockers

1. **Ledger unique index** migration on target DB (approval required) — currently `unique: false` on local app DB.
2. **Standalone Mongo** multi-doc crash risk — replica-set transactions proposed, not applied without approval.
3. Full Returns/RTO still out of scope.
4. Temporary Cloudflare quick tunnel is **not** for production webhooks — replace with a stable HTTPS URL before go-live.
5. Do **not** switch Admin Settings to `rzp_live_*` until the above are accepted.

---

## Explicit production-readiness verdict

### **NOT production-ready** (infra/index blockers remain)

Razorpay **Test Mode** path is now verified end-to-end: auth → order → Checkout capture → webhook signature rules → **full refund**. Inventory Mongo suites remain green.

Still blocked for production by ledger unique index, replica-set/transaction decision, stable webhook URL, and RTO/returns scope.
