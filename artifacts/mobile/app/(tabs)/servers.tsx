import React, { useCallback } from 'react';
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

export default function ServersScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeServer, setActiveServer } = useServer();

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
});
