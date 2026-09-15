/**
 * Cross-platform credential storage.
 *
 * expo-secure-store is native-only. Expo's web target can resolve the package
 * but does not provide the native getValueWithKeyAsync/setValueWithKeyAsync
 * methods, so calling it in a browser throws at runtime. Keep all storage
 * access behind this adapter: native builds use the platform keychain/keystore
 * and web preview uses localStorage.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

function getWebStorage(): Storage | null {
  if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
    return null;
  }
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export async function getItemAsync(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return getWebStorage()?.getItem(key) ?? null;
  }
  return SecureStore.getItemAsync(key);
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    const storage = getWebStorage();
    if (!storage) {
      throw new Error('Browser storage is unavailable. Enable cookies/local storage and try again.');
    }
    storage.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function deleteItemAsync(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    getWebStorage()?.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}