import React, { useCallback } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';

interface HubSection {
  id: string;
  title: string;
  subtitle: string;
  icon: string;
  color: string;
  route: string;
  badge?: string | number;
  available: boolean;
  comingSoon?: boolean;
}

export default function ControlScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();

  const { data: vms, refetch: refetchVms, isLoading: loadingVms } = useQuery({
    queryKey: ['vms', activeServer?.id],
    queryFn: () => api.vms.list(activeServer!.id),
    enabled: !!activeServer && activeServer.status === 'ONLINE',
    staleTime: 30_000,
  });

  const running = vms?.filter((v) => v.status === 'RUNNING').length ?? 0;
  const vmCount = vms?.length ?? 0;

  const refresh = useCallback(async () => {
    await refetchVms();
  }, [refetchVms]);

  const sections: HubSection[] = [
    {
      id: 'vms',
      title: 'VM Manager',
      subtitle: activeServer?.status === 'ONLINE'
        ? `${running} running · ${vmCount} total`
        : 'KVM / libvirt virtual machines',
      icon: 'cpu',
      color: colors.purple,
      route: '/vms',
      badge: vmCount > 0 ? vmCount : undefined,
      available: !!activeServer,
    },
    {
      id: 'docker',
      title: 'Docker Control',
      subtitle: 'Containers, images, volumes & networks',
      icon: 'box',
      color: colors.blue,
      route: '/docker',
      available: !!activeServer,
    },
    {
      id: 'system',
      title: 'System Monitor',
      subtitle: 'Processes, services & resource usage',
      icon: 'activity',
      color: colors.cyan,
      route: '/system',
      available: !!activeServer,
    },
    {
      id: 'terminal',
      title: 'Terminal',
      subtitle: 'Interactive bash shell session',
      icon: 'terminal',
      color: colors.green,
      route: '/terminal',
      available: !!activeServer && activeServer.status === 'ONLINE',
    },
    {
      id: 'files',
      title: 'File Manager',
      subtitle: 'Browse, edit & manage server files',
      icon: 'folder',
      color: colors.amber,
      route: '/files',
      available: !!activeServer && activeServer.status === 'ONLINE',
    },
    {
      id: 'logs',
      title: 'Log Viewer',
      subtitle: 'System, Docker, NGINX & service logs',
      icon: 'file-text',
      color: colors.red,
      route: '/logs',
      available: !!activeServer && activeServer.status === 'ONLINE',
    },
    {
      id: 'apps',
      title: 'App Deployments',
      subtitle: 'Deploy & manage Git, Docker & compose apps',
      icon: 'upload-cloud',
      color: colors.green,
      route: '/apps',
      available: !!activeServer && activeServer.status === 'ONLINE',
    },
    {
      id: 'nginx',
      title: 'NGINX Manager',
      subtitle: 'Proxy rules, configs & live reload',
      icon: 'server',
      color: colors.cyan,
      route: '/nginx',
      available: !!activeServer && activeServer.status === 'ONLINE',
    },
    {
      id: 'domains',
      title: 'Domains & SSL',
      subtitle: 'DNS records, HTTPS certificates via certbot',
      icon: 'globe',
      color: colors.purple,
      route: '/domains',
      available: !!activeServer,
    },
    {
      id: 'backups',
      title: 'Backups',
      subtitle: 'Schedule & restore server, DB & config backups',
      icon: 'archive',
      color: colors.amber,
      route: '/backups',
      available: !!activeServer,
    },
    {
      id: 'github',
      title: 'GitHub',
      subtitle: 'Connect account, browse repos & deploy',
      icon: 'github',
      color: colors.foreground,
      route: '/github',
      available: true,
    },
    {
      id: 'assistant',
      title: 'AI Assistant',
      subtitle: 'Natural language commands — plan then confirm',
      icon: 'zap',
      color: colors.primary,
      route: '/assistant',
      available: !!activeServer,
    },
    {
      id: 'credentials',
      title: 'Credentials',
      subtitle: 'Encrypted API keys & secrets vault',
      icon: 'key',
      color: colors.purple,
      route: '/credentials',
      available: true,
    },
    {
      id: 'audit',
      title: 'Audit Log',
      subtitle: 'Searchable history of all server actions',
      icon: 'shield',
      color: colors.blue,
      route: '/audit',
      available: true,
    },
  ];

  const renderSection = (section: HubSection) => {
    const disabled = !section.available || section.comingSoon;

    return (
      <TouchableOpacity
        key={section.id}
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: section.available && !section.comingSoon
              ? `${section.color}30`
              : colors.border,
            opacity: disabled ? 0.5 : 1,
          },
        ]}
        onPress={() => {
          if (!disabled) router.push(section.route as any);
        }}
        activeOpacity={disabled ? 1 : 0.75}
        disabled={disabled}
      >
        <View style={[styles.iconBox, { backgroundColor: `${section.color}18` }]}>
          <Feather name={section.icon as any} size={22} color={section.color} />
        </View>

        <View style={styles.cardBody}>
          <View style={styles.cardTitleRow}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>
              {section.title}
            </Text>
            {section.comingSoon && (
              <View style={[styles.soonBadge, { backgroundColor: `${colors.amber}18`, borderColor: `${colors.amber}30` }]}>
                <Text style={[styles.soonText, { color: colors.amber }]}>Soon</Text>
              </View>
            )}
            {section.badge !== undefined && (
              <View style={[styles.countBadge, { backgroundColor: `${section.color}20` }]}>
                <Text style={[styles.countText, { color: section.color }]}>
                  {section.badge}
                </Text>
              </View>
            )}
          </View>
          <Text style={[styles.cardSubtitle, { color: colors.mutedForeground }]}>
            {section.subtitle}
          </Text>
        </View>

        {!section.comingSoon && (
          <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
        )}
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top']}
    >
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={[styles.heading, { color: colors.foreground }]}>Control Center</Text>
          {activeServer ? (
            <Text style={[styles.subheading, { color: colors.mutedForeground }]}>
              {activeServer.name}
              {activeServer.status === 'ONLINE' && (
                <Text style={{ color: colors.green }}> · Online</Text>
              )}
              {activeServer.status !== 'ONLINE' && (
                <Text style={{ color: colors.amber }}> · {activeServer.status}</Text>
              )}
            </Text>
          ) : (
            <Text style={[styles.subheading, { color: colors.mutedForeground }]}>
              No server selected
            </Text>
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={loadingVms}
            onRefresh={refresh}
            tintColor={colors.primary}
          />
        }
      >
        {!activeServer ? (
          <EmptyState
            icon="server"
            title="No server selected"
            description="Pick a server from the Servers tab to access Control Center tools."
          />
        ) : (
          <>
            <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
              AVAILABLE NOW
            </Text>
            {sections.map(renderSection)}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heading: {
    fontFamily: 'Inter_700Bold',
    fontSize: 26,
    letterSpacing: -0.5,
  },
  subheading: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    marginTop: 2,
  },
  scroll: { paddingHorizontal: 16, paddingBottom: 40, gap: 0 },
  sectionLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 1.2,
    marginTop: 16,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 10,
  },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { flex: 1 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 3 },
  cardTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  cardSubtitle: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 18 },
  soonBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  soonText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  countText: { fontFamily: 'Inter_700Bold', fontSize: 12 },
});
