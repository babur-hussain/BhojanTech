# Owner Quick Guide — Loyalty, Controls & Insights

**DRAFT: requires legal review**

## Daily Morning Check (5–10 Minutes)
1. Open **Loyalty -> Readiness** (`GET /ops/readiness`) and confirm no red **FAIL** alerts exist (crons ran overnight, Redis/Mongo healthy, invariants clean).
2. Check **Open Incidents** (e.g., Razorpay disputes/refunds, `GIFTCARD_REVEAL_FAILED` requiring reissue, or wallet reconciliation items).
3. Compare yesterday's **Wallet Counter Daily Report** against physical cash drawer & UPI/card batch totals.

## Controls & Safety Switches
- **Preventive Controls:** Configure `redemptionOtpThresholdPoints`, `maxPointsRedeemedPerCustomerPerDay`, and `walletSpendOtpThresholdINR` inside Loyalty/Wallet settings to guard high-value redemptions.
- **Read-Only Insights (`ANALYTICS_VIEW`):** Track Overview KPIs, Cohort retention heatmaps, RFM Segments, Offer ROI (note: attributed revenue shows correlation, not strict causation unless a holdout exists), Branch comparison, and Staff peer comparisons.
- **Exports & Erasure (`OWNER` / `ANALYTICS_EXPORT`):** Raw CSV exports & customer anonymizations are audited permanently; DPDP erasure pseudonymizes personal info and blocks messaging while retaining GST invoice records.
- **Optional AI Summary:** Off by default; sends only aggregate business counts/INR (never customer PII) only after your explicit acknowledgement toggle.
