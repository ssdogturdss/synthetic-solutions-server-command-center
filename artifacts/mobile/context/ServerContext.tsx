import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Server } from '@/lib/api';

const ACTIVE_SERVER_KEY = 'ss_active_server_id';

interface ServerContextValue {
  activeServer: Server | null;
  setActiveServer: (server: Server | null) => void;
  activeServerId: number | null;
  /** Last-saved server ID from AsyncStorage — use to restore selection after list loads */
  restoredServerId: number | null;
}

const ServerContext = createContext<ServerContextValue | null>(null);

export function ServerProvider({ children }: { children: React.ReactNode }) {
  const [activeServer, setActiveServerState] = useState<Server | null>(null);
  const [restoredServerId, setRestoredServerId] = useState<number | null>(null);

  // Restore last-used server ID on mount
  useEffect(() => {
    AsyncStorage.getItem(ACTIVE_SERVER_KEY)
      .then((val) => {
        if (val) {
          const id = parseInt(val, 10);
          if (!isNaN(id)) setRestoredServerId(id);
        }
      })
      .catch(() => {});
  }, []);

  const setActiveServer = useCallback((server: Server | null) => {
    setActiveServerState(server);
    if (server) {
      AsyncStorage.setItem(ACTIVE_SERVER_KEY, String(server.id)).catch(() => {});
    } else {
      AsyncStorage.removeItem(ACTIVE_SERVER_KEY).catch(() => {});
    }
  }, []);

  const value = useMemo<ServerContextValue>(
    () => ({
      activeServer,
      setActiveServer,
      activeServerId: activeServer?.id ?? null,
      restoredServerId,
    }),
    [activeServer, setActiveServer, restoredServerId],
  );

  return (
    <ServerContext.Provider value={value}>{children}</ServerContext.Provider>
  );
}

export function useServer(): ServerContextValue {
  const ctx = useContext(ServerContext);
  if (!ctx) throw new Error('useServer must be used within ServerProvider');
  return ctx;
}
