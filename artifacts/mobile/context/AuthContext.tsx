/**
 * AuthContext — silent auto-login edition.
 *
 * On every app start the bootstrap sequence is:
 *  1. Restore JWT from SecureStore → call /me to validate.
 *  2. If JWT expired → try refresh token.
 *  3. If refresh fails (or no tokens) → try stored email + password (auto-login).
 *  4. If all fail → try server-managed ADMIN_AUTO_LOGIN as last resort.
 *  5. If everything fails → isAuthenticated stays false; Settings shows setup prompt.
 *
 * Mid-session recovery (token expires while app is open):
 *  The 401 handler in api.ts calls refreshAccessToken(). If the refresh token
 *  is also dead (e.g. server DB was reset), refreshAccessToken() silently tries
 *  ADMIN_AUTO_LOGIN before giving up, so the user never sees a 401 banner.
 *
 * The login screen is never shown automatically — the user goes straight to the
 * app and configures credentials once via Settings if needed.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api, User, setApiTokenGetter, setApiTokenRefresher, ApiError } from '@/lib/api';
import * as SecureStore from '@/lib/secureStorage';

const ACCESS_KEY  = 'ss_access_token';
const REFRESH_KEY = 'ss_refresh_token';
const EMAIL_KEY   = 'ss_saved_email';
const PASS_KEY    = 'ss_saved_password';

interface AuthState {
  user: User | null;
  accessToken: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  savedEmail: string | null;
}

interface AuthContextValue extends AuthState {
  /** First-time / change-credentials setup — saves creds and logs in. */
  setupCredentials: (email: string, password: string) => Promise<void>;
  /** Remove all stored credentials and tokens (wipe + re-prompt via Settings). */
  clearCredentials: () => Promise<void>;
  /** Kept for API compatibility with existing screens. */
  login: (email: string, password: string) => Promise<void>;
  /** Register a new account, then log in automatically. */
  register: (email: string, username: string, password: string, displayName?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAccessToken: () => Promise<string | null>;
  /** True after a mid-session token refresh + auto-login both failed. Cleared by SessionExpiredRedirect after navigating. */
  sessionExpired: boolean;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser]               = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoading, setIsLoading]     = useState(true);
  const [savedEmail, setSavedEmail]   = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const tokenRef = useRef<string | null>(null);
  /** Set to true after the bootstrap sequence finishes. Used to suppress sessionExpired during boot. */
  const bootstrapCompleteRef = useRef(false);

  const updateToken = useCallback((token: string | null) => {
    tokenRef.current = token;
    setAccessToken(token);
  }, []);

  useEffect(() => {
    setApiTokenGetter(() => tokenRef.current);
  }, []);

  const saveTokens = useCallback(async (access: string, refresh: string) => {
    await SecureStore.setItemAsync(ACCESS_KEY, access);
    await SecureStore.setItemAsync(REFRESH_KEY, refresh);
    updateToken(access);
  }, [updateToken]);

  const clearTokens = useCallback(async () => {
    await SecureStore.deleteItemAsync(ACCESS_KEY);
    await SecureStore.deleteItemAsync(REFRESH_KEY);
    updateToken(null);
    setUser(null);
  }, [updateToken]);

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    // Step 1: Try the stored refresh token.
    const storedRefresh = await SecureStore.getItemAsync(REFRESH_KEY);
    if (storedRefresh) {
      try {
        const pair = await api.auth.refresh(storedRefresh);
        await saveTokens(pair.accessToken, pair.refreshToken);
        return pair.accessToken;
      } catch {
        // Refresh token invalid / session cleared server-side.
        await clearTokens();
      }
    }

    // Step 2: Refresh failed (or no refresh token) — try saved credentials.
    try {
      const savedMail = await SecureStore.getItemAsync(EMAIL_KEY);
      const savedPass = await SecureStore.getItemAsync(PASS_KEY);
      if (savedMail && savedPass) {
        const res = await api.auth.login({ email: savedMail, password: savedPass });
        await saveTokens(res.accessToken, res.refreshToken);
        setUser(res.user);
        return res.accessToken;
      }
    } catch {}

    // Step 3: Try server-managed auto-login (ADMIN_AUTO_LOGIN=true).
    try {
      const res = await api.auth.autoLogin();
      await saveTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
      return res.accessToken;
    } catch {}

    // All recovery paths exhausted. Signal session expired only after bootstrap
    // is complete so we don't fire this during the initial auth sequence.
    if (bootstrapCompleteRef.current) {
      setSessionExpired(true);
    }
    return null;
  }, [saveTokens, clearTokens]);

  // Register the refresh callback AFTER refreshAccessToken is declared —
  // placing this useEffect before the useCallback would cause a TDZ crash in Hermes.
  useEffect(() => {
    setApiTokenRefresher(() => refreshAccessToken());
  }, [refreshAccessToken]);

  // ── Bootstrap: restore / auto-login on every app start ──────────────────────
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        // Load saved email for display in Settings
        const email = await SecureStore.getItemAsync(EMAIL_KEY);
        if (!cancelled) setSavedEmail(email);

        // Step 1: try stored access token
        const stored = await SecureStore.getItemAsync(ACCESS_KEY);
        if (stored) {
          updateToken(stored);
          try {
            const me = await api.auth.me();
            if (!cancelled) setUser(me);
            return; // ✅ session restored
          } catch (err) {
            if (!(err instanceof ApiError && err.status === 401)) throw err;
          }
        }

        // Step 2: try refresh token
        const fresh = await refreshAccessToken();
        if (fresh) {
          try {
            const me = await api.auth.me();
            if (!cancelled) setUser(me);
            return; // ✅ refreshed
          } catch {
            // fall through
          }
        }

        // Step 3: try saved email + password (auto-login)
        const savedPass = await SecureStore.getItemAsync(PASS_KEY);
        const savedMail = await SecureStore.getItemAsync(EMAIL_KEY);
        if (savedMail && savedPass) {
          try {
            const res = await api.auth.login({ email: savedMail, password: savedPass });
            await saveTokens(res.accessToken, res.refreshToken);
            if (!cancelled) setUser(res.user);
            return; // ✅ auto-logged in
          } catch {
            // Wrong saved password — don't clear; let user fix in Settings
          }
        }
        // Step 4: server-managed auto-login (ADMIN_AUTO_LOGIN=true)
        try {
          const res = await api.auth.autoLogin();
          await saveTokens(res.accessToken, res.refreshToken);
          if (!cancelled) setUser(res.user);
          return; // ✅ server-managed login
        } catch {
          // Server has auto-login disabled (403) or unreachable — stay unauthenticated
        }

        // No valid session — stay unauthenticated; Settings will prompt
      } catch {
        // Ignore all errors; app opens in unauthenticated state
      } finally {
        bootstrapCompleteRef.current = true;
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [updateToken, refreshAccessToken, saveTokens]);

  // ── Public API ───────────────────────────────────────────────────────────────

  /** Save credentials and log in. Called from Settings on first run or change. */
  const setupCredentials = useCallback(async (email: string, password: string) => {
    const res = await api.auth.login({ email: email.trim().toLowerCase(), password });
    await saveTokens(res.accessToken, res.refreshToken);
    await SecureStore.setItemAsync(EMAIL_KEY, email.trim().toLowerCase());
    await SecureStore.setItemAsync(PASS_KEY, password);
    setSavedEmail(email.trim().toLowerCase());
    setUser(res.user);
  }, [saveTokens]);

  /** Wipe everything — used in Settings "Reset" action. */
  const clearCredentials = useCallback(async () => {
    await clearTokens();
    await SecureStore.deleteItemAsync(EMAIL_KEY);
    await SecureStore.deleteItemAsync(PASS_KEY);
    setSavedEmail(null);
  }, [clearTokens]);

  /** Alias kept for compatibility with existing screens. */
  const login = useCallback(async (email: string, password: string) => {
    await setupCredentials(email, password);
  }, [setupCredentials]);

  /** Register a new account, then automatically log in. */
  const register = useCallback(async (
    email: string,
    username: string,
    password: string,
    displayName?: string,
  ) => {
    const res = await api.auth.register({
      email: email.trim().toLowerCase(),
      username: username.trim(),
      password,
      displayName: displayName?.trim() || undefined,
    });
    await saveTokens(res.accessToken, res.refreshToken);
    await SecureStore.setItemAsync(EMAIL_KEY, email.trim().toLowerCase());
    await SecureStore.setItemAsync(PASS_KEY, password);
    setSavedEmail(email.trim().toLowerCase());
    setUser(res.user);
  }, [saveTokens]);

  const logout = useCallback(async () => {
    // Soft logout: clear tokens but keep saved credentials so auto-login works on next start
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
      await api.auth.logout(refreshToken ?? undefined);
    } catch {}
    await clearTokens();
  }, [clearTokens]);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    accessToken,
    isLoading,
    isAuthenticated: !!user,
    savedEmail,
    sessionExpired,
    setupCredentials,
    clearCredentials,
    clearSessionExpired,
    login,
    register,
    logout,
    refreshAccessToken,
  }), [user, accessToken, isLoading, savedEmail, sessionExpired, setupCredentials, clearCredentials, clearSessionExpired, login, register, logout, refreshAccessToken]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
