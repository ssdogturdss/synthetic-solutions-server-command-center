import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/EmptyState';
import { api, Server } from '@/lib/api';
import { scanSubnet, isWifiConnected, type DiscoveredServer } from '@/lib/networkScan';
import { startMdnsDiscovery } from '@/lib/mdnsDiscovery';
import { upsertMdnsServer, removeMdnsServer } from '@/lib/discoveryMerge';

export default function ServersScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeServer, setActiveServer } = useServer();

  // ── Local network discovery ───────────────────────────────────────────────
  const [discovered, setDiscovered] = useState<DiscoveredServer[]>([]);
  const [mdnsDiscovered, setMdnsDiscovered] = useState<DiscoveredServer[]>([]);
  const [scanState, setScanState] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [scanProgress, setScanProgress] = useState({ checked: 0, total: 254 });
  const [hasWifi, setHasWifi] = useState(true);
  const cancelRef = useRef({ cancelled: false });
  const mdnsCleanupRef = useRef<(() => void) | null>(null);

  // mDNS: start on mount, cleanup on unmount
  useEffect(() => {
    if (Platform.OS === 'web') return;
    mdnsCleanupRef.current = startMdnsDiscovery(
      (server) => {
        setMdnsDiscovered((prev) => {
          const { list, isNew } = upsertMdnsServer(prev, server);
          if (isNew) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          return list;
        });
      },
      (ip) => {
        setMdnsDiscovered((prev) => removeMdnsServer(prev, ip).list);
        setDiscovered((prev) => removeMdnsServer(prev, ip).list);
      },
    );
    return () => {
      cancelRef.current.cancelled = true;
      mdnsCleanupRef.current?.();
    };
  }, []);

  const startScan = useCallback(async () => {
    cancelRef.current.cancelled = true;
    const myToken = { cancelled: false };
    cancelRef.current = myToken;
    setDiscovered([]);
    setScanProgress({ checked: 0, total: 254 });
    setScanState('scanning');
    const onWifi = await isWifiConnected();
    if (!onWifi) {
      if (!myToken.cancelled) { setHasWifi(false); setScanState('done'); }
      return;
    }
    setHasWifi(true);
    await scanSubnet(
      (checked, total) => { if (!myToken.cancelled) setScanProgress({ checked, total }); },
      (server) => {
        if (!myToken.cancelled) {
          setDiscovered((prev) => [...prev, server]);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
      },
      myToken,
    );
    if (!myToken.cancelled) setScanState('done');
  }, []);

  const handleEnrollDiscovered = useCallback((server: DiscoveredServer) => {
    const params = new URLSearchParams();
    if (server.management) {
      params.set('host', server.management.host);
      params.set('port', String(server.management.port));
      params.set('scheme', server.management.scheme);
    } else {
      params.set('host', server.ip);
    }
    if (server.displayName) params.set('name', server.displayName);
    Haptics.selectionAsync().catch(() => {});
    router.push(`/enroll?${params.toString()}` as any);
  }, [router]);

  // Merge: mDNS IPs take precedence; subnet-only results fill the rest
  const mdnsIpSet = new Set(mdnsDiscovered.map((s) => s.ip));
  const subnetOnly = discovered.filter((s) => !mdnsIpSet.has(s.ip));
  const allDiscovered = [...mdnsDiscovered, ...subnetOnly];
  const progressPct = scanProgress.total > 0 ? scanProgress.checked / scanProgress.total : 0;

  const { data: servers, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['servers'],
    queryFn: () => api.servers.list(),
    refetchInterval: 15_000,
  });

  const handleSelect = useCallback(
    async (server: Server) => {
      await Haptics.selectionAsync();
      setActiveServer(server);
    },
    [setActiveServer],
  );

  const handleDelete = useCallback(
    (server: Server) => {
      Alert.alert(
        'Remove Server',
        `Remove "${server.name}" from your command center?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: async () => {
              await Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
              try {
                await api.servers.delete(server.id);
                if (activeServer?.id === server.id) setActiveServer(null);
                queryClient.invalidateQueries({ queryKey: ['servers'] });
              } catch (e: unknown) {
                Alert.alert('Error', e instanceof Error ? e.message : 'Failed to remove server');
              }
            },
          },
        ],
      );
    },
    [activeServer, setActiveServer, queryClient],
  );

  const renderServer = useCallback(
    ({ item }: { item: Server }) => {
      const isActive = item.id === activeServer?.id;
      return (
        <TouchableOpacity
          style={[
            styles.serverCard,
            {
              backgroundColor: colors.card,
              borderColor: isActive ? colors.primary : colors.border,
              borderWidth: isActive ? 1.5 : 1,
            },
          ]}
          onPress={() => handleSelect(item)}
          activeOpacity={0.8}
        >
          <View style={styles.serverLeft}>
            <View
              style={[
                styles.serverIcon,
                {
                  backgroundColor: isActive
                    ? `${colors.primary}20`
                    : `${colors.border}80`,
                  borderColor: isActive ? `${colors.primary}50` : colors.border,
                },
              ]}
            >
              <Feather
                name="server"
                size={18}
                color={isActive ? colors.primary : colors.mutedForeground}
              />
            </View>
            <View style={styles.serverInfo}>
              <View style={styles.serverNameRow}>
                <Text
                  style={[styles.serverName, { color: colors.foreground }]}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                {isActive && (
                  <View
                    style={[
                      styles.activePill,
                      { backgroundColor: `${colors.primary}20` },
                    ]}
                  >
                    <Text
                      style={[styles.activePillText, { color: colors.primary }]}
                    >
                      Active
                    </Text>
                  </View>
                )}
              </View>
              <Text
                style={[styles.serverHost, { color: colors.mutedForeground }]}
                numberOfLines={1}
              >
                {item.host}:{item.port}
              </Text>
              {item.osInfo ? (
                <Text
                  style={[styles.serverOs, { color: colors.mutedForeground }]}
                  numberOfLines={1}
                >
                  {item.osInfo}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={styles.serverRight}>
            <StatusBadge status={item.status} size="sm" />
            <TouchableOpacity
              style={styles.deleteBtn}
              onPress={() => handleDelete(item)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Feather name="trash-2" size={15} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      );
    },
    [activeServer, colors, handleSelect, handleDelete],
  );

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.background,
            borderBottomColor: colors.border,
            paddingTop: topPad + 12,
          },
        ]}
      >
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>
          Servers
        </Text>
        <TouchableOpacity
          style={[
            styles.addBtn,
            { backgroundColor: colors.primary },
          ]}
          onPress={() => router.push('/enroll')}
          activeOpacity={0.85}
        >
          <Feather name="plus" size={18} color={colors.primaryForeground} />
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={servers ?? []}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderServer}
          refreshControl={
            <RefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={refetch}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          contentContainerStyle={[
            styles.list,
            { paddingBottom: insets.bottom + 100 },
            (servers ?? []).length === 0 && styles.emptyList,
          ]}
          ListHeaderComponent={
            hasWifi && Platform.OS !== 'web' ? (
              <View style={[styles.discoveryCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                {/* Header */}
                <View style={styles.discoveryHeader}>
                  <View style={styles.discoveryTitleRow}>
                    <Feather name="wifi" size={14} color={colors.primary} />
                    <Text style={[styles.discoveryTitle, { color: colors.foreground }]}>Nearby Servers</Text>
                  </View>
                  <TouchableOpacity
                    onPress={startScan}
                    disabled={scanState === 'scanning'}
                    style={[styles.scanBtn, { borderColor: colors.border, opacity: scanState === 'scanning' ? 0.5 : 1 }]}
                  >
                    <Feather name="refresh-cw" size={11} color={colors.mutedForeground} />
                    <Text style={[styles.scanBtnText, { color: colors.mutedForeground }]}>
                      {scanState === 'scanning' ? 'Scanning…' : 'Scan'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Progress bar */}
                {scanState === 'scanning' && (
                  <View style={styles.progressWrap}>
                    <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                      <View style={[styles.progressFill, { backgroundColor: colors.primary, width: `${Math.round(progressPct * 100)}%` as any }]} />
                    </View>
                    <Text style={[styles.progressText, { color: colors.mutedForeground }]}>
                      {allDiscovered.length > 0
                        ? `Found ${allDiscovered.length} · ${scanProgress.checked}/${scanProgress.total}`
                        : `${scanProgress.checked}/${scanProgress.total} hosts`}
                    </Text>
                  </View>
                )}

                {/* Discovered server cards */}
                {allDiscovered.length > 0 && (
                  <View style={styles.discoveryList}>
                    {allDiscovered.map((s) => {
                      const hasMgmt = !!s.management;
                      return hasMgmt ? (
                        <TouchableOpacity
                          key={s.ip}
                          style={[styles.discoveryItem, { backgroundColor: colors.background, borderColor: colors.border }]}
                          onPress={() => handleEnrollDiscovered(s)}
                          activeOpacity={0.75}
                        >
                          <View style={[styles.discoveryItemIcon, { backgroundColor: `${colors.primary}20` }]}>
                            <Feather name="server" size={13} color={colors.primary} />
                          </View>
                          <View style={styles.discoveryItemInfo}>
                            {s.displayName ? (
                              <Text style={[styles.discoveryItemName, { color: colors.foreground }]} numberOfLines={1}>{s.displayName}</Text>
                            ) : null}
                            <Text style={[styles.discoveryItemHost, { color: colors.mutedForeground }]} numberOfLines={1}>
                              {s.management!.host}:{s.management!.port}
                            </Text>
                          </View>
                          <View style={[styles.addPill, { backgroundColor: `${colors.primary}18` }]}>
                            <Feather name="plus" size={12} color={colors.primary} />
                            <Text style={[styles.addPillText, { color: colors.primary }]}>Add</Text>
                          </View>
                        </TouchableOpacity>
                      ) : (
                        <View
                          key={s.ip}
                          style={[styles.discoveryItem, { backgroundColor: colors.background, borderColor: colors.border }]}
                        >
                          <View style={[styles.discoveryItemIcon, { backgroundColor: `${colors.border}80` }]}>
                            <Feather name="server" size={13} color={colors.mutedForeground} />
                          </View>
                          <View style={styles.discoveryItemInfo}>
                            <Text style={[styles.discoveryItemHost, { color: colors.mutedForeground }]} numberOfLines={1}>{s.ip}</Text>
                            <Text style={[styles.discoveryItemSub, { color: colors.mutedForeground }]}>Agent found · no external endpoint</Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}

                {/* Empty state */}
                {scanState === 'idle' && allDiscovered.length === 0 && (
                  <Text style={[styles.discoveryHint, { color: colors.mutedForeground }]}>
                    mDNS listening… tap Scan to probe the subnet
                  </Text>
                )}
                {scanState === 'done' && allDiscovered.length === 0 && (
                  <Text style={[styles.discoveryHint, { color: colors.mutedForeground }]}>
                    Nothing found on this network
                  </Text>
                )}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="server"
              title="No servers yet"
              description="Add your first Ubuntu server to start managing it remotely."
              actionLabel="Add Server"
              onAction={() => router.push('/enroll')}
            />
          }
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  addBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 16, gap: 12 },
  emptyList: { flex: 1 },
  serverCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    padding: 14,
    gap: 12,
  },
  serverLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  serverIcon: { width: 42, height: 42, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  serverInfo: { flex: 1, gap: 2 },
  serverNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  serverName: { fontFamily: 'Inter_600SemiBold', fontSize: 15, flex: 1 },
  activePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10 },
  activePillText: { fontFamily: 'Inter_600SemiBold', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  serverHost: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  serverOs: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  serverRight: { alignItems: 'flex-end', gap: 10, flexShrink: 0 },
  deleteBtn: { padding: 2 },
  // Discovery panel
  discoveryCard: { borderRadius: 14, borderWidth: 1, padding: 14, marginBottom: 12 },
  discoveryHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  discoveryTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  discoveryTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  scanBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  scanBtnText: { fontFamily: 'Inter_500Medium', fontSize: 12 },
  progressWrap: { marginBottom: 10, gap: 5 },
  progressTrack: { height: 3, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 3, borderRadius: 2 },
  progressText: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  discoveryList: { gap: 8 },
  discoveryItem: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, borderWidth: 1, padding: 10, gap: 10 },
  discoveryItemIcon: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  discoveryItemInfo: { flex: 1, gap: 1 },
  discoveryItemName: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  discoveryItemHost: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  discoveryItemSub: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  addPill: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, flexShrink: 0 },
  addPillText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  discoveryHint: { fontFamily: 'Inter_400Regular', fontSize: 12, textAlign: 'center', paddingVertical: 8 },
});
