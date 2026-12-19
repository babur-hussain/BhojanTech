# Manager Approvals Guide — Wallet Requests & Anomaly Alerts

**DRAFT: requires legal review**

## 1. Dual-Approval Queue (`WALLET_APPROVE`)
- Manual wallet adjustments and paid-balance refund requests above store limits enter the **Pending Approvals** queue.
- **No Self-Approval:** You cannot approve your own request (`SELF_APPROVAL_FORBIDDEN`). A different authorized manager/owner must verify the original order/receipt proof before approving.
- Verify the customer phone, reason text, and rupee amount carefully. Re-opening or modifying details requires rejecting and creating a fresh request.

## 2. Reviewing Activity Anomaly Alerts (`Alerts` Tab)
- The nightly scan compares staff and branch metrics against restaurant peers using neutral thresholds (*"unusual compared with peers"*).
- **Important:** An alert is **not proof of wrongdoing** — busy weekend shifts, caterings, or manager overrides frequently trigger benign spikes. Never discipline staff solely from an alert without checking receipts and context.
- For each `OPEN` alert:
  - **Acknowledge:** Seen and under review.
  - **Dismiss (with Note):** Verified legitimate reason (e.g., corporate group discount approved).
  - **Confirm (with Note):** Confirmed training gap, system error, or policy violation escalated to Owner.
