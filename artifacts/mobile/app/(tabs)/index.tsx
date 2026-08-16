import React, { useCallback, useEffect } from 'react';
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { useServer } from '@/context/ServerContext';
import { MetricGauge } from '@/components/MetricGauge';
import { StatusBadge } from '@/components/StatusBadge';
import { useMetricsWebSocket } from '@/hooks/useMetricsWebSocket';
import { api } from '@/lib/api';

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatNetwork(kbps: number): string {
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  return `${kbps.toFixed(0)} KB/s`;
}

export default function DashboardScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { activeServer, setActiveServer, restoredServerId } = useServer();

  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  // Fetch server list; auto-select first if none active
  const { data: servers, isLoading: serversLoading, refetch } = useQuery({
    queryKey: ['servers'],
    queryFn: () => api.servers.list(),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (!activeServer && servers && servers.length > 0) {
      // Prefer previously-selected server (restored from AsyncStorage)
      const preferred = restoredServerId
        ? (servers.find((s) => s.id === restoredServerId) ?? servers[0])
        : servers[0];
      setActiveServer(preferred);
    }
  }, [servers, activeServer, setActiveServer, restoredServerId]);

  // Re-sync active server data from server list
  useEffect(() => {
    if (activeServer && servers) {
      const fresh = servers.find((s) => s.id === activeServer.id);
      if (fresh && fresh.status !== activeServer.status) {
        setActiveServer(fresh);
      }
    }
  }, [servers, activeServer, setActiveServer]);

  // Live metrics via WebSocket
  const { metrics, connected } = useMetricsWebSocket({
    domain,
    serverId: activeServer?.id ?? null,
    enabled: activeServer?.status === 'ONLINE',
  });

  // VM and app counts
  const vmsQuery = useQuery({
    queryKey: ['vms', activeServer?.id],
    queryFn: () => api.vms.list(activeServer!.id),
    enabled: !!activeServer,
    refetchInterval: 30_000,
  });

  const appsQuery = useQuery({
    queryKey: ['apps', activeServer?.id],
    queryFn: () => api.applications.list(activeServer!.id),
    enabled: !!activeServer,
    refetchInterval: 30_000,
  });

  const handleRefresh = useCallback(async () => {
    await refetch();
    if (activeServer) {
      queryClient.invalidateQueries({ queryKey: ['vms', activeServer.id] });
      queryClient.invalidateQueries({ queryKey: ['apps', activeServer.id] });
    }
  }, [refetch, activeServer, queryClient]);

  const isOnline = activeServer?.status === 'ONLINE';
  const cpuVal = metrics?.cpu ?? 0;
  const ramVal = metrics?.ram ?? 0;
  const diskVal = metrics?.disk ?? 0;

  // ─── No servers yet ────────────────────────────────────────────────────────
  if (!serversLoading && (!servers || servers.length === 0)) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <HeaderBar user={user?.displayName ?? user?.username} colors={colors} topPad={topPad} />
        <View style={styles.emptyWrap}>
          <View style={[styles.emptyIcon, { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` }]}>
            <Feather name="server" size={40} color={colors.primary} />
          </View>
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
            No servers yet
          </Text>
          <Text style={[styles.emptyDesc, { color: colors.mutedForeground }]}>
            Add your first Ubuntu server to start monitoring and controlling it remotely.
          </Text>
          <TouchableOpacity
            style={[styles.addBtn, { backgroundColor: colors.primary }]}
            onPress={() => router.push('/enroll')}
            activeOpacity={0.85}
          >
            <Feather name="plus" size={16} color={colors.primaryForeground} />
            <Text style={[styles.addBtnText, { color: colors.primaryForeground }]}>
              Add Server
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {/* Header */}
        <View style={[styles.headerWrap, { paddingTop: topPad + 12, backgroundColor: colors.background }]}>
          <View>
            <Text style={[styles.greeting, { color: colors.mutedForeground }]}>
              Welcome back
            </Text>
            <Text style={[styles.userName, { color: colors.foreground }]}>
              {user?.displayName ?? user?.username ?? 'Commander'}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.addServerBtn, { backgroundColor: `${colors.primary}18`, borderColor: `${colors.primary}40` }]}
            onPress={() => router.push('/enroll')}
            activeOpacity={0.85}
          >
            <Feather name="plus" size={18} color={colors.primary} />
          </TouchableOpacity>
        </View>

        {/* Server selector */}
        {servers && servers.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.serverTabs}
          >
            {servers.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[
                  styles.serverTab,
                  {
                    backgroundColor:
                      s.id === activeServer?.id
                        ? `${colors.primary}20`
                        : colors.card,
                    borderColor:
                      s.id === activeServer?.id
                        ? colors.primary
                        : colors.border,
                  },
                ]}
                onPress={() => setActiveServer(s)}
                activeOpacity={0.8}
              >
                <View
                  style={[
                    styles.serverTabDot,
                    {
                      backgroundColor:
                        s.status === 'ONLINE'
                          ? colors.primary
                          : colors.mutedForeground,
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.serverTabText,
                    {
                      color:
                        s.id === activeServer?.id
                          ? colors.primary
                          : colors.foreground,
                    },
                  ]}
                >
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Active server card */}
        {activeServer && (
          <View
            style={[styles.serverCard, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <View style={styles.serverCardTop}>
              <View style={styles.serverCardLeft}>
                <View
                  style={[
                    styles.serverCardIcon,
                    {
                      backgroundColor:
                        isOnline ? `${colors.primary}18` : `${colors.border}80`,
                      borderColor:
                        isOnline ? `${colors.primary}40` : colors.border,
                    },
                  ]}
                >
                  <Feather
                    name="server"
                    size={20}
                    color={isOnline ? colors.primary : colors.mutedForeground}
                  />
                </View>
                <View>
                  <Text style={[styles.serverCardName, { color: colors.foreground }]}>
                    {activeServer.name}
                  </Text>
                  <Text style={[styles.serverCardHost, { color: colors.mutedForeground }]}>
                    {activeServer.host}:{activeServer.port}
                  </Text>
                </View>
              </View>
              <View style={styles.serverCardRight}>
                <StatusBadge status={activeServer.status} size="sm" />
                {isOnline && (
                  <View
                    style={[
                      styles.wsIndicator,
                      { backgroundColor: connected ? `${colors.primary}20` : `${colors.border}80` },
                    ]}
                  >
                    <View
                      style={[
                        styles.wsDot,
                        { backgroundColor: connected ? colors.primary : colors.mutedForeground },
                      ]}
                    />
                    <Text
                      style={[
                        styles.wsText,
                        { color: connected ? colors.primary : colors.mutedForeground },
                      ]}
                    >
                      {connected ? 'Live' : 'Reconnecting'}
                    </Text>
                  </View>
                )}
              </View>
            </View>

            {activeServer.osInfo && (
              <Text style={[styles.osInfo, { color: colors.mutedForeground }]}>
                {activeServer.osInfo}
              </Text>
            )}
          </View>
        )}

        {/* Loading state */}
        {serversLoading && !activeServer && (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={colors.primary} size="large" />
          </View>
        )}

        {/* Metrics */}
        {activeServer && isOnline && (
          <>
            {/* Gauges */}
            <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SectionTitle title="System Resources" icon="cpu" colors={colors} />
              <View style={styles.gaugesRow}>
                <MetricGauge label="CPU" value={cpuVal} />
                <MetricGauge label="RAM" value={ramVal} />
                <MetricGauge label="Disk" value={diskVal} />
              </View>
            </View>

            {/* Network */}
            {metrics && (
              <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <SectionTitle title="Network I/O" icon="wifi" colors={colors} />
                <View style={styles.netRow}>
                  <NetStat
                    icon="arrow-down"
                    label="Inbound"
                    value={formatNetwork(metrics.netRxKbps)}
                    color={colors.primary}
                    colors={colors}
                  />
                  <View style={[styles.netDivider, { backgroundColor: colors.border }]} />
                  <NetStat
                    icon="arrow-up"
                    label="Outbound"
                    value={formatNetwork(metrics.netTxKbps)}
                    color={colors.blue}
                    colors={colors}
                  />
                </View>
              </View>
            )}

            {/* System info */}
            {metrics && (
              <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <SectionTitle title="System Info" icon="info" colors={colors} />
                <View style={styles.infoGrid}>
                  <InfoTile label="Uptime" value={formatUptime(metrics.uptime)} colors={colors} />
                  <InfoTile label="IP Address" value={metrics.ip || '—'} colors={colors} />
                  <InfoTile label="Kernel" value={metrics.kernel || '—'} colors={colors} fullWidth />
                  <InfoTile
                    label="Load Average"
                    value={metrics.loadAvg.map((v) => v.toFixed(2)).join(' · ')}
                    colors={colors}
                    fullWidth
                  />
                </View>
              </View>
            )}

            {/* Resource counts */}
            <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SectionTitle title="Resources" icon="layers" colors={colors} />
              <View style={styles.countsRow}>
                <CountTile
                  icon="box"
                  label="VMs"
                  value={metrics?.vmCount ?? vmsQuery.data?.length ?? 0}
                  color={colors.purple}
                  colors={colors}
                />
                <CountTile
                  icon="package"
                  label="Containers"
                  value={metrics?.containerCount ?? 0}
                  color={colors.cyan}
                  colors={colors}
                />
                <CountTile
                  icon="zap"
                  label="Apps"
                  value={metrics?.appCount ?? appsQuery.data?.length ?? 0}
                  color={colors.amber}
                  colors={colors}
                />
              </View>
            </View>
          </>
        )}

        {/* Offline state */}
        {activeServer && !isOnline && activeServer.status !== undefined && (
          <View style={[styles.offlineCard, { backgroundColor: colors.card, borderColor: `${colors.amber}40` }]}>
            <Feather name="alert-triangle" size={20} color={colors.amber} />
            <View style={styles.offlineBody}>
              <Text style={[styles.offlineTitle, { color: colors.foreground }]}>
                {activeServer.status === 'PENDING'
                  ? 'Server not yet enrolled'
                  : 'Server is offline'}
              </Text>
              <Text style={[styles.offlineDesc, { color: colors.mutedForeground }]}>
                {activeServer.status === 'PENDING'
                  ? 'Complete the enrollment process to connect this server.'
                  : 'The server agent is not reachable. Check that the agent is running.'}
              </Text>
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function HeaderBar({ user, colors, topPad }: { user?: string; colors: ReturnType<typeof useColors>; topPad: number }) {
  return (
    <View style={[styles.headerWrap, { paddingTop: topPad + 12, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 14, backgroundColor: colors.background }]}>
      <Text style={[styles.userName, { color: colors.foreground }]}>{user ?? 'Commander'}</Text>
    </View>
  );
}

function SectionTitle({ title, icon, colors }: { title: string; icon: keyof typeof Feather.glyphMap; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={styles.sectionTitleRow}>
      <Feather name={icon} size={14} color={colors.primary} />
      <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{title}</Text>
    </View>
  );
}

function NetStat({ icon, label, value, color, colors }: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  value: string;
  color: string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={styles.netStat}>
      <View style={[styles.netIcon, { backgroundColor: `${color}15` }]}>
        <Feather name={icon} size={14} color={color} />
      </View>
      <Text style={[styles.netLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.netValue, { color: color }]}>{value}</Text>
    </View>
  );
}

function InfoTile({ label, value, colors, fullWidth }: {
  label: string;
  value: string;
  colors: ReturnType<typeof useColors>;
  fullWidth?: boolean;
}) {
  return (
    <View style={[styles.infoTile, fullWidth && styles.infoTileFullWidth]}>
      <Text style={[styles.infoTileLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.infoTileValue, { color: colors.foreground }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function CountTile({ icon, label, value, color, colors }: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  value: number;
  color: string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={[styles.countTile, { backgroundColor: `${color}08`, borderColor: `${color}25` }]}>
      <View style={[styles.countIcon, { backgroundColor: `${color}15` }]}>
        <Feather name={icon} size={18} color={color} />
      </View>
      <Text style={[styles.countValue, { color: colors.foreground }]}>{value}</Text>
      <Text style={[styles.countLabel, { color: colors.mutedForeground }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: 16, gap: 14 },

  headerWrap: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4, paddingBottom: 4 },
  greeting: { fontFamily: 'Inter_400Regular', fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8 },
  userName: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  addServerBtn: { width: 38, height: 38, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },

  serverTabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 4 },
  serverTab: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 20, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  serverTabDot: { width: 6, height: 6, borderRadius: 3 },
  serverTabText: { fontFamily: 'Inter_500Medium', fontSize: 13 },

  serverCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 8 },
  serverCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  serverCardLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  serverCardIcon: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  serverCardName: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  serverCardHost: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  serverCardRight: { alignItems: 'flex-end', gap: 6 },
  wsIndicator: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 3 },
  wsDot: { width: 6, height: 6, borderRadius: 3 },
  wsText: { fontFamily: 'Inter_500Medium', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  osInfo: { fontFamily: 'Inter_400Regular', fontSize: 12 },

  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },

  section: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 16 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1 },

  gaugesRow: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center' },

  netRow: { flexDirection: 'row', alignItems: 'center' },
  netStat: { flex: 1, alignItems: 'center', gap: 6 },
  netIcon: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  netLabel: { fontFamily: 'Inter_400Regular', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },
  netValue: { fontFamily: 'Inter_700Bold', fontSize: 16, letterSpacing: -0.3 },
  netDivider: { width: 1, height: 48, marginHorizontal: 16 },

  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  infoTile: { flex: 1, minWidth: '45%', gap: 4 },
  infoTileFullWidth: { minWidth: '100%' },
  infoTileLabel: { fontFamily: 'Inter_400Regular', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },
  infoTileValue: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },

  countsRow: { flexDirection: 'row', gap: 10 },
  countTile: { flex: 1, borderRadius: 12, borderWidth: 1, padding: 14, alignItems: 'center', gap: 6 },
  countIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  countValue: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  countLabel: { fontFamily: 'Inter_400Regular', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },

  offlineCard: { flexDirection: 'row', alignItems: 'flex-start', borderRadius: 14, borderWidth: 1, padding: 16, gap: 14 },
  offlineBody: { flex: 1, gap: 4 },
  offlineTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  offlineDesc: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19 },

  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  emptyIcon: { width: 90, height: 90, borderRadius: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.3, textAlign: 'center' },
  emptyDesc: { fontFamily: 'Inter_400Regular', fontSize: 15, textAlign: 'center', lineHeight: 22, maxWidth: 280 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  addBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
});
