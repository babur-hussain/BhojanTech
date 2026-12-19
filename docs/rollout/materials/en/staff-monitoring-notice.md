# Staff Notice — Operational Activity & Anomaly Alerts

**DRAFT: requires legal review**

**To:** All POS Cashiers, Waiters, Shift Supervisors, and Branch Managers  
**From:** Management, `<Restaurant Legal Entity Name>`

## Purpose

To protect guest balances, prevent accidental billing errors, and maintain financial transparency across cash drawers, discounts, manual vouchers, wallets, and gift cards, our POS platform generates an automated summary of operational metrics across staff shifts (`GET /insights/staff`, nightly `LoyaltyAlert` scan).

## How Alerts Work (Important Assurances)

1. **Automated Comparison Only:** The system compares counts and amounts (such as manual discounts, settled-bill edits, post-payment cancellations, manual point/wallet adjustments, and counter top-up reversals) against restaurant-wide peer medians using neutral statistical thresholds (*"unusual compared with peers"*).
2. **Never Auto-Blocks or Punishes:** Alerts **do not** block your POS terminal, revoke access, or deduct pay automatically.
3. **Human Review Required:** Every alert is reviewed in context by a Manager or Owner (checking shift rushes, large group bills, manager-approved comps, or guest change requests) and marked **Acknowledge**, **Dismiss (with note)**, or **Confirm (with note)**.
4. **Preventive Protections for Staff:** High-value points redemptions and wallet spends use guest SMS OTP verification, and wallet refunds/adjustments require two separate staff users (no self-approval), protecting you against false blame or unauthorized terminal use.
5. **Questions:** If you observe an unauthorized bill or misplaced unlocked terminal, notify your Shift Supervisor immediately.
