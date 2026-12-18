# Mobile Loyalty, Wallet, Offers & Insights API Contract

Generated directly from `apps/backend/src/routes/*.ts` and `apps/backend/src/controllers/*.ts`. Every route listed below is mounted under `/api` (with global IP rate limit of 500 requests / 15 min) and requires `Authorization: Bearer <accessToken>` unless noted otherwise. Multi-tenant isolation is enforced via JWT `restaurantId` and optional `x-branch-id` / `?_b=` branch scope.

---

## Endpoint Inventory

| Method | Path | Permission(s) | Rate Limit / Idempotency |
| --- | --- | --- | --- |
| `GET` | `/api/me/capabilities` | Authenticated user | Global IP limiter |
| `GET` | `/api/billing/preview/:orderId` | `INVOICE_VIEW` | Global IP limiter |
| `POST` | `/api/billing/preview-direct` | `INVOICE_CREATE` \| `POS_ACCESS` | Global IP limiter |
| `GET` | `/api/billing/customer/:phone` | `INVOICE_CREATE` \| `INVOICE_VIEW` \| `POS_ACCESS` | Global IP limiter |
| `POST` | `/api/billing/coupon/validate` | `INVOICE_CREATE` \| `POS_ACCESS` | `staffCouponValidateLimiter` (120/min/user) |
| `GET` | `/api/billing/coupons/eligible` | `INVOICE_CREATE` \| `POS_ACCESS` | Global IP limiter |
| `POST` | `/api/billing/voucher/validate` | `INVOICE_CREATE` \| `POS_ACCESS` | `staffVoucherValidateLimiter` (120/min/user) |
| `POST` | `/api/billing/rewards/:rewardId/claim` | `INVOICE_CREATE` \| `POS_ACCESS` | `idempotencyKey` (DB-backed unique key) |
| `POST` | `/api/billing/wallet/otp/request` | `INVOICE_CREATE` \| `POS_ACCESS` | `walletOtpRequestLimiter` (3 / 10 min / restaurant+phone) |
| `POST` | `/api/billing/wallet/otp/verify` | `INVOICE_CREATE` \| `POS_ACCESS` | Single-use JWT (`jti` in Redis, 5 min TTL) |
| `POST` | `/api/billing/pay` | `INVOICE_CREATE` | `withIdempotency('payment')` (`failClosed: true` in prod; `Idempotency-Key` header or `idempotencyKey` body) |
| `POST` | `/api/billing/direct` | `INVOICE_CREATE` | `withIdempotency('direct_bill')` (`failClosed: true` in prod) |
| `GET` | `/api/billing/eod` | `EOD_REPORT_VIEW` | Global IP limiter |
| `POST` | `/api/loyalty/otp/request` | `INVOICE_CREATE` \| `POS_ACCESS` \| `SETTINGS_MANAGE` | Global IP limiter + Redis 10 min OTP |
| `POST` | `/api/loyalty/otp/verify` | `INVOICE_CREATE` \| `POS_ACCESS` \| `SETTINGS_MANAGE` | Single-use JWT (`jti` in Redis, 5 min TTL) |
| `GET` | `/api/loyalty/:customerId/transactions` | `CUSTOMER_VIEW` | Global IP limiter |
| `POST` | `/api/loyalty/:customerId/adjust` | `LOYALTY_MANAGE` \| `SETTINGS_MANAGE` | `idempotencyKey` / `ensureIdempotencyOr503` (DB fallback when key provided) |
| `GET` | `/api/loyalty/overview` | `LOYALTY_MANAGE` \| `SETTINGS_MANAGE` | Global IP limiter |
| `GET` | `/api/loyalty/incidents` | `LOYALTY_MANAGE` \| `SETTINGS_MANAGE` | Global IP limiter |
| `GET` | `/api/customers` | `CUSTOMER_VIEW` | Global IP limiter |
| `GET` | `/api/customers/:id` | `CUSTOMER_VIEW` | Global IP limiter |
| `GET` | `/api/customers/:id/consent` | `CUSTOMER_VIEW` \| `MARKETING_MANAGE` \| `SETTINGS_MANAGE` | Global IP limiter |
| `POST` | `/api/customers/:id/consent` | `MARKETING_MANAGE` \| `SETTINGS_MANAGE` \| `INVOICE_CREATE` \| `POS_ACCESS` | Append-only `CustomerConsent` ledger |
| `POST` | `/api/customers/:customerId/vouchers/issue` | `LOYALTY_MANAGE` \| `SETTINGS_MANAGE` | Daily cap `maxManualVouchersPerDay` + `idempotencyKey` |
| `GET` | `/api/wallet/plans` | `WALLET_TOPUP` \| `WALLET_MANAGE` \| `SETTINGS_MANAGE` | Global IP limiter |
| `POST` | `/api/wallet/topup/counter` | `WALLET_TOPUP` \| `WALLET_MANAGE` \| `SETTINGS_MANAGE` | `idempotencyKey` (fail-closed / unique DB `topup.idempotencyKey`), daily cap `maxCounterTopupPerDayINR` |
| `GET` | `/api/wallet/approvals` | `WALLET_APPROVE` \| `WALLET_MANAGE` \| `SETTINGS_MANAGE` | Global IP limiter |
| `POST` | `/api/wallet/approvals/:kind/:id/approve` | `WALLET_APPROVE` \| `WALLET_MANAGE` \| `SETTINGS_MANAGE` | Atomic status guard (`SELF_APPROVAL_FORBIDDEN`) |
| `POST` | `/api/wallet/approvals/:kind/:id/reject` | `WALLET_APPROVE` \| `WALLET_MANAGE` \| `SETTINGS_MANAGE` | Atomic status guard |
| `POST` | `/api/giftcards/issue` | `WALLET_MANAGE` \| `WALLET_TOPUP` \| `SETTINGS_MANAGE` | `idempotencyKey` (`code` returned ONCE on creation only) |
| `GET` | `/api/insights/overview` | `ANALYTICS_VIEW` | Redis 5 min cache, bounded range (`<= 400` days) |
| `GET` | `/api/insights/alerts` | `ANALYTICS_VIEW` | Cursor pagination |
| `PATCH` | `/api/insights/alerts/:id` | `ANALYTICS_VIEW` \| `LOYALTY_MANAGE` | Audit reviewedBy + timestamp |

---

## Endpoint Payloads & Response Shapes

### 1. Capabilities (`GET /api/me/capabilities`)
- **Response (`200`)**:
  ```json
  {
    "apiCapabilityVersion": 1,
    "userId": "string",
    "role": "OWNER | MANAGER | WAITER | ...",
    "restaurantId": "string",
    "branchId": "string | null",
    "permissions": ["PERMISSION_NAME"],
    "flags": {
      "loyaltyEnabled": true,
      "couponsEnabled": true,
      "rewardsEnabled": true,
      "stampsEnabled": true,
      "walletEnabled": false,
      "giftCardsEnabled": false,
      "messagingEnabled": false,
      "consentCaptureEnabled": true
    },
    "thresholds": {
      "redemptionOtpRequired": { "points": 200, "walletINR": 500 },
      "maxRedemptionPercent": 100,
      "maxPointsRedeemedPerCustomerPerDay": null,
      "pointsPerRupeeRedemption": 10,
      "minimumRedemptionPoints": 500
    }
  }
  ```

### 2. Server-Authoritative Preview (`GET /api/billing/preview/:orderId` & `POST /api/billing/preview-direct`)
- **`GET /api/billing/preview/:orderId` Query Params**:
  `phone`, `couponCode`, `voucherCode`, `removeAutoCoupon` (`'true'`), `redeemPoints`, `applyTierDiscount` (`'true'`), `manualDiscountINR`, `authoritative` (`'1'`).
- **`POST /api/billing/preview-direct` Body**:
  ```json
  {
    "items": [{ "menuItemId": "string", "retailItemId": "string", "name": "string", "priceINR": 0, "quantity": 1, "variantName": "string" }],
    "orderType": "TAKEAWAY | DINE_IN | DELIVERY",
    "discount": { "type": "PERCENT | FLAT", "value": 0, "approvedBy": "string" },
    "customerPhone": "9876543210",
    "redeemPoints": 0,
    "couponCode": "string",
    "voucherCode": "string",
    "removeAutoCoupon": false,
    "applyTierDiscount": false
  }
  ```
- **Response (`200`)**:
  Includes `lineItems`, `subtotalINR`, `gstBreakup`, `totalGSTINR`, `grandTotalINR`, `roundOff`, `appliedCoupon`, `couponEvaluation`, `appliedVoucher`, `voucherEvaluation`, `suggestedAddition`, `couponSuggestions`, `autoApplyCoupon`, `activeVouchers`, `claimableRewards`, `stampsPreview`, `wallet` (`enabled, status, availableINR, paidINR, giftINR, bonusINR, heldINR, maxUsableINR, branchAllowed, otpRequired, otpThresholdINR`), `pipeline` (`subtotalINR, couponDiscountINR, couponApplied, voucherDiscountINR, voucherApplied, tierDiscountINR, droppedDiscount, pointsDiscountINR, redeemedPoints, maxRedeemablePoints, manualDiscountINR, totalDiscountINR, netAfterDiscountsINR, redemptionError?, redemptionMaxAllowedPoints?`), `customer`, `isLoyaltyEnabled`, `pointsPerRupeeRedemption`, `minimumRedemptionPoints`, `maxRedemptionPercent`, `tierDiscountPercent`, `earnPreview` (`totalPoints, breakdown`), `maxRedeemablePoints`, `redemptionOtpThresholdPoints`, `maxPointsRedeemedPerCustomerPerDay`, `remainingDailyRedeemPoints`, `dailyCapError`, `expiringSoon`, `insights`, `suggestions`. On `GET /api/billing/preview/:orderId`, `serverPreview` also carries the post-discount totals while legacy top-level totals remain backwards compatible unless `authoritative=1` or discount intents are passed.

### 3. Customer Lookup (`GET /api/billing/customer/:phone`)
- **Query Params**: `subtotalINR`, `couponDiscountINR`.
- **Response (`200`)**:
  `{ found: true, customer, isLoyaltyEnabled, loyaltyPoints, heldPoints, availablePoints, pointsPerRupeeRedemption, minimumRedemptionPoints, maxRedemptionPercent, redemptionValuePerPoint, maxRedeemablePoints, redemptionOtpThresholdPoints, maxPointsRedeemedPerCustomerPerDay, remainingDailyRedeemPoints, tierDiscountPercent, earnPreview, expiringSoon, loyaltyRulesApplied, vouchers, claimableRewards, stampsPreview, wallet, insights, suggestions, lastOrdered }`. Returns `404 { found: false }` if new.

### 4. Coupon & Voucher Validation / Claim
- **`POST /api/billing/coupon/validate` Body**: `{ code, orderId?, lines?, subtotalINR?, customerPhone?, orderType?, applyTierDiscount?, manualDiscountINR?, redeemPoints? }`. Response: `{ coupon, evaluation: { eligible, reasonCode, reasonMessage, discountINR, allocations }, pipeline }`.
- **`GET /api/billing/coupons/eligible` Query**: `orderId?`, `customerPhone?`, `subtotalINR?`, `orderType?`. Response: `{ suggestions, autoApply }`.
- **`POST /api/billing/voucher/validate` Body**: `{ code, orderId?, lines?, subtotalINR?, customerPhone?, orderType?, redeemPoints?, manualDiscountINR? }`. Response: `{ code, voucher, evaluation: { eligible, reasonCode, reasonMessage, discountINR, allocations, suggestedAddition? }, pipeline }`.
- **`POST /api/billing/rewards/:rewardId/claim` Body**: `{ customerPhone, idempotencyKey? }`. Response (`201` new / `200` alreadyClaimed): `{ voucher, newBalance, alreadyClaimed }`.

### 5. POS OTP (Wallet Spend & Points Redemption)
- **`POST /api/billing/wallet/otp/request` Body**: `{ customerPhone, amountINR }`. Response: `{ sent, message }`.
- **`POST /api/billing/wallet/otp/verify` Body**: `{ customerPhone, amountINR, otp }`. Response: `{ walletOtpToken, expiresInSeconds, amountINR }`.
- **`POST /api/loyalty/otp/request` Body**: `{ customerPhone?, customerId?, points }`. Response: `{ sent, message }`.
- **`POST /api/loyalty/otp/verify` Body**: `{ customerPhone?, customerId?, points, otp }`. Response: `{ pointsOtpToken, expiresInSeconds, points }`.

### 6. Settle Payment (`POST /api/billing/pay` & `POST /api/billing/direct`)
- **Headers**: `Idempotency-Key: <unique-key>` (or `idempotencyKey` in body). In production without Redis, returns `503` + `Retry-After: 5` (`IDEMPOTENCY_UNAVAILABLE`) unless `IDEMPOTENCY_FAIL_OPEN=true`.
- **`/api/billing/pay` Body**: `{ orderId, paymentMode, payments?, amountPaidINR?, walletAmountINR?, walletOtpToken?, discount?, customerPhone?, customerName?, customerDob?, redeemPoints?, pointsOtpToken?, referralCode?, couponCode?, voucherCode?, removeAutoCoupon?, applyTierDiscount?, additionalItems?, additionalRetailItems?, sendWhatsApp?, consent?, idempotencyKey? }`.
- **`/api/billing/direct` Body**: `{ items, orderType?, discount?, paymentMode, payments?, amountPaidINR?, walletAmountINR?, walletOtpToken?, customerPhone, customerName, customerDob?, redeemPoints?, pointsOtpToken?, referralCode?, couponCode?, voucherCode?, removeAutoCoupon?, applyTierDiscount?, sendWhatsApp?, sendToKitchen?, consent?, idempotencyKey? }`.
- **Response (`201`)**: `{ invoice, loyaltyInfo, order }` (direct) or `{ invoice, loyaltyInfo }` (pay).

### 7. Customers, Consent, Loyalty Adjust & Manual Voucher
- **`GET /api/customers/:id`**: `{ customer, transactions, orders, insights, suggestions, wallet }`.
- **`GET /api/loyalty/:customerId/transactions`**: `{ transactions, lots, vouchers, stampCards, milestoneGrants, currentBalance, heldPoints, tier, tierValidUntil }`.
- **`POST /api/loyalty/:customerId/adjust`** Body: `{ deltaPoints, reason, idempotencyKey? }` -> `{ customer, transaction }`.
- **`GET /api/customers/:id/consent`**: `{ consentState, legacyFlags, preferredLanguage, entries, suppressions }`.
- **`POST /api/customers/:id/consent`** Body: `{ whatsappMarketing?, whatsappLoyaltyUpdates?, smsMarketing?, smsLoyaltyUpdates?, preferredLanguage?, source?: 'POS' | 'ADMIN' | ... }` -> `{ customer, changedCount }`.
- **`POST /api/customers/:customerId/vouchers/issue`** Body: `{ name, kind: 'FLAT' | 'PERCENT' | 'FREE_ITEM', value, validityDays?, reason, freeItem?, minOrderINR?, idempotencyKey? }` -> `201 { voucher, alreadyIssued? }`.

### 8. Counter Wallet, Gift Cards, Approvals & EOD
- **`GET /api/wallet/plans`**: `{ plans }`.
- **`POST /api/wallet/topup/counter`** Body: `{ customerPhone, customerName?, planId?, amountINR?, method: 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER', paymentRef?, shiftOrRegisterRef?, idempotencyKey }`. Response (`201`/`200`): `{ topup, wallet }`.
- **`POST /api/giftcards/issue`** Body: `{ amountINR, recipient: { name, phone, message? }, paymentMode: 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER', paymentRef?, purchaserPhone?, idempotencyKey }`. Response (`201`/`200`): `{ giftCard: { _id, codeLast4, faceValueINR, status, expiresAt }, code?, alreadyExists }` (`code` plaintext present only on first creation, omitted on idempotent replay).
- **`GET /api/wallet/approvals`** Query: `status?` (`PENDING_APPROVAL`). Response: `{ refundRequests, adjustmentRequests }`.
- **`POST /api/wallet/approvals/:kind/:id/approve`** (`kind`: `REFUND` | `ADJUSTMENT`) -> `{ request }`.
- **`POST /api/wallet/approvals/:kind/:id/reject`** Body: `{ reason }` -> `{ request }`.
- **`GET /api/billing/eod`** Query: `date?` (`YYYY-MM-DD`). Includes `totalRevenue`, `cashCollected`, `cardCollected`, `upiCollected`, `walletCollected`, `walletTopupsCashINR`, `walletTopupsUpiINR`, `walletTopupsCardINR`, `walletTopupsTotalINR`, `totalDiscounts`, `totalGSTCollected`.

### 9. Insights & Alerts
- **`GET /api/insights/overview`** Query: `range` (`7d` | `30d` | `90d` | `365d`) or `from`/`to`, `branch?`. Response: `{ metadata, kpis, previous, deltas, series }`.
- **`GET /api/insights/alerts`** Query: `status?` (`OPEN` | `ACKNOWLEDGED` | `DISMISSED` | `CONFIRMED`), `subjectType?`, `cursor?`, `limit?`. Response: `{ items, nextCursor, hasMore }`.
- **`PATCH /api/insights/alerts/:id`** Body: `{ status: 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED', note? }`. Response: `{ alert }`.

---

## Error Codes, Reason Codes & Limits

### Billing / Loyalty Redemption Errors
- `maxAllowedPoints` (numeric field returned alongside `400` errors when points exceed `maxRedemptionPercent`, available balance, or daily cap).
- `DAILY_REDEEM_CAP_EXCEEDED`: Requested points exceed customer's `maxPointsRedeemedPerCustomerPerDay` remaining quota (`maxAllowedPoints` contains remaining points for today IST).
- `POINTS_OTP_REQUIRED` (`400`): Points >= `redemptionOtpThresholdPoints`; OTP verification required.
- `POINTS_OTP_INVALID` (`401`): OTP token malformed/expired; request new OTP.
- `POINTS_OTP_MISMATCH` (`401`): Token belongs to different restaurant or customer.
- `POINTS_OTP_AMOUNT_MISMATCH` (`401`): Requested `redeemPoints` exceeds OTP-verified points.
- `POINTS_OTP_REPLAYED` (`401`): Single-use `pointsOtpToken` already consumed.
- `INVALID_POINTS` (`400`): Non-positive integer points submitted for OTP.
- `REDEMPTION_FAILED` (`400`): Points fail minimum threshold, balance, or bill percent cap.
- `IDEMPOTENCY_UNAVAILABLE` (`503`, `Retry-After: 5`): Production Redis down for fail-closed payment/wallet/gift card route.

### Wallet & Gift Card Error Codes
- `WALLET_DISABLED` (`400`): Store wallet is disabled.
- `WALLET_FROZEN` (`400`): Customer wallet is frozen (blocks spend, top-up, refund, gift card redeem).
- `WALLET_OTP_REQUIRED` (`400`): Wallet spend exceeds `walletSpendOtpThresholdINR`.
- `WALLET_OTP_INVALID` / `WALLET_OTP_MISMATCH` / `WALLET_OTP_AMOUNT_MISMATCH` / `WALLET_OTP_REPLAYED` (`401`): Wallet spend OTP verification invalid, wrong customer/amount, or already used.
- `INSUFFICIENT_WALLET_BALANCE` (`400`): Requested wallet spend exceeds usable paid + gift + bonus balance.
- `WALLET_CONTENTION` (`409`): Concurrent update conflict; retry safely with same key.
- `PAYMENT_REF_REQUIRED` (`400`): `paymentRef` is mandatory for `UPI_COUNTER` / `CARD_COUNTER` top-ups.
- `SELF_APPROVAL_FORBIDDEN` (`403`): Staff cannot approve their own refund or adjustment request.
- `ALREADY_PROCESSED` (`409`), `REFUND_REQUEST_NOT_FOUND` (`404`), `ADJUSTMENT_REQUEST_NOT_FOUND` (`404`).
- `INVALID_DELTA` / `INVALID_AMOUNT` / `INVALID_PAISE` / `INVALID_PLAN_ID` / `PLAN_NOT_FOUND` / `PLAN_NOT_STARTED` / `PLAN_EXPIRED` / `TIER_REQUIRED` (`400`/`404`).
- `GIFTCARDS_DISABLED` (`400`), `GIFTCARD_NOT_FOUND` (`404`), `INVALID_CODE` (`400`), `ALREADY_REDEEMED` (`400`), `EXPIRED` (`400`), `GIFTCARD_NOT_ACTIVE` (`400`), `ALREADY_REVEALED` (`410`), `CANNOT_REISSUE_GIFTCARD` (`409`).
- `OTP_EXPIRED` / `INVALID_OTP` (`401`), `CUSTOMER_NOT_FOUND` (`404`).
- Limits (from `WalletSettings` & `LoyaltySettings` defaults): `minTopupINR=100`, `maxTopupPerTransactionINR=10000`, `maxTopupPerDayINR=20000`, `maxWalletBalanceINR=20000`, `maxCounterTopupPerDayINR=50000`, `giftCardMinINR=100`, `giftCardMaxINR=10000`, `maxManualAdjustmentPoints=5000`, `maxManualAdjustmentINR=5000`, `maxActiveVouchersPerCustomer=10`, `maxManualVouchersPerDay=20`.

### Coupon Reason Codes (`CouponReasonCode`)
- `ELIGIBLE`: Coupon applies cleanly.
- `NOT_FOUND`: Code does not exist for this restaurant.
- `INACTIVE`: Coupon is disabled.
- `NOT_STARTED`: Current date is before `validFrom`.
- `EXPIRED`: Coupon has passed `validTo`.
- `WRONG_BRANCH`: Coupon is restricted to other branch(es).
- `WRONG_CHANNEL`: Not valid on `POS` / `ONLINE` / `QR` channel.
- `WRONG_ORDER_TYPE`: Not valid for `DINE_IN` / `TAKEAWAY` / `DELIVERY`.
- `OUTSIDE_TIME_WINDOW`: Outside coupon's allowed IST day/time window.
- `MIN_BILL_NOT_MET`: Subtotal does not meet minimum bill amount.
- `NO_ELIGIBLE_ITEMS`: No items in the cart match coupon category/item applicability (or BOGO pair missing).
- `CUSTOMER_REQUIRED`: Customer phone required to validate audience/usage limits.
- `AUDIENCE_MISMATCH`: Customer tier, segment, or assignment does not match target audience.
- `NEW_CUSTOMERS_ONLY`: Restricted to first-time customers.
- `USAGE_LIMIT_REACHED`: Global coupon redemption limit reached.
- `CUSTOMER_LIMIT_REACHED`: Customer has reached per-guest redemption limit.
- `NOT_STACKABLE`: Cannot combine with tier discount or points redemption.
- `ALREADY_APPLIED`: Only one coupon can be applied per order.

### Voucher Reason Codes (`VoucherReasonCode`)
- `ELIGIBLE`: Voucher applies cleanly.
- `VOUCHER_NOT_FOUND`: Voucher code not found.
- `VOUCHER_USED`: Voucher has already been redeemed.
- `VOUCHER_EXPIRED`: Voucher has expired.
- `VOUCHER_VOID`: Voucher was voided by staff.
- `VOUCHER_RESERVED_ELSEWHERE`: Voucher is currently reserved on another open order.
- `NOT_YOUR_VOUCHER`: Voucher belongs to a different customer.
- `FREE_ITEM_NOT_IN_ORDER`: Free-item voucher requires the free item in the cart (check `suggestedAddition`).
- `NO_ELIGIBLE_ITEMS`: No items qualify for voucher applicability.
- `MIN_BILL_NOT_MET`: Subtotal does not meet voucher minimum bill requirement.
- `WRONG_CHANNEL`: Voucher not valid on this channel.
- `WRONG_ORDER_TYPE`: Voucher not valid for this order type.
- `OUTSIDE_TIME_WINDOW`: Voucher outside valid IST days/hours.
