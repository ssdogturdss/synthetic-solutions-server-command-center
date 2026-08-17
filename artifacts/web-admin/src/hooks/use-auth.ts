// Re-export the real React Context implementation from use-auth.tsx
// This file exists only to satisfy bundler resolution order (.ts before .tsx).
export { AuthProvider, useAuth } from './use-auth.tsx';
