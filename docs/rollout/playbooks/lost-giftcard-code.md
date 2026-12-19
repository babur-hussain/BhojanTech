# Playbook: Lost Gift Card Code

## Trigger

- Customer online gift card purchase succeeded, Redis 10-minute ephemeral AES-GCM reveal key expired or failed (`revealFailed = true`, `LoyaltyIncident` opened automatically), OR buyer/recipient misplaced the plaintext code of an unredeemed `ACTIVE` card.

## Preconditions & Security Rules

- Plaintext gift card codes are **never stored in MongoDB** (only `GIFTCARD_HMAC_SECRET` HMAC hash and `codeLast4` exist at rest).
- **Never attempt to brute-force or share codes over unauthenticated channels.** Verify buyer identity (purchase phone, `orderId`, `codeLast4`, purchase date) before reissuing.

## Resolution Procedure

1. Open Owner Web -> Wallet & Gift Cards -> Gift Cards (or filter Incidents by `GIFTCARD_REVEAL_FAILED`).
2. Confirm the original card status is `ACTIVE` and `remainingBalancePaise === faceValuePaise` (unredeemed).
3. Invoke the audited reissue action (`POST /api/giftcards/:id/reissue`, requires `WALLET_MANAGE`):
   - Atomically marks the old card `VOID` (linking both records)
   - Issues a new card with identical remaining balance, expiry date, recipient, and gift message
   - Returns the **new plaintext code ONCE** and writes an `AuditLog` entry
4. Deliver the new code directly to the verified buyer/recipient and remind them to redeem or save it promptly. Close the `LoyaltyIncident`.
5. If Redis failure caused multiple `REVEAL_FAILED` incidents, verify `REDIS_URL` health and `GIFTCARD_REVEAL_KEY` presence immediately.
