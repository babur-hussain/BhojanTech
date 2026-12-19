# Loyalty Program Design Templates & Cost Worksheet

> [!NOTE]
> The configurations below are **practical operational starting points to calibrate against your own POS unit economics** after 30–60 days of Stage 1–3 data. They make **no claims of industry benchmarks or guaranteed ROI statistics**.

---

## 1. Starting Configurations by Concept

| Parameter | Cafe / Quick-Service (QSR) | Casual Dining | Bakery / Cloud Kitchen |
|---|---|---|---|
| **Typical Ticket & Cadence Profile** | Frequent lower-ticket visits (coffee/snacks) | Moderate frequency, larger group bills | Scheduled treats, festival/bulk orders, delivery-heavy |
| **Earn Rate (`pointsPerRupee`)** | `0.10` (`1 pt` per `Rs 10`; at `1 pt = Rs 0.25`, `2.5%` gross headline) | `0.10` (`1 pt` per `Rs 10`; at `1 pt = Rs 0.40`, `4.0%` gross headline) | `0.05` (`1 pt` per `Rs 20`; at `1 pt = Rs 0.50`, `2.5%` gross headline) |
| **Point Value (`pointsPerRupeeRedemption`)** | `4` (`4 pts = Rs 1`) | `2.5` (`2.5 pts = Rs 1`) | `2` (`2 pts = Rs 1`) |
| **Min Bill for Earn (`minOrderForPoints`)** | `Rs 80` | `Rs 300` | `Rs 200` |
| **Minimum Redeem (`minimumRedemptionPoints`)** | `50` pts (`Rs 12.50` value) | `150` pts (`Rs 60` value) | `100` pts (`Rs 50` value) |
| **Per-Bill Redeem Cap (`maxRedemptionPercent`)** | `25%` | `20%` | `25%` |
| **Daily Customer Redeem Cap** | `400` pts/day | `1000` pts/day | `600` pts/day |
| **POS OTP Threshold (`redemptionOtpThresholdPoints`)** | `100` pts | `150` pts | `100` pts |
| **Points Expiry (`expiryMonths`)** | `6` months | `12` months | `9` months |
| **Tiers (Lifetime or Rolling 12m Spend)** | Member (`0`), Regular (`Rs 2,500`, `0%`), VIP (`Rs 8,000`, `5%` or `1.25x` earn multiplier) | Bronze (`0`), Silver (`Rs 8,000`, `1.25x` earn), Gold (`Rs 25,000`, `1.5x` earn) | Bronze (`0`), Sweet Club (`Rs 5,000`, `1.25x` earn), Patron (`Rs 15,000`, `1.5x` earn) |
| **Stamp Card Program** | **"Buy 6 Beverages >= Rs 120, Get 7th Free / Rs 120 off"** (`PER_VISIT`, 90d card expiry) | **"4 Weekend Dinners >= Rs 800, Get Rs 250 Dessert/Starter Voucher"** (`PER_VISIT`, 120d expiry) | **"5 Orders >= Rs 300, Get Rs 150 Bakery Voucher"** (`PER_VISIT`, 120d expiry) |
| **Coupon Guardrails** | `minBillINR >= Rs 249`, `maxDiscountINR <= Rs 60`, `perCustomerLimit: 1`, disabled on low-margin bottled drinks | `minBillINR >= Rs 799`, `maxDiscountINR <= Rs 150`, valid `Mon–Thu` off-peak (`daysOfWeek`), `withTierDiscount: false` | `minBillINR >= Rs 499`, `maxDiscountINR <= Rs 100`, separate delivery vs takeaway channel rules, no stacking with manual discounts |

---

## 2. Unit Economics & Monthly Cost Worksheet

Use your own historical POS average ticket (`AOV`), active member count (`M`), and visits per month (`V`) to estimate monthly reward liability **before** enabling Stage 1–3.

### Formulas

1. **Effective Gross Earn Rate ($R_{\text{gross}}$):**
   $$R_{\text{gross}} = \frac{\text{pointsPerRupee} \times \text{avgTierMultiplier}}{\text{pointsPerRupeeRedemption}}$$
   *(Example: `0.10` pts/Rs $\times$ `1.0` / `2.5` pts/Rs = `0.04`, i.e., **4.0%** gross earn per rupee spent.)*

2. **Net Effective Reward Rate After Breakage ($R_{\text{net}}$):**
   $$R_{\text{net}} = R_{\text{gross}} \times \rho$$
   where $\rho \in [0, 1]$ is your expected **redemption ratio** ($1 - \text{breakage rate}$, where $\text{breakage} = \text{points never redeemed before expiry}$).

3. **Estimated Monthly Identified Member Revenue ($S_{\text{members}}$):**
   $$S_{\text{members}} = M \times V \times \text{AOV}$$

4. **Estimated Monthly Redeemed Points Cost ($C_{\text{points}}$):**
   $$C_{\text{points}} = S_{\text{members}} \times R_{\text{net}}$$

5. **Total Offer Cost % of Member Revenue (Including Coupons & Vouchers):**
   $$\text{Total Offer Cost \%} = \frac{C_{\text{points}} + C_{\text{coupons}} + C_{\text{vouchers/stamps}}}{S_{\text{members}}} \times 100$$

### Blank Calibration Table (Fill In With Your Outlet Numbers)

| Input / Output Variable | Symbol | Value | Notes |
|---|---|---|---|
| Average Member Bill (INR) | $\text{AOV}$ | `________` | From `GET /insights/overview` |
| Monthly Active Members | $M$ | `________` | Identified customers ordering in 30d |
| Average Member Visits / Month | $V$ | `________` | Total member orders / $M$ |
| Monthly Member Revenue (INR) | $S_{\text{members}} = M \cdot V \cdot \text{AOV}$ | `________` | |
| Gross Earn Rate | $R_{\text{gross}}$ | `________` | `pointsPerRupee / pointsPerRupeeRedemption` |
| Assumed Redemption Ratio (1 - Breakage) | $\rho$ | `________` | Recalibrate monthly from actual `pointsRedeemed / pointsIssued` |
| Monthly Net Points Cost (INR) | $C_{\text{points}} = S_{\text{members}} \cdot R_{\text{gross}} \cdot \rho$ | `________` | Target `2%–4%` of gross margin budget |
| Monthly Coupon + Voucher Cap Budget (INR) | $C_{\text{coupons}} + C_{\text{vouchers}}$ | `________` | Enforced via `offerBudgetPerCustomerQuarterINR` & coupon limits |
| **Estimated Total Program Cost %** | $(C_{\text{total}} / S_{\text{members}}) \times 100$ | `________%` | Keep comfortably inside gross margin contribution |
