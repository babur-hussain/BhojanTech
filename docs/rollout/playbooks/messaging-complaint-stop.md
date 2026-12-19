# Playbook: Messaging Complaint or STOP Not Honoured

## Trigger

- Customer reports receiving WhatsApp or SMS messages after replying `STOP` / `STOP ALL` or clicking an unsubscribe link.
- Failure spike auto-pause triggers (`MessagingSettings.messagingPaused = true`).

## Immediate Containment (< 60s)

1. Immediately pause messaging for the affected restaurant in Owner Web -> Messaging -> Pause All Campaigns & Journeys, OR globally disable journeys via `JOURNEYS_ENABLED=false` (env + restart).
2. Cancel any pending scheduled campaign sends if a campaign audience filter was misconfigured.

## Investigation

1. Inspect Customer consent ledger & `MessageSuppression` table (`phoneHash`) for the restaurant (remember `Customer.phone` is stored encrypted; use `Customer.findByPhone` / admin customer detail drawer).
2. Trace `MessageLog` for the delivered message ID:
   - Check `category` (`MARKETING` vs `UTILITY`) and `purpose` (`PROMOTIONAL` vs `LOYALTY_UPDATES`). Note `STOP` opts out promotional marketing while `STOP ALL` suppresses all non-legally-required messaging including utility updates (see [legal-questions.md](../legal-questions.md)).
   - Check `legacyOptInTreatment` (`STRICT_OPT_IN` vs `LEGACY_OPT_IN`). Switch from `LEGACY_OPT_IN` to `STRICT_OPT_IN` if customers did not give explicit DPDP opt-in.
   - Verify `/api/whatsapp/webhook` is receiving LoomiFlow inbound `STOP` payloads and `LOOMIFLOW_WEBHOOK_SECRET` + 5-min timestamp clock skew are valid.

## Resolution

1. Manually withdraw all consent purposes on the Customer Consent card (source: `ADMIN`) if an external complaint arrived outside webhook channels.
2. Document complaint resolution, verify suppression record exists, and notify DPO / Owner before resuming messaging.
