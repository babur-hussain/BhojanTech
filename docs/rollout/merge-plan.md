# Release Merge Plan & Proposed Tag (`DO NOT AUTO-EXECUTE`)

This plan documents the exact git commands for a maintainer to review, fast-forward/merge the release candidate branch chain into `main`, verify CI, and create the annotated release tag once all external gates in [FINAL-STATUS.md](FINAL-STATUS.md) and [release-checklist.md](release-checklist.md) are signed off.

> [!IMPORTANT]
> None of these git merge or tag commands were executed by automation. Verify `git status` is clean, all GitHub Actions workflows (including `Node 20.18.0` CI & Nightly Soak) are green, and legal/rotation sign-offs are complete first.

---

## 1. Verify Branch Ancestry Before Merging

Confirm `release/loyalty-rc1-final` contains `main` and every branch in the release chain:

```bash
git fetch origin --prune
for b in \
  main \
  feat/loyalty-phase-0 \
  feat/loyalty-engine-core \
  feat/loyalty-engine-ui-tiers \
  feat/coupons-engine \
  feat/rewards-stamps-milestones \
  feat/wallet-giftcards \
  feat/messaging-journeys \
  feat/insights-anomaly-ai \
  feat/mobile-loyalty \
  release/loyalty-rc1 \
  release/loyalty-rc1-ops; do
  git merge-base --is-ancestor "$b" release/loyalty-rc1-final \
    && echo "OK: $b" \
    || { echo "MISSING ANCESTOR: $b"; exit 1; }
done
```

---

## 2. Exact Commands to Merge Release Chain into `main`

### Option A (Preferred — Single Auditable Release Merge Into `main`)
1. Bring `release/loyalty-rc1` up to `release/loyalty-rc1-final`:
   ```bash
   git checkout release/loyalty-rc1
   git merge --ff-only release/loyalty-rc1-final
   ```
2. Merge the release candidate into `main` via a `--no-ff` merge commit (preserving full branch history cleanly without rewriting commits):
   ```bash
   git checkout main
   git pull --ff-only origin main
   git merge --no-ff release/loyalty-rc1 -m "Merge release/loyalty-rc1: Loyalty, Wallet, Messaging, Insights & Mobile RC1"
   ```
3. Run final verification on `main` before pushing or tagging:
   ```bash
   pnpm check:docs
   pnpm --filter @restaurant/types build
   pnpm --filter @restaurant/backend test:redis
   pnpm --filter @restaurant/mobile-rn test
   ```
4. Push `main` (prefer opening a PR from `release/loyalty-rc1-final` -> `main` first so branch protection & Node `20.18.0` CI checks run on GitHub):
   ```bash
   git push origin main
   ```

---

## 3. Proposed Release Tag (Do Not Create Until Production Deploy Go/No-Go)

- **Proposed Tag Name:** `v1.1.0-loyalty-rc1` (and `v1.1.0` after final staging soak / GA promotion)

Commands once ready to cut the tag:
```bash
git checkout main
git tag -a v1.1.0-loyalty-rc1 -m "BhojanTech Loyalty, Wallet, Messaging, Insights & Mobile RC1 (API capability v1)"
git push origin v1.1.0-loyalty-rc1
```
