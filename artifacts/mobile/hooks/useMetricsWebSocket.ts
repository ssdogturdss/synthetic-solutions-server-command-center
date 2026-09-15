import { useEffect, useRef, useState } from 'react';
import * as SecureStore from '@/lib/secureStorage';

export interface ServerMetrics {
  serverId: number;
  cpu: number;          // 0–100
  ram: number;          // 0–100
  disk: number;         // 0–100
  netRxKbps: number;
  netTxKbps: number;
  uptime: number;       // seconds
  kernel: string;
  ip: string;
  loadAvg: [number, number, number];
  vmCount: number;
  containerCount: number;
  appCount: number;
  timestamp: number;
}

type WsEvent =
  | { type: 'connected' }
  | { type: 'auth_ok' }
  | { type: 'auth_error' }
  | { type: 'metrics'; payload: ServerMetrics }
  | { type: 'ping' }
  | { type: string; payload?: unknown };

interface Options {
  domain: string | undefined;
  serverId: number | null;
  enabled?: boolean;
}

export function useMetricsWebSocket({
  domain,
  serverId,
  enabled = true,
}: Options) {
  const [metrics, setMetrics] = useState<ServerMetrics | null>(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !domain || !serverId) return;

    let ws: WebSocket | null = null;
    let retryCount = 0;
    const MAX_RETRIES = 5;

    const connect = async () => {
      try {
        // Read token before connecting — do NOT put it in the URL
        const token = await SecureStore.getItemAsync('ss_access_token');
        if (!mountedRef.current) return;

        const proto = domain.startsWith('localhost') ? 'ws' : 'wss';
        // Connect without token in URL (security: avoids URL/proxy logging)
        const url = `${proto}://${domain}/api/ws`;

        ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!mountedRef.current) return;
          retryCount = 0;
          // Authenticate via first message, not URL param
          ws?.send(
            JSON.stringify({ type: 'auth', token, serverId }),
          );
        };

        ws.onmessage = (e) => {
          if (!mountedRef.current) return;
          try {
            const event: WsEvent = JSON.parse(e.data as string);
            if (event.type === 'auth_ok') {
              setConnected(true);
            } else if (event.type === 'auth_error') {
              // Token rejected — close without retrying
              ws?.close();
            } else if (
              event.type === 'metrics' &&
              event.payload &&
              (event.payload as ServerMetrics).serverId === serverId
            ) {
              setMetrics(event.payload as ServerMetrics);
            }
          } catch {}
        };

        ws.onclose = () => {
          if (!mountedRef.current) return;
          setConnected(false);
          if (retryCount < MAX_RETRIES) {
            retryCount++;
            const delay = Math.min(1000 * 2 ** retryCount, 30000);
            retryRef.current = setTimeout(connect, delay);
          }
        };

        ws.onerror = () => {
          ws?.close();
        };
      } catch {}
    };

    connect();

    return () => {
      if (retryRef.current) clearTimeout(retryRef.current);
      ws?.close();
      wsRef.current = null;
      setConnected(false);
    };
  }, [domain, serverId, enabled]);

  return { metrics, connected };
}
