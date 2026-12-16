---
description: Never start building iOS yourself unless the user explicitly asks you to run an iOS build
---

# Do Not Build iOS Automatically

- **NEVER** start or run `xcodebuild`, `react-native run-ios`, or any iOS build command yourself after editing code.
- Verify TypeScript/JS changes with `npx tsc --noEmit`, and let the user manually build and run iOS in Xcode.
- Only run an iOS build if the user explicitly asks you to build or run iOS in that request.
