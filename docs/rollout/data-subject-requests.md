# Data Subject Requests (DPDP Act Compliance & Technical Specification)

## 1. Scope of Data Export (`GET /api/customers/:id/data-export`)

Authorization: `OWNER` (or `SUPER_OWNER`) or `LOYALTY_MANAGE` permission, strictly scoped to `req.user.restaurantId` and rate-limited (`export` limiter). Every export writes an `AuditLog` entry (`action: 'CUSTOMER_DATA_EXPORT'`) containing the actor user ID, target customer ID, and exported record counts (no raw PII values in `AuditLog`).

The exported JSON payload isolates strictly a single customer (`restaurantId` + `customerId` + decrypted customer `phone` / `phoneHash` match) and contains:

| Section | Source Collection(s) | Contents Included |
|---|---|---|
| `profile` | `Customer` | Decrypted `phone`, `name`, `email`, `dob`, `birthdayMonth`, `preferredLanguage`, `tier`, `segment`, `totalVisits`, `totalSpend`, `avgOrderValue`, `loyaltyPoints`, `heldPoints`, `referralCode`, `referredBy`, `firstVisitDate`, `lastVisitDate`, `isAnonymized`, `anonymizedAt` |
| `consentsLedger` | `CustomerConsent` | Full append-only consent history (`channel`, `purpose`, `status`, `source`, `noticeVersion`, `at`, `note`) plus suppression flags (`MessageSuppression` boolean state without exposing raw `phoneHash`) |
| `points` | `LoyaltyTransaction`, `LoyaltyLot` | All earn/redeem/reversal/expiry transactions and FIFO lots (`pointsOriginal`, `pointsRemaining`, `status`, `earnedAt`, `expiresAt`) |
| `vouchers` | `RewardVoucher` | All issued/reserved/used/expired/void vouchers (`code`, `source`, `status`, `issuedAt`, `expiresAt`, `usedAt`, `templateSnapshot`) |
| `stampCards` | `StampCard`, `StampEntry` | Stamp progress cards and per-order stamp entries |
| `wallet` | `Wallet`, `WalletTransaction`, `WalletBonusLot` | Bucket balances (`paidINR`, `giftINR`, `bonusINR`, `heldINR`, `totalINR`, `availableINR`, `status`), immutable wallet ledger entries, and promotional bonus lots |
| `giftCards` | `GiftCard` | Gift cards purchased by or redeemed by the customer, plus cards whose masked recipient phone matches the customer (`faceValueINR`, `balanceINR`, `status`, `expiresAt`, `redeemedAt` — `codeHash` is excluded) |
| `ordersAndInvoices` | `Order`, `Invoice` | Order and tax-invoice summaries linked to the customer's decrypted phone number (`invoiceNumber`, `createdAt`, `orderType`, `subtotalINR`, `totalGSTINR`, `discountINR`, `grandTotalINR`, `paymentMode`, `loyaltySnapshot`, `couponSnapshot`, `voucherSnapshot`) |
| `messageLogs` | `MessageLog` | Messaging delivery log (`templateKey`, `channel`, `category`, `status`, `sentAt`, `deliveredAt`, `failedReason`, `createdAt`) |
| `insightsMetrics` | `CustomerMetrics` | Computed engagement metrics (`firstOrderAt`, `lastOrderAt`, `orderCount`, `totalSpendINR`, `aovINR`, `rfm`, `churn`, `clv12mINR`, `preferredDaypart`, `preferredOrderType`, `favoriteCategories`, `favoriteItems`) |

## 2. Scope of Erasure / Anonymisation (`POST /api/customers/:id/anonymize`)

Authorization: `OWNER` (or `SUPER_OWNER`) or `LOYALTY_MANAGE` (Web UI exposes this strictly to `OWNER` / `SUPER_OWNER` inside `CustomerDetailPanel` with a confirmation dialog requiring a `reason` of at least 10 characters and `confirm: true`).

### Pre-flight Blocking Guards (`409 ANONYMIZE_BLOCKED`)
Anonymisation is refused if **any** of the following hold:
1. **Unsettled wallet balance**: `wallet.paidPaise + wallet.giftPaise + wallet.bonusPaise > 0`, **unless** a `WalletRefundRequest` with `status: 'PAID'` or `'APPROVED'` covers the refundable balance (`paidPaise + giftPaise`). Wait: promotional bonus balance only requires `paidPaise + giftPaise === 0` or approved/paid refund request. If any active balance lacks an approved/paid refund path, return `409` with remaining balance INR.
2. **Open holds or reservations**: Any `LoyaltyHold` (`status: 'HELD'`), `WalletHold` (`status: 'HELD'`), `RewardVoucher` (`status: 'RESERVED'`), or `CouponRedemption` (`status: 'RESERVED'` for this customer).
3. **Unpaid orders**: Any non-cancelled `Order` for this customer (`restaurantId`, matching `customerPhone`, `status: { $nin: ['CANCELLED'] }`, `paymentStatus: { $ne: 'PAID' }` and `status: { $nin: ['PAID', 'COMPLETED'] }`).

### Mutations Applied (Idempotent)
1. **PII Replacement on `Customer`**:
   - Captures the customer's pre-anonymisation `phoneHash` before modifying `phone`.
   - Sets `name = "Anonymized Customer"`, `phone = "ANON_<last8OfCustomerId>"`, `phoneLast4 = "0000"`, re-computes `phoneHash` on the pseudonym so lookup/indexes remain valid without colliding, unsets `email`, `dob`, `birthdayMonth`, `favoriteItems`, `preferredLanguage`, `otp`, `otpExpiresAt`, clears `notes = ""`, sets `referralCode = "ANON_<last8OfCustomerId>"`, unsets `referredBy`, and marks `isAnonymized: true`, `anonymizedAt: now`.
2. **Consent Withdrawal**:
   - Sets `smsOptIn = false`, `whatsappOptIn = false`, and sets all channels/purposes in `Customer.consentState` (`WHATSAPP` and `SMS` × `MARKETING`, `LOYALTY_UPDATES`, `TRANSACTIONAL`) to `'WITHDRAWN'`.
   - Appends `'WITHDRAWN'` records to `CustomerConsent` (`source: 'ADMIN'`, `note: 'DPDP anonymisation'`).
3. **Permanent Messaging Suppression**:
   - Upserts `MessageSuppression` rows (`channel: 'WHATSAPP'` and `'SMS'`, `reason: 'OPT_OUT'`, `note: 'DPDP customer anonymisation'`) keyed by `(restaurantId, originalPhoneHash, channel)` AND cancels any pending `SCHEDULED` `JourneyEnrollment` rows (`status: 'CANCELLED'`, `reasonCode: 'ANONYMIZED'`). This ensures the original phone number is never messaged again even if referenced externally or by queued jobs.
4. **Derived Insights Removal**:
   - Deletes `CustomerMetrics` for `{ restaurantId, customerId }` and invalidates Insights caches.
5. **Audit Trail**:
   - Writes `AuditLog` (`action: 'CUSTOMER_ANONYMIZED'`, `targetType: 'CUSTOMER'`, `targetId: customer._id`, metadata with `reason` string length / sanitized reason — zero PII).

## 3. Retained Financial & Tax Records (and Remaining PII Fields)

Accounting and tax records are **retained** (never deleted or mutated during anonymisation) to preserve statutory GST audit trails, double-entry ledger reconciliation, and financial integrity:
- **Retained collections**: `Invoice`, `Order`, `LoyaltyTransaction`, `LoyaltyLot`, `WalletTransaction`, `WalletRefundRequest`, `CouponRedemption`, `RewardVoucher` (status/redemption links), `AuditLog`.
- **Exact `Invoice` fields that still carry customer phone / identity after customer anonymisation**:
  - `Invoice.customerPhone` (plain string saved at invoice creation time)
  - `Invoice.customerName` (plain string saved at invoice creation time)
- **Other retained collections still carrying the historical phone string**:
  - `Order.customerPhone` and `Order.customerName`
  - `GiftCard.recipient.phone` and `GiftCard.purchaserPhone`

## 4. Open Legal Questions for Owner's Counsel

1. **B2C Tax Invoice Phone Scrubbing vs. Statutory Retention**: Under Indian GST law (Section 36 CGST Act) invoices must be retained for 72 months from due date of annual return, and customer phone numbers are not mandatory on B2C tax invoices below ₹50,000 unless requested. Should the anonymisation flow redact `Invoice.customerPhone` / `Invoice.customerName` after a configurable period or keep them intact under DPDP Section 17 ("compliance with any law for the time being in force")?
2. **Wallet Breakage on Erasure**: When a customer requests DPDP erasure while holding unclaimed promotional `bonusPaise` vs. refundable `paidPaise`, should promotional bonus require forfeiture consent or automatic expiry prior to anonymisation?
3. **Audit Log Retention Period**: Does keeping `AuditLog` entries linked to `customerId` (pseudonymised customer `_id`) require a fixed retention TTL once statutory limitation periods expire?
4. **Multi-Restaurant Suppression**: BhojanTech isolates `phoneHash` suppression per `restaurantId`; confirm whether franchise owners sharing a legal entity expect cross-branch vs. cross-restaurant opt-out propagation.
