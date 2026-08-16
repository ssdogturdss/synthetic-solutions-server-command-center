import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, type SystemProcess, type SystemService, type CpuCore, type MountPoint, type NetInterface, type SystemMemory } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';
import { ConfirmModal } from '@/components/ConfirmModal';

type SortKey = 'cpuPercent' | 'memPercent' | 'name';

// ─── Linear bar ───────────────────────────────────────────────────────────────

function Bar({ pct, color, height = 6 }: { pct: number; color: string; height?: number }) {
  const safe = Math.min(100, Math.max(0, pct));
  return (
    <View style={[barStyles.track, { height, backgroundColor: 'rgba(255,255,255,0.08)' }]}>
      <View style={[barStyles.fill, { width: `${safe}%`, backgroundColor: color, height }]} />
    </View>
  );
}
const barStyles = StyleSheet.create({
  track: { borderRadius: 4, overflow: 'hidden', width: '100%' },
  fill: { borderRadius: 4 },
});

// ─── Section header ───────────────────────────────────────────────────────────

function SectionHeader({ icon, title, colors }: { icon: string; title: string; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={styles.sectionHeader}>
      <Feather name={icon as any} size={14} color={colors.primary} />
      <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{title}</Text>
    </View>
  );
}

// ─── CPU cores grid ──────────────────────────────────────────────────────────

function CpuGrid({ cores, colors }: { cores: CpuCore[]; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.coreGrid}>
        {cores.map((c) => {
          const pct = c.percent;
          const color = pct > 90 ? colors.red : pct > 70 ? colors.amber : colors.green;
          return (
            <View key={c.core} style={[styles.coreTile, { backgroundColor: colors.surface }]}>
              <Text style={[styles.coreLabel, { color: colors.mutedForeground }]}>C{c.core}</Text>
              <Bar pct={pct} color={color} />
              <Text style={[styles.corePct, { color }]}>{pct.toFixed(0)}%</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

// ─── Memory card ─────────────────────────────────────────────────────────────

function MemoryCard({
  totalGb,
  usedGb,
  freeGb,
  swapTotalGb,
  swapUsedGb,
  colors,
}: {
  totalGb: number;
  usedGb: number;
  freeGb: number;
  swapTotalGb?: number;
  swapUsedGb?: number;
  colors: ReturnType<typeof useColors>;
}) {
  const pct = totalGb > 0 ? (usedGb / totalGb) * 100 : 0;
  const color = pct > 90 ? colors.red : pct > 75 ? colors.amber : colors.blue;
  const swapPct = (swapTotalGb ?? 0) > 0 ? ((swapUsedGb ?? 0) / (swapTotalGb ?? 1)) * 100 : 0;

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.memRow}>
        <View style={styles.memLeft}>
          <Text style={[styles.memUsed, { color: colors.foreground }]}>
            {usedGb.toFixed(1)} GB
          </Text>
          <Text style={[styles.memLabel, { color: colors.mutedForeground }]}>
            / {totalGb.toFixed(1)} GB used
          </Text>
        </View>
        <Text style={[styles.memPct, { color }]}>{pct.toFixed(0)}%</Text>
      </View>
      <Bar pct={pct} color={color} height={8} />
      <View style={styles.memStats}>
        <MemStat label="Free" value={`${freeGb.toFixed(1)} GB`} colors={colors} />
        {swapTotalGb != null && (
          <MemStat label="Swap" value={`${(swapUsedGb ?? 0).toFixed(1)}/${swapTotalGb.toFixed(1)} GB`} colors={colors} />
        )}
      </View>
      {(swapTotalGb ?? 0) > 0 && (
        <Bar pct={swapPct} color={colors.purple} height={4} />
      )}
    </View>
  );
}

function MemStat({ label, value, colors }: { label: string; value: string; colors: ReturnType<typeof useColors> }) {
  return (
    <View>
      <Text style={[styles.memStatLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.memStatValue, { color: colors.foreground }]}>{value}</Text>
    </View>
  );
}

// ─── Mount points ─────────────────────────────────────────────────────────────

function MountCard({ mount, colors }: { mount: MountPoint; colors: ReturnType<typeof useColors> }) {
  const color = mount.usedPercent > 90 ? colors.red : mount.usedPercent > 75 ? colors.amber : colors.cyan;
  return (
    <View style={[styles.mountCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.mountHeader}>
        <Feather name="hard-drive" size={12} color={colors.cyan} />
        <Text style={[styles.mountPath, { color: colors.foreground }]} numberOfLines={1}>
          {mount.mountpoint}
        </Text>
        <Text style={[styles.mountPct, { color }]}>{mount.usedPercent.toFixed(0)}%</Text>
      </View>
      <Bar pct={mount.usedPercent} color={color} height={5} />
      <Text style={[styles.mountDetail, { color: colors.mutedForeground }]}>
        {mount.usedGb.toFixed(1)} / {mount.totalGb.toFixed(1)} GB · {mount.device}
      </Text>
    </View>
  );
}

// ─── Net interfaces ──────────────────────────────────────────────────────────

function NetCard({ iface, colors }: { iface: NetInterface; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.mountCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.mountHeader}>
        <Feather name="wifi" size={12} color={colors.blue} />
        <Text style={[styles.mountPath, { color: colors.foreground }]}>{iface.name}</Text>
        <Text style={[styles.mountDetail, { color: colors.mutedForeground }]}>{iface.ip}</Text>
      </View>
      <View style={styles.netStats}>
        <View style={styles.netStat}>
          <Feather name="arrow-down" size={10} color={colors.green} />
          <Text style={[styles.netStatValue, { color: colors.foreground }]}>
            {iface.rxMbps.toFixed(2)} Mbps
          </Text>
          <Text style={[styles.netStatLabel, { color: colors.mutedForeground }]}>
            ({iface.rxTotalMb.toFixed(0)} MB total)
          </Text>
        </View>
        <View style={styles.netStat}>
          <Feather name="arrow-up" size={10} color={colors.amber} />
          <Text style={[styles.netStatValue, { color: colors.foreground }]}>
            {iface.txMbps.toFixed(2)} Mbps
          </Text>
          <Text style={[styles.netStatLabel, { color: colors.mutedForeground }]}>
            ({iface.txTotalMb.toFixed(0)} MB total)
          </Text>
        </View>
      </View>
    </View>
  );
}

// ─── Process row ──────────────────────────────────────────────────────────────

function ProcessRow({
  proc,
  colors,
}: {
  proc: SystemProcess;
  colors: ReturnType<typeof useColors>;
}) {
  const cpuColor = proc.cpuPercent > 50 ? colors.red : proc.cpuPercent > 20 ? colors.amber : colors.foreground;
  return (
    <View style={[styles.procRow, { borderBottomColor: colors.border }]}>
      <View style={styles.procMain}>
        <Text style={[styles.procPid, { color: colors.mutedForeground }]}>{proc.pid}</Text>
        <View style={styles.procInfo}>
          <Text style={[styles.procName, { color: colors.foreground }]} numberOfLines={1}>
            {proc.name}
          </Text>
          <Text style={[styles.procUser, { color: colors.mutedForeground }]}>{proc.user}</Text>
        </View>
        <Text style={[styles.procCpu, { color: cpuColor }]}>{proc.cpuPercent.toFixed(1)}%</Text>
        <Text style={[styles.procMem, { color: colors.mutedForeground }]}>
          {proc.memRssMb.toFixed(0)} MB
        </Text>
        <View style={styles.killBtn} />
      </View>
    </View>
  );
}

// ─── Service row ─────────────────────────────────────────────────────────────

function ServiceRow({
  service,
  onAction,
  colors,
}: {
  service: SystemService;
  onAction: (name: string, action: 'start' | 'stop' | 'restart') => void;
  colors: ReturnType<typeof useColors>;
}) {
  const stateColor =
    service.activeState === 'active' ? colors.green
    : service.activeState === 'failed' ? colors.red
    : colors.amber;

  return (
    <View style={[styles.serviceRow, { borderBottomColor: colors.border }]}>
      <View style={[styles.dot, { backgroundColor: stateColor }]} />
      <View style={styles.serviceInfo}>
        <Text style={[styles.serviceName, { color: colors.foreground }]} numberOfLines={1}>
          {service.displayName || service.name}
        </Text>
        <Text style={[styles.serviceState, { color: stateColor }]}>
          {service.activeState} · {service.subState}
        </Text>
      </View>
      <View style={styles.serviceActions}>
        {service.activeState !== 'active' ? (
          <TouchableOpacity
            style={[styles.svcBtn, { backgroundColor: `${colors.green}18`, borderColor: `${colors.green}30` }]}
            onPress={() => onAction(service.name, 'start')}
          >
            <Feather name="play" size={11} color={colors.green} />
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity
              style={[styles.svcBtn, { backgroundColor: `${colors.amber}18`, borderColor: `${colors.amber}30` }]}
              onPress={() => onAction(service.name, 'stop')}
            >
              <Feather name="square" size={11} color={colors.amber} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.svcBtn, { backgroundColor: `${colors.blue}18`, borderColor: `${colors.blue}30` }]}
              onPress={() => onAction(service.name, 'restart')}
            >
              <Feather name="refresh-cw" size={11} color={colors.blue} />
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}

// ─── Main screen ─────────────────────────────────────────────────────────────

export default function SystemScreen() {
  const colors = useColors();
  const { activeServer } = useServer();
  const serverId = activeServer?.id ?? 0;

  const [sortKey, setSortKey] = useState<SortKey>('cpuPercent');
  const [procLimit, setProcLimit] = useState(20);


  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['system', serverId],
    queryFn: () => api.system.get(serverId),
    enabled: !!serverId,
    refetchInterval: 10_000,
    retry: false,
  });

  const serviceActionMut = useMutation({
    mutationFn: ({ name, action }: { name: string; action: 'start' | 'stop' | 'restart' }) =>
      api.system.serviceAction(serverId, name, action),
    onSuccess: () => refetch(),
    onError: (err: any) => Alert.alert('Action failed', err?.message),
  });

  if (isLoading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ title: 'System Monitor' }} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>Loading system data…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !data) {
    const msg = (error as any)?.message ?? 'Cannot reach server agent';
    const isOffline = msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('reach');
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ title: 'System Monitor' }} />
        <EmptyState
          icon={isOffline ? 'wifi-off' : 'alert-triangle'}
          title={isOffline ? 'Agent offline' : 'Error loading system data'}
          description={isOffline
            ? 'The server agent is not reachable. Make sure the agent is running on your Ubuntu server.'
            : msg}
        />
      </SafeAreaView>
    );
  }

  const sortedProcs = [...(data.processes ?? [])].sort((a, b) => {
    if (sortKey === 'cpuPercent') return b.cpuPercent - a.cpuPercent;
    if (sortKey === 'memPercent') return b.memPercent - a.memPercent;
    return a.name.localeCompare(b.name);
  });
  const visibleProcs = sortedProcs.slice(0, procLimit);

  // Derive memory from mount points or default
  const totalMb = (data.mountPoints?.[0]?.totalGb ?? 0);
  const usedMb = (data.mountPoints?.[0]?.usedGb ?? 0);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['bottom']}>
      <Stack.Screen options={{ title: 'System Monitor' }} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={colors.primary} />
        }
      >
        {/* CPU Cores */}
        {(data.cpuCores?.length ?? 0) > 0 && (
          <>
            <SectionHeader icon="cpu" title="CPU — PER CORE" colors={colors} />
            <CpuGrid cores={data.cpuCores} colors={colors} />
          </>
        )}

        {/* Memory */}
        {data.memory && data.memory.totalGb > 0 && (
          <>
            <SectionHeader icon="database" title="MEMORY" colors={colors} />
            <MemoryCard
              totalGb={data.memory.totalGb}
              usedGb={data.memory.usedGb}
              freeGb={data.memory.freeGb}
              swapTotalGb={data.memory.swapTotalGb}
              swapUsedGb={data.memory.swapUsedGb}
              colors={colors}
            />
          </>
        )}

        {/* Storage */}
        {(data.mountPoints?.length ?? 0) > 0 && (
          <>
            <SectionHeader icon="hard-drive" title="STORAGE" colors={colors} />
            <View style={styles.mountList}>
              {data.mountPoints.map((m) => (
                <MountCard key={m.mountpoint} mount={m} colors={colors} />
              ))}
            </View>
          </>
        )}

        {/* Network interfaces */}
        {(data.netInterfaces?.length ?? 0) > 0 && (
          <>
            <SectionHeader icon="activity" title="NETWORK" colors={colors} />
            <View style={styles.mountList}>
              {data.netInterfaces.map((n) => (
                <NetCard key={n.name} iface={n} colors={colors} />
              ))}
            </View>
          </>
        )}

        {/* Services */}
        {(data.services?.length ?? 0) > 0 && (
          <>
            <SectionHeader icon="zap" title="SERVICES" colors={colors} />
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {data.services.map((s) => (
                <ServiceRow
                  key={s.name}
                  service={s}
                  onAction={(name, action) => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    serviceActionMut.mutate({ name, action });
                  }}
                  colors={colors}
                />
              ))}
            </View>
          </>
        )}

        {/* Processes */}
        {(data.processes?.length ?? 0) > 0 && (
          <>
            <View style={styles.procHeader}>
              <SectionHeader icon="list" title="PROCESSES" colors={colors} />
              <View style={styles.sortBtns}>
                {(['cpuPercent', 'memPercent', 'name'] as SortKey[]).map((k) => (
                  <TouchableOpacity
                    key={k}
                    style={[
                      styles.sortBtn,
                      {
                        backgroundColor: sortKey === k ? `${colors.primary}20` : colors.surface,
                        borderColor: sortKey === k ? colors.primary : colors.border,
                      },
                    ]}
                    onPress={() => setSortKey(k)}
                  >
                    <Text style={[styles.sortBtnText, { color: sortKey === k ? colors.primary : colors.mutedForeground }]}>
                      {k === 'cpuPercent' ? 'CPU' : k === 'memPercent' ? 'MEM' : 'Name'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {/* Table header */}
              <View style={[styles.procRow, { borderBottomColor: colors.border }]}>
                <Text style={[styles.procPid, { color: colors.mutedForeground }]}>PID</Text>
                <View style={styles.procInfo}>
                  <Text style={[styles.procName, { color: colors.mutedForeground }]}>Process</Text>
                </View>
                <Text style={[styles.procCpu, { color: colors.mutedForeground }]}>CPU</Text>
                <Text style={[styles.procMem, { color: colors.mutedForeground }]}>RSS</Text>
                <View style={styles.killBtn} />
              </View>

              {visibleProcs.map((p) => (
                <ProcessRow
                  key={p.pid}
                  proc={p}
                  colors={colors}
                />
              ))}

              {sortedProcs.length > procLimit && (
                <TouchableOpacity
                  style={styles.showMore}
                  onPress={() => setProcLimit((n) => n + 20)}
                >
                  <Text style={[styles.showMoreText, { color: colors.primary }]}>
                    Show more ({sortedProcs.length - procLimit} remaining)
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </>
        )}

        {!data.cpuCores?.length && !data.processes?.length && !data.services?.length && (
          <EmptyState
            icon="monitor"
            title="No system data"
            description="The agent returned empty system data. Check that the agent is running and has the necessary permissions."
          />
        )}
      </ScrollView>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
    marginTop: 8,
  },
  sectionTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 1.1,
  },
  card: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  coreGrid: { flexDirection: 'row', flexWrap: 'wrap', padding: 12, gap: 8 },
  coreTile: {
    width: '22%',
    borderRadius: 8,
    padding: 8,
    gap: 4,
    alignItems: 'center',
  },
  coreLabel: { fontFamily: 'Inter_500Medium', fontSize: 10 },
  corePct: { fontFamily: 'Inter_700Bold', fontSize: 10 },
  memRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8, padding: 14, paddingBottom: 0 },
  memLeft: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  memUsed: { fontFamily: 'Inter_700Bold', fontSize: 20 },
  memLabel: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  memPct: { fontFamily: 'Inter_700Bold', fontSize: 18 },
  memStats: { flexDirection: 'row', gap: 24, paddingHorizontal: 14, marginTop: 8 },
  memStatLabel: { fontFamily: 'Inter_400Regular', fontSize: 11, marginBottom: 2 },
  memStatValue: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  mountList: { gap: 8 },
  mountCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  mountHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  mountPath: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 13 },
  mountPct: { fontFamily: 'Inter_700Bold', fontSize: 13 },
  mountDetail: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  netStats: { flexDirection: 'row', gap: 24 },
  netStat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  netStatValue: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  netStatLabel: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  procHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sortBtns: { flexDirection: 'row', gap: 4 },
  sortBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  sortBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  procRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  procMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  procPid: { fontFamily: 'Inter_400Regular', fontSize: 11, width: 42 },
  procInfo: { flex: 1 },
  procName: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  procUser: { fontFamily: 'Inter_400Regular', fontSize: 10 },
  procCpu: { fontFamily: 'Inter_700Bold', fontSize: 12, width: 40, textAlign: 'right' },
  procMem: { fontFamily: 'Inter_400Regular', fontSize: 11, width: 54, textAlign: 'right' },
  killBtn: { width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  showMore: { padding: 14, alignItems: 'center' },
  showMoreText: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  serviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  serviceInfo: { flex: 1 },
  serviceName: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  serviceState: { fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 1 },
  serviceActions: { flexDirection: 'row', gap: 6 },
  svcBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
