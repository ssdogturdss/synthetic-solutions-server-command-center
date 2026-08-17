import React, { createContext, useContext, useEffect, useState } from 'react';
import { setAuthTokenGetter } from '@workspace/api-client-react';

interface AuthContextType {
  token: string | null;
  ready: boolean;
  setAuth: (accessToken: string, refreshToken: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Register the token getter once — the generated React Query hooks call this
// before every request so they always pick up the latest token from localStorage.
setAuthTokenGetter(() => localStorage.getItem('accessToken'));

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('accessToken'));
  // ready = true once the initial auto-login attempt has resolved (or we already had a token)
  const [ready, setReady] = useState(() => !!localStorage.getItem('accessToken'));

  useEffect(() => {
    if (token) {
      setReady(true);
      return;
    }

    // Attempt passwordless auto-login (server must have ADMIN_AUTO_LOGIN=true)
    let cancelled = false;
    fetch('/api/auth/auto-login', { method: 'POST' })
      .then(r => (r.ok ? r.json() : null))
      .then((data: { accessToken?: string; refreshToken?: string } | null) => {
        if (cancelled) return;
        if (data?.accessToken && data.refreshToken) {
          localStorage.setItem('accessToken', data.accessToken);
          localStorage.setItem('refreshToken', data.refreshToken);
          setToken(data.accessToken);
        }
      })
      .catch(() => { /* unreachable — stay unauthenticated */ })
      .finally(() => { if (!cancelled) setReady(true); });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setAuth = (accessToken: string, refreshToken: string) => {
    localStorage.setItem('accessToken', accessToken);
    localStorage.setItem('refreshToken', refreshToken);
    setToken(accessToken);
  };

  const logout = () => {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    setToken(null);
  };

  return (
    <AuthContext.Provider value={{ token, ready, setAuth, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
