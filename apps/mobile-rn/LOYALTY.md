# Mobile Loyalty, Offers, Wallet, Gift Cards & Insights Architecture

This document describes the loyalty, offers, wallet, gift card, consent, and operational insights implementation in `apps/mobile-rn`.

---

## 1. Architecture: Intent vs Server-Authoritative Numbers

`apps/mobile-rn` **never performs discount, tier, points-to-rupee, GST, earn, or cap calculations on device** (when connected to a v1-capable backend).

1. **Device Holds User Intent Only**:
   `useBillOffers(tabId, context)` (`src/loyalty/useBillOffers.ts`) stores per-tab intent:
   - `customerPhone`, `customerName`
   - `redeemPointsInput`, `applyTierDiscount`
   - `couponCode`, `voucherCode`, `removeAutoCoupon`
   - `walletAmountInput`, in-memory `walletOtpToken`, in-memory `pointsOtpToken`
   - `referralCode`, `consent` (`ConsentSelection` defaulting to unticked)
2. **Server Computes All Numbers**:
   - Cart, customer, or offer intent changes debounce for **300 ms**, abort any prior in-flight request (`AbortController`), and tag each request with a monotonically increasing sequence number (`latestReqSeq`) so out-of-order stale responses are discarded (`PREVIEW_SUCCESS` sequence guard).
   - Direct/takeaway checkouts call `POST /api/billing/preview-direct`; open table bills call `GET /api/billing/preview/:orderId?authoritative=1`.
   - Before settlement, if the preview is dirty (cart/intent changed) or older than **60 seconds** (`PREVIEW_TTL_MS = 60_000`), `ensureFreshPreview()` forces a fresh server preview.
3. **Settlement & Idempotency Lifecycle**:
   - Each bill tab maintains an `idempotencyKey` sent in both `Idempotency-Key` header and request body.
   - Rotating triggers: `PAYMENT_SUCCESS` or material payload change (`SYNC_PAYLOAD_SIGNATURE`).
   - On timeout / 503 / network error, `runPaymentWithIdempotency()` surfaces `"Checking payment status… retrying safely."` and retries with the **exact same `idempotencyKey`**.
   - On `400` validation errors (including `reasonCode` or `maxAllowedPoints`), the hook clears invalid single-use OTP tokens if applicable and immediately triggers a fresh server preview.

---

## 2. Hook & Screen / Panel Map

| Surface / File | Purpose |
| --- | --- |
| `src/loyalty/capabilitiesStore.ts` | Loads `GET /api/me/capabilities` after login & branch switch; registers `clearAllLoyaltySessionState()`. Falls back to `legacyMode = true` on HTTP `404`. |
| `src/loyalty/useBillOffers.ts` | Reducer-backed per-tab intent state, debounced preview, mutual exclusivity, stale guard, idempotency retry lifecycle. |
| `src/loyalty/components/LoyaltyPanel.tsx` | Tier, available/held points, expiring badge, earn preview, MAX-clamped redeem input, tier toggle, referral input, points OTP (`OtpVerificationCard`). Supports `canRedeem={false}` read-only view for waiters without billing/discount permissions. |
| `src/loyalty/components/OffersPanel.tsx` | Unified coupon & voucher entry (enforces mutual exclusivity with notice), auto-applied badge + remove, suggestion chips, active vouchers, claimable rewards, free-item Add CTA. |
| `src/loyalty/components/StampsLine.tsx` | Stamp card progress dots & pending completion indicator. |
| `src/loyalty/components/WalletPanel.tsx` | Paid/Gift/Bonus/Held buckets, frozen/branch-blocked banners, MAX-clamped spend input, split info, wallet spend OTP (`OtpVerificationCard`). |
| `src/loyalty/components/ConsentCapture.tsx` | Unticked promo & loyalty WhatsApp/SMS checkboxes + consent notice + EN/HI language selector. |
| `src/loyalty/components/SuggestionChips.tsx` | NBO suggestions + permission-gated `Issue Voucher` action (`LOYALTY_MANAGE` / `SETTINGS_MANAGE`). |
| `src/components/NewBillModal.tsx` | Multi-tab POS integration using `useBillOffers(activeTab.id, ...)`; manual discount approval threshold remains strictly separated from coupon/tier/points discounts. |
| `src/screens/owner/DirectPOSScreen.tsx` | Counter checkout parity with `useBillOffers('direct_pos', ...)` and all capability-gated panels. |
| `src/screens/waiter/BillingScreen.tsx` | Shows tier/balance/earn preview to waiters; redemption/offers/wallet enabled only when role permissions match web (`INVOICE_CREATE`, `APPLY_DISCOUNT`, `LOYALTY_MANAGE`, `SETTINGS_MANAGE`). |
| `src/screens/owner/CustomersScreen.tsx` | Phone masking unless `ANALYTICS_EXPORT`/`LOYALTY_MANAGE`/`WALLET_MANAGE`/`SETTINGS_MANAGE`, expiring lots, vouchers, stamp cards, consent editor, permission-gated insights, Adjust Points & Gift Voucher actions, cursor-paginated history. |
| `src/screens/owner/WalletTopupScreen.tsx` | Counter wallet top-ups (`CASH`/`UPI_COUNTER`/`CARD_COUNTER` w/ mandatory `paymentRef`), shareable receipt via RN `Share`. |
| `src/screens/owner/GiftCardIssueScreen.tsx` | Counter gift card issue; displays plaintext `code` once, supports RN `Share`, clears from memory on close, unmount, logout, branch switch, or >30s app background (`AppState`). |
| `src/screens/owner/WalletApprovalsScreen.tsx` | Pending wallet refund/adjustment approvals (`WALLET_APPROVE`), self-approval blocked visually and enforced on backend. |
| `src/screens/owner/LoyaltyOverviewScreen.tsx` | KPIs, View-based revenue/bucket bars, open incidents count, and Alerts review list (`Acknowledge` / `Dismiss` / `Confirm` + note). |
| `src/screens/owner/EODReportScreen.tsx` | Displays `walletCollected` and counter top-up lines (`walletTopupsCashINR`, `walletTopupsUpiINR`, `walletTopupsCardINR`, `walletTopupsTotalINR`). |

---

## 3. Capability Flags & Feature Detection

- Fetched via `GET /api/me/capabilities` (`CapabilitiesResponse`):
  - `flags`: `loyaltyEnabled`, `couponsEnabled`, `rewardsEnabled`, `stampsEnabled`, `walletEnabled`, `giftCardsEnabled`, `messagingEnabled`, `consentCaptureEnabled`.
  - `thresholds`: `redemptionOtpRequired.{points,walletINR}`, `maxRedemptionPercent`, `maxPointsRedeemedPerCustomerPerDay`, `pointsPerRupeeRedemption`, `minimumRedemptionPoints`.
  - `permissions`: authoritative user permissions list (with `DEFAULT_ROLE_PERMISSIONS` fallback in `src/loyalty/permissions.ts`).
- Navigation drawers (`OwnerWorkspace.tsx`, `WaiterWorkspace.tsx`) dynamically show `Loyalty & Alerts`, `Wallet Top-up`, `Issue Gift Card`, and `Wallet Approvals` only when `!legacyMode`, the matching feature flag is enabled, and the user has the required permission.

---

## 4. Offline & Resilience Rules

Audited in `src/services/offline.ts`:

1. **Blocked Mutations (`enqueueAction` & `syncQueue`)**:
   - Endpoints matching `/billing/pay`, `/billing/direct`, `/wallet/`, `/giftcards/`, `/loyalty/.../adjust`, `/loyalty/.../otp`, `/rewards/.../claim`, `/customers/.../consent`, `/customers/.../vouchers/issue` and any payment body containing loyalty/coupon/voucher/wallet intent keys (`redeemPoints`, `couponCode`, `voucherCode`, `walletAmountINR`, `walletOtpToken`, `pointsOtpToken`, `applyTierDiscount`, `referralCode`, `consent`) are **refused** (`OfflineBlockedError` / `OFFLINE_ACTION_BLOCKED`) and skipped/purged if encountered in `syncQueue`.
2. **Legacy Offline Bills**:
   - Settling a plain bill offline without any loyalty/coupon/voucher/wallet field preserves legacy queueing behavior; when synced online, points are awarded server-side idempotently if a customer phone is attached.
3. **Cache Restrictions (`cacheSet`)**:
   - Sensitive keys (`wallet`, `voucher`, `giftcard`, `insight`, `consent`, `otp`) are blocked from MMKV persistence (`BLOCKED_CACHE_KEY_SUBSTRINGS`).
   - Customer lookup hints cached via `cacheCustomerHint` carry a `"Offline cached hint — balances & points may be outdated"` warning label.
4. **Queue Entry IDs**:
   - Generated via `generateOfflineId()` (`timestamp + monotonic counter + random suffix`, using `globalThis.crypto?.randomUUID` when available).

---

## 5. Security & Privacy Rules

- `src/loyalty/safeLogger.ts` masks Indian phone numbers, 6-digit OTPs, JWT tokens, and sensitive fields (`phone`, `otp`, `code`, `voucherCode`, `giftCardCode`, `*OtpToken`, `token`) before logging.
- `walletOtpToken` and `pointsOtpToken` live strictly inside `useBillOffers` memory, invalidate if the entered amount/points increase or phone changes, and clear on payment completion, logout, or branch switch.
- `GiftCardIssueScreen` clears the revealed gift card code on explicit close, screen unmount, session clear (logout/branch switch), or when app returns after > 30 seconds in background.
- Auth `token` and `refreshToken` are stored exclusively in OS Keychain/Keystore via `react-native-keychain` (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), with transparent migration stripping legacy tokens from `AsyncStorage`.
- Zero new native dependencies were added (`Share` uses built-in `react-native`; `react-native-keychain` was already linked in iOS & Android).

---

## 6. Compatibility & Minimum Backend Version

- **Recommended / Full Feature Backend**: Backend exposing `GET /api/me/capabilities` (`apiCapabilityVersion >= 1`) and `POST /api/billing/preview-direct` (`docs/mobile-loyalty-contract.md`).
- **Older Backend Support (`legacyMode`)**:
  - When `GET /api/me/capabilities` returns `404`, `useCapabilitiesStore` sets `legacyMode = true`, disables all new panels and navigation items, and `NewBillModal` / `DirectPOSScreen` / `BillingScreen` preserve pre-existing billing behavior.
- **Old Mobile App vs New Backend**:
  - Backend changes are additive (`serverPreview` added to `GET /api/billing/preview/:orderId` without breaking existing fields).
  - **Known caveat for old builds**: If a restaurant enables a mandatory `redemptionOtpThresholdPoints` limit on the backend, an un-updated mobile client without points OTP support will receive `400 POINTS_OTP_REQUIRED` when redeeming >= threshold; similarly if production Redis is unavailable with fail-closed idempotency, payments return `503 IDEMPOTENCY_UNAVAILABLE`.

---

## 7. Testing Against Staging & Limitations

### Running Automated Unit & Component Tests
```bash
pnpm --filter @restaurant/mobile-rn test
pnpm --filter @restaurant/mobile-rn exec tsc --noEmit
```

### Testing Against Staging Backend
1. Point `API_BASE_URL` in `src/constants/api.ts` (or staging config) to your staging Express server with Redis + Mongo replica set running.
2. Verify `GET /api/me/capabilities` returns expected flags for your test restaurant.
3. Verify offline blocks by toggling Airplane Mode and attempting a counter top-up or bill with points/wallet.

### Known Limitations
- Jest tests execute in Node with RN native modules mocked (`AsyncStorage`, `MMKV`, `Haptics`, `Reanimated`); on-device Android/iOS builds, Metro bundling, UPI deep-link roundtrips, and hardware receipt printing require physical devices or emulators.
- Free-item suggestion auto-add (`OffersPanel.onAddFreeItem`) matches against the menu currently loaded in `useMenuStore`.
