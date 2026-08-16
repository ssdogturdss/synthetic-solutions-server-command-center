import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/EmptyState';
import { api, Domain, NginxRule } from '@/lib/api';

export default function NetworkScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { activeServer } = useServer();

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const domainsQuery = useQuery({
    queryKey: ['domains', activeServer?.id],
    queryFn: () => api.domains.list(activeServer!.id),
    enabled: !!activeServer,
    refetchInterval: 30_000,
  });

  const nginxQuery = useQuery({
    queryKey: ['nginx', activeServer?.id],
    queryFn: () => api.nginx.list(activeServer!.id),
    enabled: !!activeServer,
    refetchInterval: 30_000,
  });

  const refetch = () => {
    domainsQuery.refetch();
    nginxQuery.refetch();
  };

  const isFetching = domainsQuery.isFetching || nginxQuery.isFetching;
  const isLoading = domainsQuery.isLoading || nginxQuery.isLoading;

  if (!activeServer) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>Network</Text>
        </View>
        <EmptyState
          icon="wifi"
          title="No server selected"
          description="Select a server in the Servers tab to view domains and NGINX rules."
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}
      >
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Network</Text>
        <View style={[styles.serverPill, { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` }]}>
          <View style={[styles.dot, { backgroundColor: activeServer.status === 'ONLINE' ? colors.primary : colors.mutedForeground }]} />
          <Text style={[styles.serverPillText, { color: colors.primary }]} numberOfLines={1}>
            {activeServer.name}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={isFetching && !isLoading} onRefresh={refetch} tintColor={colors.primary} colors={[colors.primary]} />
        }
      >
        {/* Domains */}
        <SectionHeader icon="globe" title="Domains" count={domainsQuery.data?.length ?? 0} colors={colors} />
        {domainsQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} style={styles.loader} />
        ) : domainsQuery.data?.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.emptyCardText, { color: colors.mutedForeground }]}>No domains configured</Text>
          </View>
        ) : (
          domainsQuery.data?.map((domain) => <DomainRow key={domain.id} domain={domain} colors={colors} />)
        )}

        {/* NGINX Rules */}
        <SectionHeader icon="share-2" title="NGINX Proxy Rules" count={nginxQuery.data?.length ?? 0} colors={colors} />
        {nginxQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} style={styles.loader} />
        ) : nginxQuery.data?.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.emptyCardText, { color: colors.mutedForeground }]}>No proxy rules configured</Text>
          </View>
        ) : (
          nginxQuery.data?.map((rule) => <NginxRow key={rule.id} rule={rule} colors={colors} />)
        )}
      </ScrollView>
    </View>
  );
}

function SectionHeader({
  icon, title, count, colors,
}: {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  count: number;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Feather name={icon} size={14} color={colors.primary} />
      <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{title}</Text>
      <View style={[styles.countBadge, { backgroundColor: `${colors.primary}15` }]}>
        <Text style={[styles.countText, { color: colors.primary }]}>{count}</Text>
      </View>
    </View>
  );
}

function DomainRow({ domain, colors }: { domain: Domain; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: `${colors.cyan}15`, borderColor: `${colors.cyan}30` }]}>
        <Feather name="globe" size={16} color={colors.cyan} />
      </View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, { color: colors.foreground }]} numberOfLines={1}>{domain.name}</Text>
        {domain.dnsProvider && (
          <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>DNS: {domain.dnsProvider}</Text>
        )}
      </View>
      <StatusBadge status={domain.sslStatus} size="sm" />
    </View>
  );
}

function NginxRow({ rule, colors }: { rule: NginxRule; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: `${colors.blue}15`, borderColor: `${colors.blue}30` }]}>
        <Feather name="share-2" size={16} color={colors.blue} />
      </View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, { color: colors.foreground }]} numberOfLines={1}>{rule.domain}</Text>
        <Text style={[styles.rowSub, { color: colors.mutedForeground }]} numberOfLines={1}>→ {rule.target}</Text>
      </View>
      <StatusBadge status={rule.isActive ? 'ONLINE' : 'OFFLINE'} size="sm" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  serverPill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4, maxWidth: 160 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  serverPillText: { fontFamily: 'Inter_500Medium', fontSize: 12 },
  scroll: { padding: 16, gap: 10 },
  loader: { marginVertical: 16 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, marginBottom: 6 },
  sectionTitle: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, flex: 1 },
  countBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  countText: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  emptyCard: { borderRadius: 12, borderWidth: 1, padding: 16, alignItems: 'center' },
  emptyCardText: { fontFamily: 'Inter_400Regular', fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, padding: 12, gap: 12 },
  rowIcon: { width: 38, height: 38, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  rowSub: { fontFamily: 'Inter_400Regular', fontSize: 12 },
});
