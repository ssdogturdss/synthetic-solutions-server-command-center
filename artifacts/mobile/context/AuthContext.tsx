import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as SecureStore from 'expo-secure-store';
import { api, User, setApiTokenGetter, ApiError } from '@/lib/api';

const ACCESS_KEY = 'ss_access_token';
const REFRESH_KEY = 'ss_refresh_token';

interface AuthState {
  user: User | null;
  accessToken: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
}

interface AuthContextValue extends AuthState {
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    username: string,
    password: string,
    displayName?: string,
  ) => Promise<void>;
  logout: () => Promise<void>;
  refreshAccessToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const tokenRef = useRef<string | null>(null);

  // Keep ref in sync so the getter always has the latest token
  const updateToken = useCallback((token: string | null) => {
    tokenRef.current = token;
    setAccessToken(token);
  }, []);

  // Wire token getter into the API client (called before every request)
  useEffect(() => {
    setApiTokenGetter(() => tokenRef.current);
  }, []);

  const saveTokens = useCallback(
    async (access: string, refresh: string) => {
      await SecureStore.setItemAsync(ACCESS_KEY, access);
      await SecureStore.setItemAsync(REFRESH_KEY, refresh);
      updateToken(access);
    },
    [updateToken],
  );

  const clearTokens = useCallback(async () => {
    await SecureStore.deleteItemAsync(ACCESS_KEY);
    await SecureStore.deleteItemAsync(REFRESH_KEY);
    updateToken(null);
    setUser(null);
  }, [updateToken]);

  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
      if (!refreshToken) return null;
      const pair = await api.auth.refresh(refreshToken);
      await saveTokens(pair.accessToken, pair.refreshToken);
      return pair.accessToken;
    } catch {
      await clearTokens();
      return null;
    }
  }, [saveTokens, clearTokens]);

  // Bootstrap: restore session on app start
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await SecureStore.getItemAsync(ACCESS_KEY);
        if (!stored) {
          if (!cancelled) setIsLoading(false);
          return;
        }
        updateToken(stored);
        try {
          const me = await api.auth.me();
          if (!cancelled) setUser(me);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            const fresh = await refreshAccessToken();
            if (fresh && !cancelled) {
              const me = await api.auth.me();
              if (!cancelled) setUser(me);
            }
          }
        }
      } catch {
        // Silent fail — user will see login screen
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [updateToken, refreshAccessToken]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.auth.login({ email, password });
      await saveTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    },
    [saveTokens],
  );

  const register = useCallback(
    async (
      email: string,
      username: string,
      password: string,
      displayName?: string,
    ) => {
      const res = await api.auth.register({
        email,
        username,
        password,
        displayName,
      });
      await saveTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    },
    [saveTokens],
  );

  const logout = useCallback(async () => {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
      await api.auth.logout(refreshToken ?? undefined);
    } catch {}
    await clearTokens();
  }, [clearTokens]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken,
      isLoading,
      isAuthenticated: !!user,
      login,
      register,
      logout,
      refreshAccessToken,
    }),
    [user, accessToken, isLoading, login, register, logout, refreshAccessToken],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
