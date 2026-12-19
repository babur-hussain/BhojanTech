# Playbook: Payment Webhook Outage or Late Captures

## Trigger

- Webhook error rate spike (`webhook_outcomes_total{outcome="error"}`), Sentry alerts on `/api/online-orders/webhook`, or customer reports payment deducted in Razorpay while online order / wallet top-up / gift card stays `PENDING`.

## Immediate Checks

1. Verify `RAZORPAY_WEBHOOK_SECRET` matches the active secret configured in the Razorpay Dashboard webhook settings (check both primary and rotated secrets).
2. Confirm API reverse proxy (Nginx) forwards unmodified raw request body (`req.rawBody`) and `x-razorpay-signature` / `x-razorpay-event-id` headers within body size limits (`256kb`).
3. Inspect Sentry events filtered by `webhook` module (zero PII logged) for signature errors vs DB/Redis timeouts.

## Recovery

1. **Late capture while customer awaits credit:** Wait up to 5 minutes or use Razorpay Dashboard -> Webhooks -> **Resend Webhook** (handler is idempotent via `externalEventId` / entity state and honors "payment wins" even if a module flag or kill switch was toggled on after payment started).
2. **If hold/reservation expired before late webhook arrived:** Payment capture still records the transaction safely and opens a `LoyaltyIncident` if an already-voided or expired reservation could not be re-locked; review the incident in Owner Web and either fulfill manually or refund via Razorpay.
3. **Never manually mark `WalletTopup` or `GiftCard` `SUCCEEDED`/`ACTIVE` in MongoDB**; let verified webhook delivery or idempotent capture handler perform ledger credits.
