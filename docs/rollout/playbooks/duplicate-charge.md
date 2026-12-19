# Playbook: Duplicate Charge

## Trigger

- Customer or cashier reports two bills, two wallet debits, or two Razorpay payments for a single order or top-up.

## Investigation

1. Inspect POS logs / Sentry / MongoDB `Invoice` and `WalletTransaction` around the transaction timestamp.
2. Check whether the client retried with **two different `idempotencyKey` values** (e.g., cash/app crash before response) vs a real idempotency bug:
   - Same `idempotencyKey` + same payload -> guaranteed single execution via Redis + DB unique key; returns `409 IDEMPOTENCY_PAYLOAD_MISMATCH` if altered.
   - Mobile `useBillOffers` -> rotates idempotency key only after success or payload change; timeout retries reuse the same key.
3. For Razorpay online duplicate payment: check Razorpay dashboard for two `pay_*` IDs tied to the same or consecutive `order_*` IDs.

## Resolution

1. **Duplicate POS Wallet Spend:** Use `POST /orders/:id/reverse-loyalty` (for cancelled duplicate invoice) OR submit a formal Wallet Refund Request / audited adjustment (`WALLET_MANAGE` + separate `WALLET_APPROVE` approver).
2. **Duplicate Razorpay Payment / Top-Up:** Refund the extra `pay_*` ID inside the Razorpay Dashboard. Razorpay's `refund.processed` webhook automatically triggers idempotent wallet unspent-balance reversal or opens an `ORDER_REFUND_DISPUTE` incident if points/offers must be unwound via `reverse-loyalty`.
3. Communicate refund reference & expected settlement window (5–7 business days for PG refunds) to the customer.
