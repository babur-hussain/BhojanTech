# BhojanTech Loyalty, Wallet, Messaging & Insights Rollout Pack

This directory contains the production readiness, deployment, operations, pilot, program design, legal questionnaire, and customer/staff communication pack for the `release/loyalty-rc1` release candidate.

> [!IMPORTANT]
> Treat this directory as public-safe operational documentation: **never** commit secret values, real hostnames, IP addresses, database URIs, project IDs, staff names, or customer phone numbers.

## Core Pre-Release & Security Audits (Completed in RC1)

- [Final Release Status & Scorecard](FINAL-STATUS.md) — Honest release readiness status, cleanup summary, and open external gates
- [Repository Cleanup Inventory](cleanup-inventory.md) — Evidence-backed deletion, dummy-data, and dead-code audit (`release/loyalty-rc1-final`)
- [Route Inventory](route-inventory.md) — Code-generated listing of all registered Express endpoints and auth scopes
- [Index Inventory](index-inventory.md) — Every index added since `main`, keys, unique/partial/TTL semantics, and build rationale
- [Security Review & Threat Model](security-review.md) — AuthZ matrix, object scoping, idempotency payload hashing, secrets scan, dependency audit (`pnpm audit:deps`)
- [Fail-Closed Matrix](fail-closed-matrix.md) — Redis outage behavior across payment, OTP, rate-limit, and idempotency routes
- [Flag & Kill-Switch Behavior Matrix](flag-behavior.md) — Test-derived behavior for every module toggle and runtime kill switch
- [DPDP Data Subject Requests](data-subject-requests.md) — Export, anonymization preconditions, tax-record retention, and legal questions
- [Mobile Loyalty Contract](../mobile-loyalty-contract.md) — Server-authoritative billing API contract and reason codes
- [Load Test Report](load-test-report.md) — Latency, contention, webhook burst, 100k event backlog, nightly jobs, and soak measurements
- [PR Description & Risk Summary](PR-DESCRIPTION.md) & [Merge Plan](merge-plan.md) — Exact release chain merge commands and proposed tag `v1.1.0-loyalty-rc1`

## Deployment, Operations & Incident Response

- [Release Go / No-Go Checklist](release-checklist.md)
- [Environment Variables Reference](env-vars.md)
- [Deployment Order & Compatibility Guide](deploy-order.md)
- [Rollback & Forward-Fix Policy](rollback.md)
- [Monitoring & Alerting Thresholds](monitoring-alerts.md)
- [Secret Rotation Runbook](secret-rotation.md)

### Incident Playbooks

- [Wallet Balance Mismatch](playbooks/wallet-balance-mismatch.md)
- [Suspected Points Overspend](playbooks/suspected-points-overspend.md)
- [Payment Webhook Outage or Late Captures](playbooks/payment-webhook-outage.md)
- [Messaging Complaint or STOP Not Honoured](playbooks/messaging-complaint-stop.md)
- [Duplicate Charge](playbooks/duplicate-charge.md)
- [Lost Gift Card Code](playbooks/lost-giftcard-code.md)
- [Data Subject Request (Export / Anonymize)](playbooks/data-subject-request.md)
- [Compromised Staff Account](playbooks/compromised-staff-account.md)
- [Emergency Kill-Switch Procedure](playbooks/kill-switch-procedure.md)

## Pilot, Program Design, Legal & Communications

- [Staged Pilot Plan (Stages 0–6)](pilot-plan.md)
- [Loyalty Program Design & Cost Worksheet](program-design.md)
- [Open Legal & Tax Questions (CA & Counsel)](legal-questions.md)
- [Staff & Customer Communication Materials (EN / HI Drafts)](materials/README.md)
