/**
 * Log Viewer screen — real-time server log browsing.
 *
 * Sources: System (journalctl), Service (by name), Docker (by container),
 *          NGINX (access/error).
 *
 * Features:
 * - Source tab selector
 * - Live refresh toggle (polls every 3 s)
 * - Severity filter (ALL / INFO / WARN / ERROR / DEBUG)
 * - Search bar with result highlighting
 * - Color-coded severity badges
 * - Export (copy to clipboard)
 * - Auto-scroll when live mode is on
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  Alert,
  Clipboard,
  Switch,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { LogLine, DockerContainer } from '@/lib/api';

// ── Types ─────────────────────────────────────────────────────────────────────

type LogSource = 'system' | 'service' | 'docker' | 'nginx';
type Severity = 'ALL' | 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
type NginxType = 'access' | 'error';

const SEVERITY_COLORS: Record<string, string> = {
  ERROR: '#EF4444',
  WARN: '#F59E0B',
  INFO: '#22C55E',
  DEBUG: '#60A5FA',
};

const WATCHED_SERVICES = ['nginx', 'docker', 'postgresql', 'redis-server', 'ssh', 'ufw', 'libvirtd'];

function matchesSeverity(line: LogLine, filter: Severity): boolean {
  if (filter === 'ALL') return true;
  return line.severity.toUpperCase() === filter;
}

function matchesSearch(line: LogLine, query: string): boolean {
  if (!query.trim()) return true;
  return line.line.toLowerCase().includes(query.toLowerCase());
}

// ── Highlight search text ─────────────────────────────────────────────────────

function HighlightedText({
  text,
  query,
  baseColor,
}: {
  text: string;
  query: string;
  baseColor: string;
}) {
  if (!query.trim()) {
    return <Text style={{ color: baseColor }}>{text}</Text>;
  }
  const lower = text.toLowerCase();
  const lowerQ = query.toLowerCase();
  const idx = lower.indexOf(lowerQ);
  if (idx === -1) return <Text style={{ color: baseColor }}>{text}</Text>;
  return (
    <Text style={{ color: baseColor }}>
      {text.slice(0, idx)}
      <Text style={{ backgroundColor: '#F59E0B33', color: '#F59E0B' }}>
        {text.slice(idx, idx + query.length)}
      </Text>
      {text.slice(idx + query.length)}
    </Text>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function LogsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();

  const [source, setSource] = useState<LogSource>('system');
  const [serviceName, setServiceName] = useState(WATCHED_SERVICES[0] ?? 'nginx');
  const [dockerId, setDockerId] = useState('');
  const [nginxType, setNginxType] = useState<NginxType>('access');

  const [lines, setLines] = useState<LogLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [liveMode, setLiveMode] = useState(false);
  const [severity, setSeverity] = useState<Severity>('ALL');
  const [search, setSearch] = useState('');

  const [containers, setContainers] = useState<DockerContainer[]>([]);

  const liveRef = useRef(false);
  const listRef = useRef<FlatList>(null);
  const sid = activeServer?.id ?? 0;

  // ── Load data ───────────────────────────────────────────────────────────────

  const fetchLogs = useCallback(async () => {
    if (!activeServer) return;
    setLoading(true);
    setError(null);
    try {
      let data: { lines: LogLine[] };
      switch (source) {
        case 'system':
          data = await api.logs.system(sid, { lines: 200 });
          break;
        case 'service':
          data = await api.logs.service(sid, serviceName, { lines: 200 });
          break;
        case 'docker':
          if (!dockerId) { setLoading(false); return; }
          data = await api.logs.docker(sid, dockerId, { lines: 200 });
          break;
        case 'nginx':
          data = await api.logs.nginx(sid, { type: nginxType, lines: 200 });
          break;
        default:
          return;
      }
      setLines(data.lines);
      if (liveRef.current) {
        setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 80);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  }, [activeServer, source, serviceName, dockerId, nginxType, sid]);

  // Load on source change
  useEffect(() => { void fetchLogs(); }, [source, serviceName, dockerId, nginxType]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load docker containers for the picker
  useEffect(() => {
    if (!activeServer || source !== 'docker') return;
    api.docker.containers(sid).then((c) => {
      setContainers(c);
      if (c.length > 0 && !dockerId) setDockerId(c[0]!.id);
    }).catch(() => {});
  }, [activeServer, source, sid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live polling
  useEffect(() => {
    liveRef.current = liveMode;
    if (!liveMode) return;
    const id = setInterval(() => { void fetchLogs(); }, 3000);
    return () => clearInterval(id);
  }, [liveMode, fetchLogs]);

  // ── Filtered lines ──────────────────────────────────────────────────────────

  const displayed = lines.filter(
    (l) => matchesSeverity(l, severity) && matchesSearch(l, search),
  );

  // ── Export ──────────────────────────────────────────────────────────────────

  const handleExport = useCallback(() => {
    const text = displayed.map((l) => l.line).join('\n');
    Clipboard.setString(text);
    Alert.alert('Copied', `${displayed.length} log lines copied to clipboard`);
  }, [displayed]);

  // ── Render ──────────────────────────────────────────────────────────────────

  const sources: { id: LogSource; label: string; icon: string }[] = [
    { id: 'system', label: 'System', icon: 'monitor' },
    { id: 'service', label: 'Service', icon: 'settings' },
    { id: 'docker', label: 'Docker', icon: 'box' },
    { id: 'nginx', label: 'NGINX', icon: 'globe' },
  ];

  const severities: Severity[] = ['ALL', 'INFO', 'WARN', 'ERROR', 'DEBUG'];

  const renderLogLine = ({ item }: { item: LogLine }) => {
    const sev = item.severity.toUpperCase() as Severity;
    const severityColor = SEVERITY_COLORS[sev] ?? colors.foreground;
    return (
      <View style={styles.logRow}>
        <View style={[styles.severityDot, { backgroundColor: severityColor }]} />
        <View style={styles.logContent}>
          {item.ts && (
            <Text style={[styles.logTs, { color: colors.mutedForeground }]}>
              {item.ts.replace('T', ' ').slice(0, 19)}
            </Text>
          )}
          <HighlightedText
            text={item.line}
            query={search}
            baseColor={colors.foreground}
          />
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Log Viewer</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity onPress={handleExport} style={styles.headerBtn}>
            <Feather name="download" size={18} color={colors.mutedForeground} />
          </TouchableOpacity>
          <TouchableOpacity onPress={fetchLogs} style={styles.headerBtn}>
            <Feather name="refresh-cw" size={17} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Source tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabsScroll}>
        <View style={styles.tabs}>
          {sources.map((s) => {
            const active = s.id === source;
            return (
              <TouchableOpacity
                key={s.id}
                style={[
                  styles.tab,
                  { backgroundColor: active ? `${colors.primary}18` : 'transparent', borderColor: active ? colors.primary : colors.border },
                ]}
                onPress={() => { setSource(s.id); setLines([]); setError(null); }}
              >
                <Feather name={s.icon as any} size={14} color={active ? colors.primary : colors.mutedForeground} />
                <Text style={[styles.tabLabel, { color: active ? colors.primary : colors.mutedForeground }]}>
                  {s.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      {/* Sub-selectors */}
      {source === 'service' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.subScroll}>
          <View style={styles.subTabs}>
            {WATCHED_SERVICES.map((svc) => (
              <TouchableOpacity
                key={svc}
                style={[styles.subTab, { borderColor: svc === serviceName ? colors.primary : colors.border }]}
                onPress={() => { setServiceName(svc); setLines([]); }}
              >
                <Text style={[styles.subTabText, { color: svc === serviceName ? colors.primary : colors.mutedForeground }]}>
                  {svc}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      )}

      {source === 'docker' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.subScroll}>
          <View style={styles.subTabs}>
            {containers.length === 0
              ? <Text style={[styles.subTabText, { color: colors.mutedForeground }]}>Loading containers…</Text>
              : containers.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[styles.subTab, { borderColor: c.id === dockerId ? colors.primary : colors.border }]}
                  onPress={() => { setDockerId(c.id); setLines([]); }}
                >
                  <Text style={[styles.subTabText, { color: c.id === dockerId ? colors.primary : colors.mutedForeground }]}>
                    {c.name}
                  </Text>
                </TouchableOpacity>
              ))}
          </View>
        </ScrollView>
      )}

      {source === 'nginx' && (
        <View style={[styles.nginxToggle, { borderBottomColor: colors.border }]}>
          {(['access', 'error'] as NginxType[]).map((t) => (
            <TouchableOpacity
              key={t}
              style={[styles.nginxBtn, { backgroundColor: t === nginxType ? `${colors.primary}18` : 'transparent', borderColor: t === nginxType ? colors.primary : colors.border }]}
              onPress={() => { setNginxType(t); setLines([]); }}
            >
              <Text style={{ color: t === nginxType ? colors.primary : colors.mutedForeground, fontFamily: 'Inter_500Medium', fontSize: 13 }}>
                {t}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Controls: live + severity + search */}
      <View style={[styles.controls, { borderBottomColor: colors.border }]}>
        {/* Live toggle */}
        <View style={styles.liveToggle}>
          <Feather name="radio" size={13} color={liveMode ? colors.red : colors.mutedForeground} />
          <Text style={[styles.liveLabel, { color: liveMode ? colors.red : colors.mutedForeground }]}>
            Live
          </Text>
          <Switch
            value={liveMode}
            onValueChange={setLiveMode}
            trackColor={{ false: colors.border, true: `${colors.red}66` }}
            thumbColor={liveMode ? colors.red : colors.mutedForeground}
          />
        </View>

        {/* Severity filter */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.severityRow}>
            {severities.map((s) => (
              <TouchableOpacity
                key={s}
                style={[
                  styles.severityBtn,
                  { borderColor: s === severity ? (SEVERITY_COLORS[s] ?? colors.primary) : colors.border },
                ]}
                onPress={() => setSeverity(s)}
              >
                <Text style={{
                  fontSize: 11,
                  fontFamily: 'Inter_600SemiBold',
                  color: s === severity ? (SEVERITY_COLORS[s] ?? colors.primary) : colors.mutedForeground,
                }}>
                  {s}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </View>

      {/* Search bar */}
      <View style={[styles.searchBar, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Feather name="search" size={14} color={colors.mutedForeground} />
        <TextInput
          style={[styles.searchInput, { color: colors.foreground }]}
          value={search}
          onChangeText={setSearch}
          placeholder="Filter logs…"
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Text style={[styles.lineCount, { color: colors.mutedForeground }]}>
          {displayed.length}
        </Text>
      </View>

      {/* Log lines */}
      {loading && lines.length === 0 && (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
      {!loading && error && (
        <View style={styles.centered}>
          <Feather name="alert-circle" size={36} color={colors.red} />
          <Text style={[styles.errorText, { color: colors.red }]}>{error}</Text>
          <TouchableOpacity onPress={fetchLogs} style={[styles.retryBtn, { borderColor: colors.border }]}>
            <Text style={{ color: colors.foreground }}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}
      {!error && (
        <FlatList
          ref={listRef}
          data={displayed}
          keyExtractor={(_, i) => String(i)}
          renderItem={renderLogLine}
          ListEmptyComponent={
            !loading ? (
              <View style={styles.centered}>
                <Feather name="file-text" size={36} color={colors.mutedForeground} />
                <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No log lines</Text>
              </View>
            ) : null
          }
          onEndReached={() => {
            if (liveMode) {
              listRef.current?.scrollToEnd({ animated: true });
            }
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 12,
  },
  backBtn: { padding: 2 },
  headerTitle: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  headerActions: { flexDirection: 'row', gap: 4 },
  headerBtn: { padding: 6 },
  tabsScroll: { flexGrow: 0 },
  tabs: { flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  tabLabel: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  subScroll: { flexGrow: 0 },
  subTabs: { flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 6, gap: 6 },
  subTab: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  subTabText: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  nginxToggle: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 8,
    borderBottomWidth: 1,
  },
  nginxBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  controls: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  liveToggle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveLabel: { fontFamily: 'Inter_500Medium', fontSize: 13, flex: 1 },
  severityRow: { flexDirection: 'row', gap: 6 },
  severityBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginVertical: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
  },
  searchInput: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 13 },
  lineCount: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center' },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  retryBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, borderWidth: 1 },
  logRow: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 8,
    alignItems: 'flex-start',
  },
  severityDot: { width: 6, height: 6, borderRadius: 3, marginTop: 5 },
  logContent: { flex: 1 },
  logTs: { fontFamily: 'Inter_400Regular', fontSize: 10, marginBottom: 1 },
});
