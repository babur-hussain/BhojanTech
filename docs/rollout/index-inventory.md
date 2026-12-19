# Production Index Inventory & Rollout Policy

Every index added across Mongoose models since `main`, its uniqueness/partial/TTL properties, query rationale, and safe production rollout sequence.

## Production Rollout Order (Mandatory)

1. **Disable `autoIndex` in production**: `NODE_ENV=production` defaults `MONGO_AUTO_INDEX=false` (`apps/backend/src/config/db.ts`). Never enable automatic index builds during web process startup.
2. **Preflight duplicates (READ-ONLY)**:
   ```bash
   pnpm --filter @restaurant/backend exec tsx scripts/preflight-indexes.ts
   ```
   Verify `duplicateViolations: 0` across all unique and partial-unique indexes and inspect collection sizes / build effort estimates.
3. **Remediate any duplicate rows** cleanly before creating unique indexes (merge or mark superseded records with distinct keys; never force `dropDups`).
4. **Dry-run & apply indexes during a low-traffic window**:
   ```bash
   pnpm --filter @restaurant/backend exec tsx scripts/sync-indexes.ts --dry-run
   pnpm --filter @restaurant/backend exec tsx scripts/sync-indexes.ts --apply
   ```
   `sync-indexes.ts` **never drops** existing indexes automatically; extra indexes are only listed for human review.
5. **Deploy application code**, verify `GET /ops/readiness` reports `expectedIndexes: PASS`, and monitor `GET /metrics`.

---

## Index Inventory (Since `main`)

| Collection (`Model`) | Keys | Unique | Partial / Sparse | TTL | Reason |
| --- | --- | --- | --- | --- | --- |
| `alerts` (`Alert`) | `{ restaurantId: 1, kind: 1, 'subject.type': 1, 'subject.id': 1, 'window.days': 1, 'window.endDate': 1 }` | Yes | — | — | Dedupe nightly anomaly scans by kind/subject/window |
| `alerts` (`Alert`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Paginated open/reviewed alerts list |
| `alerts` (`Alert`) | `{ restaurantId: 1, 'subject.type': 1, 'subject.id': 1, status: 1 }` | No | — | — | Subject alert history lookup |
| `auditlogs` (`AuditLog`) | `{ restaurantId: 1, action: 1, at: -1 }` | No | — | — | Audited admin actions & CSV export trail |
| `campaignrecipients` (`CampaignRecipient`) | `{ restaurantId: 1, respondedAt: -1 }` | No | — | — | Attributed campaign conversion reports |
| `coupons` (`Coupon`) | `{ restaurantId: 1, code: 1 }` | Yes | `partialFilterExpression: { code: { $type: 'string' } }` | — | Unique coupon code per restaurant when typed code exists |
| `coupons` (`Coupon`) | `{ restaurantId: 1, isActive: 1, autoApply: 1, visibility: 1 }` | No | — | — | Fast POS/checkout eligible auto-apply lookup |
| `coupons` (`Coupon`) | `{ restaurantId: 1, validFrom: 1, validTo: 1 }` | No | — | — | Active window & expiring coupon scans |
| `couponcodes` (`CouponCode`) | `{ restaurantId: 1, code: 1 }` | Yes | — | — | Unique generated single-use coupon code |
| `couponcodes` (`CouponCode`) | `{ couponId: 1, status: 1, _id: -1 }` | No | — | — | Code pool management cursor queries |
| `couponcodes` (`CouponCode`) | `{ restaurantId: 1, assignedCustomerId: 1, status: 1 }` | No | — | — | Customer-assigned promo codes |
| `couponcustomerusages` (`CouponCustomerUsage`) | `{ couponId: 1, customerId: 1 }` | Yes | — | — | Atomic per-customer coupon usage cap enforcement |
| `couponcustomerusages` (`CouponCustomerUsage`) | `{ restaurantId: 1, couponId: 1 }` | No | — | — | Tenant-scoped usage analytics |
| `couponredemptions` (`CouponRedemption`) | `{ idempotencyKey: 1 }` | Yes | — | — | Idempotent reserve/capture/release transitions |
| `couponredemptions` (`CouponRedemption`) | `{ restaurantId: 1, couponId: 1, createdAt: -1 }` | No | — | — | Offer ROI & redemption history |
| `couponredemptions` (`CouponRedemption`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Status breakdown & open reservation checks |
| `couponredemptions` (`CouponRedemption`) | `{ status: 1, expiresAt: 1 }` | No | — | — | Backstop sweep of expired `RESERVED` coupons |
| `couponredemptions` (`CouponRedemption`) | `{ orderId: 1 }` | No | — | — | Order payment webhook capture & cancellation reversal |
| `customers` (`Customer`) | `{ restaurantId: 1, createdAt: -1 }` | No | — | — | Nightly anomaly referral burst detection & new signups |
| `customers` (`Customer`) | `{ restaurantId: 1, lastVisitDate: -1 }` | No | — | — | Win-back journey lapsed customer queries |
| `customerconsents` (`CustomerConsent`) | `{ restaurantId: 1, customerId: 1, channel: 1, purpose: 1, at: -1 }` | No | — | — | Append-only DPDP/WhatsApp consent ledger lookup |
| `customerconsents` (`CustomerConsent`) | `{ restaurantId: 1, at: -1 }` | No | — | — | Recent consent audit log |
| `customermetrics` (`CustomerMetrics`) | `{ restaurantId: 1, customerId: 1 }` | Yes | — | — | Single derived RFM/churn/CLV doc per customer |
| `customermetrics` (`CustomerMetrics`) | `{ restaurantId: 1, 'rfm.segment': 1 }` | No | — | — | Segment breakdown & campaign targeting |
| `customermetrics` (`CustomerMetrics`) | `{ restaurantId: 1, 'churn.level': 1 }` | No | — | — | Churn risk filtering |
| `customermetrics` (`CustomerMetrics`) | `{ restaurantId: 1, 'rfm.segment': 1, 'churn.level': 1, totalSpendINR: -1 }` | No | — | — | Paginated Insights customers directory |
| `customermetrics` (`CustomerMetrics`) | `{ restaurantId: 1, lastOrderAt: -1 }` | No | — | — | Nightly cursor recompute for time-decayed churn/RFM |
| `giftcards` (`GiftCard`) | `{ restaurantId: 1, codeHash: 1 }` | Yes | `codeHash: { $type: 'string' }` | — | Collision-free hashed gift card lookup |
| `giftcards` (`GiftCard`) | `{ restaurantId: 1, status: 1, expiresAt: 1 }` | No | — | — | Tenant gift card expiry/listing |
| `giftcards` (`GiftCard`) | `{ restaurantId: 1, idempotencyKey: 1 }` | Yes | `sparse: true` | — | Idempotent gift card issue/purchase |
| `giftcards` (`GiftCard`) | `{ status: 1, expiresAt: 1 }` | No | — | — | Nightly expiry sweep & expiring-soon warnings |
| `insightnarratives` (`InsightNarrative`) | `{ restaurantId: 1, inputHash: 1 }` | Yes | — | — | Dedupe cached AI weekly summaries by metric hash |
| `insightnarratives` (`InsightNarrative`) | `{ restaurantId: 1, createdAt: -1 }` | No | — | — | Latest AI summaries per restaurant |
| `invoices` (`Invoice`) | `{ restaurantId: 1, createdAt: -1 }` | No | — | — | Insights snapshots, EOD, anomaly staff scans |
| `invoices` (`Invoice`) | `{ restaurantId: 1, customerPhone: 1, createdAt: -1 }` | No | — | — | Customer billing history |
| `journeys` (`Journey`) | `{ restaurantId: 1, key: 1 }` | Yes | — | — | Unique built-in journey config per restaurant |
| `journeys` (`Journey`) | `{ restaurantId: 1, isEnabled: 1 }` | No | — | — | Win-back cron & active trigger lookup |
| `journeyenrollments` (`JourneyEnrollment`) | `{ journeyId: 1, customerId: 1, occurrenceKey: 1 }` | Yes | — | — | Idempotent journey enrollment guard |
| `journeyenrollments` (`JourneyEnrollment`) | `{ restaurantId: 1, customerId: 1, status: 1, sentAt: -1 }` | No | — | — | Frequency cap & attribution window queries |
| `journeyenrollments` (`JourneyEnrollment`) | `{ restaurantId: 1, journeyId: 1, status: 1, createdAt: -1 }` | No | — | — | Failure-spike monitor & journey stats |
| `journeyenrollments` (`JourneyEnrollment`) | `{ restaurantId: 1, 'converted.at': -1 }` | No | — | — | Attribution reporting |
| `loyaltydailysnapshots` (`LoyaltyDailySnapshot`) | `{ restaurantId: 1, branchId: 1, date: 1 }` | Yes | — | — | Idempotent daily IST snapshot upsert |
| `loyaltydailysnapshots` (`LoyaltyDailySnapshot`) | `{ restaurantId: 1, date: -1 }` | No | — | — | Long-range Insights overview/cohort series |
| `loyaltyholds` (`LoyaltyHold`) | `{ idempotencyKey: 1 }` | Yes | — | — | Idempotent online points redemption hold |
| `loyaltyholds` (`LoyaltyHold`) | `{ customerId: 1, status: 1 }` | No | — | — | Sum `HELD` points per customer |
| `loyaltyholds` (`LoyaltyHold`) | `{ status: 1, expiresAt: 1 }` | No | — | — | Backstop hold expiry sweep |
| `loyaltyincidents` (`LoyaltyIncident`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Open/resolved anomaly, giftcard reveal & dispute incidents |
| `loyaltyincidents` (`LoyaltyIncident`) | `{ restaurantId: 1, externalEventId: 1 }` | Yes | `externalEventId: { $type: 'string' }` | — | Idempotent dedupe for Razorpay refund/dispute webhook events |
| `orders` (`Order`) | `{ razorpayOrderId: 1 }` / `{ razorpayPaymentId: 1 }` | No | `sparse: true` | — | Lookup online orders on external refund/dispute webhooks |
| `loyaltylots` (`LoyaltyLot`) | `{ customerId: 1, status: 1, expiresAt: 1 }` | No | — | — | FIFO points consumption & expiring lots |
| `loyaltylots` (`LoyaltyLot`) | `{ restaurantId: 1, status: 1, expiresAt: 1 }` | No | — | — | Nightly points expiry batch sweep |
| `loyaltymilestones` (`LoyaltyMilestone`) | `{ restaurantId: 1, isActive: 1 }` | No | — | — | Active visit/spend/birthday milestone evaluation |
| `loyaltyrewards` (`LoyaltyReward`) | `{ restaurantId: 1, isActive: 1, sortOrder: 1 }` | No | — | — | Rewards catalog display |
| `loyaltyrules` (`LoyaltyRule`) | `{ restaurantId: 1, isActive: 1, priority: 1 }` | No | — | — | Dynamic billing earn/bonus rules ordered by priority |
| `loyaltyspendentries` (`LoyaltySpendEntry`) | `{ restaurantId: 1, orderId: 1 }` | Yes | — | — | Idempotent rolling-window qualifying spend per order |
| `loyaltyspendentries` (`LoyaltySpendEntry`) | `{ restaurantId: 1, customerId: 1, at: -1 }` | No | — | — | Rolling spend tier window aggregation |
| `loyaltytransactions` (`LoyaltyTransaction`) | `{ customerId: 1, createdAt: -1 }` | No | — | — | Cursor-paginated customer points ledger |
| `loyaltytransactions` (`LoyaltyTransaction`) | `{ restaurantId: 1, createdAt: -1 }` | No | — | — | Restaurant points activity |
| `loyaltytransactions` (`LoyaltyTransaction`) | `{ restaurantId: 1, type: 1, createdAt: -1 }` | No | — | — | Snapshot aggregation & anomaly redemption queries |
| `loyaltytransactions` (`LoyaltyTransaction`) | `{ restaurantId: 1, actorUserId: 1, createdAt: -1 }` | No | — | — | Staff manual adjustment anomaly checks |
| `loyaltytransactions` (`LoyaltyTransaction`) | `{ idempotencyKey: 1 }` | Yes | `sparse: true` | — | Double-credit / double-debit protection |
| `messagelogs` (`MessageLog`) | `{ restaurantId: 1, createdAt: -1 }` | No | — | — | Messaging delivery log & cost snapshot |
| `messagelogs` (`MessageLog`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Failed/delivered status analytics |
| `messagelogs` (`MessageLog`) | `{ restaurantId: 1, customerId: 1, createdAt: -1 }` | No | — | — | Customer timeline & DSR data export |
| `messagelogs` (`MessageLog`) | `{ restaurantId: 1, journeyKey: 1, createdAt: -1 }` | No | — | — | Journey-level delivery metrics |
| `messagesuppressions` (`MessageSuppression`) | `{ restaurantId: 1, phoneHash: 1, channel: 1 }` | Yes | — | — | STOP/OPT_OUT/BOUNCE/anonymized suppression gate |
| `messagesuppressions` (`MessageSuppression`) | `{ restaurantId: 1, at: -1 }` | No | — | — | Suppression audit listing |
| `messagetemplates` (`MessageTemplate`) | `{ restaurantId: 1, key: 1 }` | Yes | — | — | Unique template definition per restaurant & key |
| `messagingsettings` (`MessagingSettings`) | `{ restaurantId: 1 }` | Yes | — | — | Single messaging config per restaurant |
| `milestonegrants` (`MilestoneGrant`) | `{ milestoneId: 1, customerId: 1, occurrenceKey: 1 }` | Yes | — | — | One-time / per-year milestone grant idempotency |
| `milestonegrants` (`MilestoneGrant`) | `{ restaurantId: 1, customerId: 1, at: -1 }` | No | — | — | Customer milestone grant history |
| `orders` (`Order`) | `{ restaurantId: 1, createdAt: -1 }` | No | — | — | Insights overview & anomaly order checks |
| `orders` (`Order`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Paid/cancelled operational views |
| `orders` (`Order`) | `{ restaurantId: 1, customerPhone: 1, createdAt: -1 }` | No | — | — | Customer order history |
| `rewardvouchers` (`RewardVoucher`) | `{ restaurantId: 1, code: 1 }` | Yes | — | — | Unique voucher code lookup at POS/checkout |
| `rewardvouchers` (`RewardVoucher`) | `{ restaurantId: 1, customerId: 1, status: 1, expiresAt: 1 }` | No | — | — | Customer active/expiring vouchers |
| `rewardvouchers` (`RewardVoucher`) | `{ status: 1, expiresAt: 1 }` | No | — | — | Nightly voucher expiry job |
| `rewardvouchers` (`RewardVoucher`) | `{ status: 1, reservedUntil: 1 }` | No | — | — | Backstop sweep of expired voucher reservations |
| `rewardvouchers` (`RewardVoucher`) | `{ idempotencyKey: 1 }` | Yes | `sparse: true` | — | Idempotent reward claims & manual issuance |
| `rewardvouchers` (`RewardVoucher`) | `{ restaurantId: 1, issuedBy: 1, issuedAt: -1 }` | No | — | — | Staff manual voucher cap & anomaly scan |
| `rewardvouchers` (`RewardVoucher`) | `{ restaurantId: 1, status: 1, usedAt: -1 }` | No | — | — | Insights snapshot voucher usage |
| `rewardvouchers` (`RewardVoucher`) | `{ restaurantId: 1, rewardId: 1, customerId: 1, issuedAt: -1 }` | No | — | — | Reward claim cooldown & frequency checks |
| `stampcards` (`StampCard`) | `{ restaurantId: 1, customerId: 1, programId: 1 }` | Yes | `partialFilterExpression: { status: 'ACTIVE' }` | — | At most one `ACTIVE` stamp card per customer+program |
| `stampcards` (`StampCard`) | `{ restaurantId: 1, customerId: 1, programId: 1, cardNumber: -1 }` | No | — | — | Card sequence & card history |
| `stampcards` (`StampCard`) | `{ restaurantId: 1, status: 1, expiresAt: 1 }` | No | — | — | Stamp card expiry |
| `stampcards` (`StampCard`) | `{ restaurantId: 1, completedAt: -1 }` | No | — | — | Daily snapshot completed stamp card count |
| `stampentries` (`StampEntry`) | `{ programId: 1, orderId: 1 }` | Yes | — | — | Exactly one stamp earn entry per program+order |
| `stampentries` (`StampEntry`) | `{ cardId: 1, at: -1 }` | No | — | — | Stamp card entry audit |
| `stampentries` (`StampEntry`) | `{ restaurantId: 1, customerId: 1, programId: 1, at: -1 }` | No | — | — | Per-customer rate / cooldown inspection |
| `stampentries` (`StampEntry`) | `{ restaurantId: 1, at: -1 }` | No | — | — | Daily snapshot stamps added |
| `stampentries` (`StampEntry`) | `{ restaurantId: 1, orderId: 1 }` | No | — | — | Order cancellation stamp reversal |
| `stampprograms` (`StampProgram`) | `{ restaurantId: 1, isActive: 1 }` | No | — | — | Active stamp programs evaluation |
| `tiertransitions` (`TierTransition`) | `{ restaurantId: 1, date: 1, direction: 1 }` | No | — | — | Insights daily upgrades/downgrades snapshot |
| `tiertransitions` (`TierTransition`) | `{ restaurantId: 1, branchId: 1, date: 1 }` | No | — | — | Branch-scoped tier transition metrics |
| `wallets` (`Wallet`) | `{ restaurantId: 1, customerId: 1 }` | Yes | — | — | Single wallet per customer per restaurant |
| `wallets` (`Wallet`) | `{ restaurantId: 1, status: 1 }` | No | — | — | Frozen wallet filtering |
| `walletadjustmentrequests` (`WalletAdjustmentRequest`) | `{ idempotencyKey: 1 }` | Yes | — | — | Idempotent dual-control adjustment requests |
| `walletadjustmentrequests` (`WalletAdjustmentRequest`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Pending approvals queue |
| `walletbonuslots` (`WalletBonusLot`) | `{ customerId: 1, status: 1, expiresAt: 1 }` | No | — | — | FIFO bonus consumption on wallet spend |
| `walletbonuslots` (`WalletBonusLot`) | `{ restaurantId: 1, status: 1, expiresAt: 1 }` | No | — | — | Nightly bonus lot expiry job |
| `walletholds` (`WalletHold`) | `{ idempotencyKey: 1 }` | Yes | — | — | Idempotent online checkout wallet hold |
| `walletholds` (`WalletHold`) | `{ restaurantId: 1, orderId: 1 }` | No | — | — | Webhook capture & cancellation hold release |
| `walletholds` (`WalletHold`) | `{ status: 1, expiresAt: 1 }` | No | — | — | Backstop hold expiry sweep |
| `walletholds` (`WalletHold`) | `{ restaurantId: 1, customerId: 1, status: 1 }` | No | — | — | Sum active `HELD` holds per customer |
| `walletrefundrequests` (`WalletRefundRequest`) | `{ idempotencyKey: 1 }` | Yes | — | — | Idempotent wallet refund requests |
| `walletrefundrequests` (`WalletRefundRequest`) | `{ restaurantId: 1, status: 1, createdAt: -1 }` | No | — | — | Pending refund approvals queue |
| `walletsettings` (`WalletSettings`) | `{ restaurantId: 1 }` | Yes | — | — | Single wallet config per restaurant |
| `wallettopups` (`WalletTopup`) | `{ idempotencyKey: 1 }` | Yes | — | — | Idempotent counter & online top-up records |
| `wallettopups` (`WalletTopup`) | `{ restaurantId: 1, customerId: 1, createdAt: -1 }` | No | — | — | Customer top-up daily caps |
| `wallettopups` (`WalletTopup`) | `{ status: 1, expiresAt: 1 }` | No | — | — | Pending top-up expiry sweep |
| `wallettopups` (`WalletTopup`) | `{ restaurantId: 1, collectedByUserId: 1, createdAt: -1 }` | No | — | — | Shift & daily counter top-up cap checks |
| `wallettopups` (`WalletTopup`) | `{ razorpayOrderId: 1 }` | No | — | — | Razorpay webhook & refund/dispute lookup |
| `wallettopupplans` (`WalletTopupPlan`) | `{ restaurantId: 1, isActive: 1, sortOrder: 1 }` | No | — | — | Top-up plan storefront & POS display |
| `wallettransactions` (`WalletTransaction`) | `{ idempotencyKey: 1 }` | Yes | — | — | Double-credit / double-debit protection |
| `wallettransactions` (`WalletTransaction`) | `{ restaurantId: 1, customerId: 1, at: -1 }` | No | — | — | Customer wallet ledger pagination |
| `wallettransactions` (`WalletTransaction`) | `{ restaurantId: 1, type: 1, at: -1 }` | No | — | — | Top-up/spend/reversal reporting & snapshots |
| `wallettransactions` (`WalletTransaction`) | `{ restaurantId: 1, actorUserId: 1, at: -1 }` | No | — | — | Anomaly scans for reversals/adjustments |
| `wallettransactions` (`WalletTransaction`) | `{ restaurantId: 1, orderId: 1 }` | No | — | — | Order payment & reversal reconciliation |
| `loyaltydaily...` / TTL | — | — | — | None | No schema uses MongoDB TTL (`expireAfterSeconds`); expiry lifecycle is handled explicitly via IST crons & BullMQ delayed jobs to write audit/ledger reversal rows. |
