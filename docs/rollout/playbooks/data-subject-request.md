# Playbook: Data Subject Request (Export & Anonymization)

Full data retention and tax compliance details live in [data-subject-requests.md](../data-subject-requests.md).

## 1. Receiving & Verifying a Request

1. Verify requestor identity (registered customer mobile via OTP/POS confirmation or documented email request matching `Customer` phone).
2. Locate the customer under Owner Web -> Customers -> Customer Detail Panel (only `OWNER` / `LOYALTY_MANAGE` for export; strictly **`OWNER`** only for anonymization).

## 2. Executing a Data Access / Export Request

1. Trigger **Export Customer Data** (`GET /api/customers/:id/data-export`).
2. Confirm HTTP `200` JSON export downloaded cleanly; verify `AuditLog` recorded the export (actor, customer ID, timestamp).
3. Deliver the JSON export securely to the verified customer; avoid unencrypted public email/chat links where alternatives exist.

## 3. Executing an Erasure / Anonymization Request

1. Check mandatory financial preconditions before attempting anonymization (enforced by API):
   - Wallet balance (`paidPaise + giftPaise + bonusPaise`) equals `0` **OR** all paid wallet balances have completed an approved refund + payout (`mark-paid`)
   - Zero open `LoyaltyHold` / `WalletHold` / active reservations
   - Zero unpaid / open orders
2. In Owner Web -> Customer Detail Panel, click **Anonymize Customer** (`POST /api/customers/:id/anonymize`), enter a detailed `reason` (>= 10 chars, e.g., reference ticket ID) and confirm:
   - Replaces `name`, `phone`, `email`, `dob`, `referralCode` with irreversible pseudonyms
   - Withdraws all consent purposes (`WHATSAPP` + `SMS`)
   - Adds `phoneHash` into `MessageSuppression` so re-enrollment or messaging never contacts that phone again
   - Deletes derived `CustomerMetrics`
   - Preserves immutable financial ledgers & GST tax invoices (note historical invoice snapshots retaining contact phone remain under statutory GST retention — review legal counsel questions in [legal-questions.md](../legal-questions.md)).
3. Request is idempotent: retrying after partial or completed run safely returns completion without altering ledgers.
