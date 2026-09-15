---
name: Expo SecureStore web compatibility
description: expo-secure-store is native-only and must not be called directly by browser-targeted Expo screens.
---

Use a project storage adapter for all persisted auth/session values: SecureStore on iOS/Android and browser storage on web. Expo's web bundle can resolve expo-secure-store but its native module methods are absent, producing a runtime error when getItemAsync or setItemAsync is called.

**Why:** The browser preview crashed during auth bootstrap because the native `getValueWithKeyAsync` implementation was unavailable.

**How to apply:** Keep direct expo-secure-store imports inside the adapter only; route every mobile screen and hook through that adapter.