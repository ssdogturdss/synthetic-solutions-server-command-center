import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, AuditEvent } from '@/lib/api';

const RESULT_COLORS: Record<string, string> = {
  ok: '#22C55E',
  error: '#EF4444',
  denied: '#F59E0B',
};

function formatDate(date: string): string {
  return new Date(date).toLocaleString([], {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function actionIcon(action: string): 'cpu' | 'box' | 'lock' | 'upload' | 'key' | 'archive' | 'activity' | 'zap' | 'settings' {
  if (action.startsWith('vm')) return 'cpu';
  if (action.startsWith('docker') || action.startsWith('app')) return 'box';
  if (action.startsWith('auth') || action.startsWith('session')) return 'lock';
  if (action.startsWith('backup')) return 'archive';
  if (action.startsWith('credential') || action.startsWith('github')) return 'key';
  if (action.startsWith('nginx') || action.startsWith('ssl') || action.startsWith('domain')) return 'settings';
  if (action.startsWith('ai')) return 'zap';
  return 'activity';
}

export default function AuditScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { activeServer } = useServer();
  const [search, setSearch] = useState('');
  const [resultFilter, setResultFilter] = useState<'all' | 'ok' | 'error'>('all');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const query = useQuery({
    queryKey: ['audit', activeServer?.id, resultFilter],
    queryFn: () => api.audit.list({
      limit: 100,
      serverId: activeServer?.id,
      result: resultFilter === 'all' ? undefined : resultFilter,
    }),
    refetchInterval: 30_000,
  });

  const filtered = (query.data ?? []).filter((e) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      e.action.toLowerCase().includes(q) ||
      (e.ipAddress ?? '').toLowerCase().includes(q) ||
      (e.targetType ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Audit Log</Text>
        {query.isFetching ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <View style={{ width: 22 }} />
        )}
      </View>

      {/* Filters */}
      <View style={[styles.filtersRow, { borderBottomColor: colors.border, backgroundColor: colors.background }]}>
        <TextInput
          style={[styles.searchInput, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground }]}
          placeholder="Search actions…"
          placeholderTextColor={colors.mutedForeground}
          value={search}
          onChangeText={setSearch}
        />
        <View style={styles.filterTabs}>
          {(['all', 'ok', 'error'] as const).map((r) => (
            <TouchableOpacity
              key={r}
              style={[
                styles.filterTab,
                { borderColor: colors.border },
                resultFilter === r && { backgroundColor: `${colors.primary}20`, borderColor: `${colors.primary}50` },
              ]}
              onPress={() => setResultFilter(r)}
            >
              <Text style={[styles.filterTabText, { color: resultFilter === r ? colors.primary : colors.mutedForeground }]}>
                {r.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        {query.isLoading ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
        ) : filtered.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="shield" size={36} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No events found</Text>
          </View>
        ) : (
          filtered.map((event) => (
            <AuditRow key={event.id} event={event} colors={colors} />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function AuditRow({ event, colors }: { event: AuditEvent; colors: ReturnType<typeof useColors> }) {
  const resultColor = RESULT_COLORS[event.result] ?? colors.mutedForeground;
  const icon = actionIcon(event.action);
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: `${colors.card}`, borderColor: colors.border }]}>
        <Feather name={icon} size={14} color={colors.mutedForeground} />
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={[styles.action, { color: colors.foreground }]} numberOfLines={1}>{event.action}</Text>
          <View style={[styles.resultDot, { backgroundColor: `${resultColor}20`, borderColor: `${resultColor}40` }]}>
            <Text style={[styles.resultText, { color: resultColor }]}>{event.result}</Text>
          </View>
        </View>
        <View style={styles.rowMeta}>
          {event.ipAddress && (
            <Text style={[styles.metaText, { color: colors.mutedForeground }]}>
              <Feather name="globe" size={10} color={colors.mutedForeground} /> {event.ipAddress}
            </Text>
          )}
          {event.targetType && event.targetId && (
            <Text style={[styles.metaText, { color: colors.mutedForeground }]}>
              {event.targetType}#{event.targetId}
            </Text>
          )}
        </View>
        <Text style={[styles.dateText, { color: colors.mutedForeground }]}>{formatDate(event.createdAt)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  filtersRow: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, gap: 8 },
  searchInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, fontFamily: 'Inter_400Regular', fontSize: 14 },
  filterTabs: { flexDirection: 'row', gap: 8 },
  filterTab: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 5 },
  filterTabText: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  scroll: { paddingTop: 8 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 12 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10, paddingHorizontal: 16, borderBottomWidth: 1 },
  rowIcon: { width: 32, height: 32, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 2 },
  rowBody: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  action: { fontFamily: 'Inter_600SemiBold', fontSize: 13, flex: 1 },
  resultDot: { borderRadius: 6, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 2 },
  resultText: { fontFamily: 'Inter_600SemiBold', fontSize: 10, textTransform: 'uppercase' },
  rowMeta: { flexDirection: 'row', gap: 8 },
  metaText: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  dateText: { fontFamily: 'Inter_400Regular', fontSize: 11 },
});
