# BhojanTech Backend

## Node Version

Use the Node 20 LTS version pinned in `.nvmrc` (`20.18.0`):

```bash
nvm use
```

`@sentry/profiling-node` relies on prebuilt native binaries targeting Node LTS ABIs.

## Commands

```bash
pnpm --filter @restaurant/backend typecheck
pnpm --filter @restaurant/backend build
pnpm --filter @restaurant/backend test
```
