/**
 * Applications list screen — shows deployed apps with status, actions.
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, FlatList, StyleSheet,
  ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { Application } from '@/lib/api';

const STATUS_CONFIG: Record<string, { color: string; label: string; icon: string }> = {
  RUNNING: { color: '#22C55E', label: 'Running', icon: 'check-circle' },
  STOPPED: { color: '#6B7280', label: 'Stopped', icon: 'pause-circle' },
  DEPLOYING: { color: '#F59E0B', label: 'Deploying…', icon: 'upload-cloud' },
  BUILDING: { color: '#60A5FA', label: 'Building…', icon: 'tool' },
  FAILED: { color: '#EF4444', label: 'Failed', icon: 'alert-circle' },
};

function StatusBadge({ status, colors }: { status: string; colors: ReturnType<typeof useColors> }) {
  const cfg = STATUS_CONFIG[status] ?? { color: colors.mutedForeground, label: status, icon: 'circle' };
  return (
    <View style={[styles.statusBadge, { backgroundColor: `${cfg.color}18`, borderColor: `${cfg.color}40` }]}>
      <Feather name={cfg.icon as any} size={11} color={cfg.color} />
      <Text style={[styles.statusText, { color: cfg.color }]}>{cfg.label}</Text>
    </View>
  );
}

export default function AppsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const qc = useQueryClient();
  const sid = activeServer?.id ?? 0;

  const { data: apps, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ['apps', sid],
    queryFn: () => api.applications.list(sid),
    enabled: !!activeServer,
    refetchInterval: 10_000,
  });

  const actionMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'start' | 'stop' | 'restart' | 'redeploy' }) =>
      api.applications.action(sid, id, action),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['apps', sid] });
    },
    onError: (err) => {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Action failed');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.applications.delete(sid, id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['apps', sid] }),
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Delete failed'),
  });

  const confirmDelete = (app: Application) => {
    Alert.alert(`Delete "${app.name}"?`, 'This will stop and remove the application.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteMutation.mutate(app.id) },
    ]);
  };

  const showActions = (app: Application) => {
    const isRunning = app.status === 'RUNNING';
    const options = [
      { text: 'View Details', onPress: () => router.push(`/apps/${app.id}`) },
      ...(isRunning
        ? [{ text: 'Stop', onPress: () => actionMutation.mutate({ id: app.id, action: 'stop' }) }]
        : [{ text: 'Start', onPress: () => actionMutation.mutate({ id: app.id, action: 'start' }) }]),
      { text: 'Restart', onPress: () => actionMutation.mutate({ id: app.id, action: 'restart' }) },
      { text: 'Redeploy', onPress: () => actionMutation.mutate({ id: app.id, action: 'redeploy' }) },
      { text: 'Delete', style: 'destructive' as const, onPress: () => confirmDelete(app) },
      { text: 'Cancel', style: 'cancel' as const },
    ];
    Alert.alert(app.name, app.domain ?? app.deploymentType, options);
  };

  const renderApp = ({ item }: { item: Application }) => (
    <TouchableOpacity
      style={[styles.appCard, { backgroundColor: colors.card, borderColor: colors.border }]}
      onPress={() => router.push(`/apps/${item.id}`)}
      onLongPress={() => showActions(item)}
      activeOpacity={0.75}
    >
      <View style={[styles.appIcon, { backgroundColor: `${colors.blue}18` }]}>
        <Feather name="package" size={20} color={colors.blue} />
      </View>
      <View style={styles.appBody}>
        <View style={styles.appTitleRow}>
          <Text style={[styles.appName, { color: colors.foreground }]} numberOfLines={1}>
            {item.name}
          </Text>
          <StatusBadge status={item.status} colors={colors} />
        </View>
        <Text style={[styles.appMeta, { color: colors.mutedForeground }]} numberOfLines={1}>
          {item.domain ? `🌐 ${item.domain}` : item.deploymentType}
        </Text>
        {item.containerName && (
          <Text style={[styles.appContainer, { color: colors.mutedForeground }]} numberOfLines={1}>
            📦 {item.containerName}
          </Text>
        )}
      </View>
      <TouchableOpacity onPress={() => showActions(item)} style={styles.moreBtn}>
        <Feather name="more-vertical" size={18} color={colors.mutedForeground} />
      </TouchableOpacity>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Applications</Text>
        <TouchableOpacity
          style={[styles.templateBtn, { backgroundColor: `${colors.primary}18`, borderColor: `${colors.primary}40` }]}
          onPress={() => router.push('/apps/templates')}
        >
          <Feather name="grid" size={14} color={colors.primary} />
          <Text style={[styles.templateBtnText, { color: colors.primary }]}>Templates</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.deployBtn, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/apps/new')}
        >
          <Feather name="plus" size={16} color="#000" />
          <Text style={styles.deployBtnText}>Deploy</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={apps ?? []}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderApp}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={colors.primary} />
          }
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Feather name="package" size={40} color={colors.mutedForeground} />
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No Applications</Text>
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                Deploy your first app from GitHub, Docker, or Git
              </Text>
              <TouchableOpacity
                style={[styles.emptyBtn, { backgroundColor: colors.primary }]}
                onPress={() => router.push('/apps/new')}
              >
                <Text style={{ fontFamily: 'Inter_600SemiBold', color: '#000' }}>Deploy First App</Text>
              </TouchableOpacity>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, gap: 12,
  },
  backBtn: { padding: 2 },
  headerTitle: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  templateBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1,
  },
  templateBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  deployBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10,
  },
  deployBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: '#000' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  list: { padding: 16, gap: 10 },
  appCard: {
    flexDirection: 'row', alignItems: 'center',
    borderRadius: 14, borderWidth: 1, padding: 14, gap: 12,
  },
  appIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  appBody: { flex: 1, gap: 3 },
  appTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  appName: { fontFamily: 'Inter_600SemiBold', fontSize: 15, flex: 1 },
  appMeta: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  appContainer: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  moreBtn: { padding: 4 },
  statusBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, borderWidth: 1,
  },
  statusText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  emptyTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 18 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center' },
  emptyBtn: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10, marginTop: 8 },
});
