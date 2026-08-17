import { useEffect, useRef, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { Server } from '@workspace/api-client-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { useAuth } from '@/hooks/use-auth';
import { Cpu, HardDrive, Network, Clock, Server as ServerIcon, Activity } from 'lucide-react';

interface MetricsPayload {
  cpu: number;
  ram: number;
  disk: number;
  netRxKbps: number;
  netTxKbps: number;
  uptime: number;
  loadAvg: [number, number, number];
  vmCount: number;
  containerCount: number;
  appCount: number;
  timestamp: number;
}

interface DataPoint extends MetricsPayload {
  time: string;
}

const MAX_POINTS = 30;

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function ServerOverview({ server }: { server: Server }) {
  const { token } = useAuth();
  const wsRef = useRef<WebSocket | null>(null);
  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);
  const [history, setHistory] = useState<DataPoint[]>([]);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');

  const connect = useCallback(() => {
    if (wsRef.current) wsRef.current.close();
    setWsStatus('connecting');
    const url = `${window.location.origin.replace('https', 'wss').replace('http', 'ws')}/api/ws`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token, serverId: server.id }));
    };

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data as string) as { type: string; payload?: MetricsPayload };
        if (msg.type === 'auth_ok') {
          setWsStatus('connected');
        } else if (msg.type === 'metrics' && msg.payload) {
          const p = msg.payload;
          setMetrics(p);
          setHistory(prev => {
            const point: DataPoint = {
              ...p,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            };
            const next = [...prev, point];
            return next.length > MAX_POINTS ? next.slice(-MAX_POINTS) : next;
          });
        }
      } catch { /* ignore malformed */ }
    };

    ws.onclose = () => setWsStatus('disconnected');
    ws.onerror = () => setWsStatus('disconnected');
  }, [token, server.id]);

  useEffect(() => {
    connect();
    return () => { wsRef.current?.close(); };
  }, [connect]);

  const cpuColor = metrics && metrics.cpu > 85 ? '#ef4444' : '#22c55e';
  const ramColor = metrics && metrics.ram > 90 ? '#ef4444' : '#3b82f6';
  const diskColor = metrics && metrics.disk > 85 ? '#ef4444' : '#f97316';

  return (
    <div className="space-y-6">
      {/* Live status indicator */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className={[
          'w-2 h-2 rounded-full',
          wsStatus === 'connected' ? 'bg-primary animate-pulse' :
          wsStatus === 'connecting' ? 'bg-yellow-500 animate-pulse' : 'bg-destructive'
        ].join(' ')} />
        {wsStatus === 'connected' ? 'Live metrics' :
         wsStatus === 'connecting' ? 'Connecting to metrics stream…' :
         'Disconnected'}
        {wsStatus === 'disconnected' && (
          <button onClick={connect} className="underline hover:text-foreground ml-1">Reconnect</button>
        )}
      </div>

      {/* Primary metric gauges */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricGauge
          icon={<Cpu className="w-4 h-4" />}
          label="CPU"
          value={metrics ? `${Math.round(metrics.cpu)}%` : '—'}
          color={metrics ? cpuColor : undefined}
          sub={metrics ? `Load avg: ${metrics.loadAvg[0].toFixed(2)}` : undefined}
        />
        <MetricGauge
          icon={<Activity className="w-4 h-4" />}
          label="RAM"
          value={metrics ? `${Math.round(metrics.ram)}%` : '—'}
          color={metrics ? ramColor : undefined}
          sub={undefined}
        />
        <MetricGauge
          icon={<HardDrive className="w-4 h-4" />}
          label="Disk"
          value={metrics ? `${Math.round(metrics.disk)}%` : '—'}
          color={metrics ? diskColor : undefined}
          sub={undefined}
        />
      </div>

      {/* Sparkline history charts */}
      {history.length > 1 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <SparklineCard title="CPU %" color={cpuColor} data={history} dataKey="cpu" />
          <SparklineCard title="RAM %" color={ramColor} data={history} dataKey="ram" />
          <SparklineCard title="Disk %" color={diskColor} data={history} dataKey="disk" />
        </div>
      )}

      {/* Secondary metrics row */}
      {metrics && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <InfoTile icon={<Network className="w-3.5 h-3.5" />} label="Net RX"
            value={`${metrics.netRxKbps.toFixed(1)} KB/s`} />
          <InfoTile icon={<Network className="w-3.5 h-3.5" />} label="Net TX"
            value={`${metrics.netTxKbps.toFixed(1)} KB/s`} />
          <InfoTile icon={<Clock className="w-3.5 h-3.5" />} label="Uptime"
            value={formatUptime(metrics.uptime)} />
          <InfoTile icon={<ServerIcon className="w-3.5 h-3.5" />} label="VMs / Containers / Apps"
            value={`${metrics.vmCount} / ${metrics.containerCount} / ${metrics.appCount}`} />
        </div>
      )}

      {/* Server identity (always shown) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Identity</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-sm">
              <p><span className="text-muted-foreground w-20 inline-block">Name:</span>{server.name}</p>
              <p><span className="text-muted-foreground w-20 inline-block">Host:</span><span className="font-mono">{server.host}</span></p>
              <p><span className="text-muted-foreground w-20 inline-block">Port:</span><span className="font-mono">{server.port}</span></p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">System</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-sm">
              <p><span className="text-muted-foreground w-20 inline-block">Status:</span>{server.status}</p>
              <p><span className="text-muted-foreground w-20 inline-block">OS:</span>{server.osInfo || 'N/A'}</p>
              <p><span className="text-muted-foreground w-20 inline-block">Last seen:</span>
                {server.lastSeenAt ? new Date(server.lastSeenAt).toLocaleString() : 'N/A'}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Capabilities</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="text-xs font-mono bg-muted p-2 rounded max-h-24 overflow-auto">
              {server.capabilities
                ? JSON.stringify(server.capabilities, null, 2)
                : 'No capabilities reported'}
            </pre>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function MetricGauge({
  icon, label, value, color, sub,
}: { icon: ReactNode; label: string; value: string; color?: string; sub?: string }) {
  return (
    <Card className="bg-card">
      <CardContent className="pt-6">
        <div className="flex items-center gap-2 text-muted-foreground text-xs mb-2">
          {icon}
          <span className="uppercase tracking-widest">{label}</span>
        </div>
        <div className="text-4xl font-bold font-mono tabular-nums" style={color ? { color } : undefined}>
          {value}
        </div>
        {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
      </CardContent>
    </Card>
  );
}

function SparklineCard({
  title, color, data, dataKey,
}: { title: string; color: string; data: DataPoint[]; dataKey: keyof DataPoint }) {
  return (
    <Card className="bg-card overflow-hidden">
      <CardHeader className="pb-1 pt-4">
        <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-widest">{title}</CardTitle>
      </CardHeader>
      <CardContent className="pb-3 pl-0 pr-3">
        <div className="h-20">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={`grad-${String(dataKey)}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={color} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="time" hide />
              <YAxis domain={[0, 100]} hide />
              <Tooltip
                contentStyle={{
                  background: '#0a0e17',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: 6,
                  fontSize: 11,
                  padding: '4px 8px',
                }}
                formatter={(v: number) => [`${Math.round(v)}%`, title]}
                labelFormatter={() => ''}
              />
              <Area
                type="monotone"
                dataKey={dataKey as string}
                stroke={color}
                fill={`url(#grad-${String(dataKey)})`}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

function InfoTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <Card className="bg-card">
      <CardContent className="py-3 px-4">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
          {icon} {label}
        </div>
        <div className="text-sm font-mono font-medium truncate">{value}</div>
      </CardContent>
    </Card>
  );
}
