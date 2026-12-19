#!/usr/bin/env bash
# Optional local git pre-commit secret & docs hygiene hook (no third-party dependencies).
# Install locally with:
#   cp scripts/pre-commit-secret-check.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit

set -euo pipefail

echo "[pre-commit] Running repository secret & docs hygiene scan..."
node scripts/check-docs-hygiene.mjs

STAGED_ENV=$(git diff --cached --name-only | grep -E '(^|/)\.env(\..+)?$' | grep -vE '\.env\.(example|sample|template)$' || true)
if [ -n "$STAGED_ENV" ]; then
  echo "[pre-commit] ERROR: Refusing to commit local .env file(s):" >&2
  echo "$STAGED_ENV" >&2
  exit 1
fi
