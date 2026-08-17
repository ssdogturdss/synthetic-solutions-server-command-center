/**
 * Application detail screen — status, deployment history, management actions.
 */

import React from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet,
  ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { Deployment } from '@/lib/api';

const STATUS_COLORS: Record<string, string> = {
  RUNNING: '#22C55E', STOPPED: '#6B7280', DEPLOYING: '#F59E0B',
  BUILDING: '#60A5FA', FAILED: '#EF4444', SUCCESS: '#22C55E',
  QUEUED: '#9CA3AF', CLONING: '#60A5FA', STARTING: '#A78BFA',
  CONFIGURING: '#F59E0B', HEALTH_CHECK: '#34D399', ROLLED_BACK: '#6B7280',
};

function formatDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function AppDetailScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const { id } = useLocalSearchParams<{ id: string }>();
  const appId = parseInt(id ?? '0', 10);
  const sid = activeServer?.id ?? 0;
  const qc = useQueryClient();

  const { data: app, isLoading: appLoading, refetch } = useQuery({
    queryKey: ['app', sid, appId],
    queryFn: () => api.applications.get(sid, appId),
    enabled: !!appId,
    refetchInterval: 8_000,
  });

  const { data: deployments, isLoading: depLoading } = useQuery({
    queryKey: ['app-deployments', appId],
    queryFn: () => api.applications.deployments(sid, appId),
    enabled: !!appId,
  });

  const actionMut = useMutation({
    mutationFn: (action: 'start' | 'stop' | 'restart' | 'redeploy') =>
      api.applications.action(sid, appId, action),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['app', sid, appId] });
      void qc.invalidateQueries({ queryKey: ['apps', sid] });
    },
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Action failed'),
  });

  const deleteMut = useMutation({
    mutationFn: () => api.applications.delete(sid, appId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['apps', sid] });
      router.replace('/apps');
    },
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Delete failed'),
  });

  if (appLoading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.centered}><ActivityIndicator size="large" color={colors.primary} /></View>
      </SafeAreaView>
    );
  }

  if (!app) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.centered}>
          <Text style={{ color: colors.red }}>Application not found</Text>
          <TouchableOpacity onPress={() => router.back()}><Text style={{ color: colors.primary }}>Go back</Text></TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const statusColor = STATUS_COLORS[app.status] ?? colors.mutedForeground;
  const isRunning = app.status === 'RUNNING';

  const renderDeployment = (dep: Deployment) => {
    const depColor = STATUS_COLORS[dep.status] ?? colors.mutedForeground;
    return (
      <View key={dep.id} style={[styles.depRow, { borderBottomColor: colors.border }]}>
        <View style={[styles.depDot, { backgroundColor: depColor }]} />
        <View style={styles.depBody}>
          <Text style={[styles.depStatus, { color: depColor }]}>{dep.status}</Text>
          <Text style={[styles.depDate, { color: colors.mutedForeground }]}>
            {formatDate(dep.createdAt)}
            {dep.completedAt ? ` · ${formatDate(dep.completedAt)}` : ''}
          </Text>
          {dep.commitSha && (
            <Text style={[styles.depSha, { color: colors.mutedForeground }]}>
              {dep.commitSha.slice(0, 7)}
            </Text>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]} numberOfLines={1}>
          {app.name}
        </Text>
        <TouchableOpacity
          onPress={() => Alert.alert(app.name, undefined, [
            { text: 'Redeploy', onPress: () => actionMut.mutate('redeploy') },
            { text: 'Delete', style: 'destructive', onPress: () => Alert.alert('Delete?', `This will stop and remove "${app.name}".`, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => deleteMut.mutate() },
            ]) },
            { text: 'Cancel', style: 'cancel' },
          ])}
          style={styles.moreBtn}
        >
          <Feather name="more-vertical" size={20} color={colors.foreground} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={appLoading} onRefresh={refetch} tintColor={colors.primary} />}
      >
        {/* Status card */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: `${statusColor}30` }]}>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
            <Text style={[styles.statusLabel, { color: statusColor }]}>{app.status}</Text>
          </View>
          {app.domain && (
            <View style={styles.infoRow}>
              <Feather name="globe" size={14} color={colors.mutedForeground} />
              <Text style={[styles.infoText, { color: colors.foreground }]}>{app.domain}</Text>
            </View>
          )}
          {app.containerName && (
            <View style={styles.infoRow}>
              <Feather name="box" size={14} color={colors.mutedForeground} />
              <Text style={[styles.infoText, { color: colors.foreground }]}>{app.containerName}</Text>
            </View>
          )}
          <View style={styles.infoRow}>
            <Feather name="cpu" size={14} color={colors.mutedForeground} />
            <Text style={[styles.infoText, { color: colors.mutedForeground }]}>{app.deploymentType}</Text>
          </View>
          {app.internalPort && (
            <View style={styles.infoRow}>
              <Feather name="radio" size={14} color={colors.mutedForeground} />
              <Text style={[styles.infoText, { color: colors.mutedForeground }]}>Port {app.internalPort}</Text>
            </View>
          )}
        </View>

        {/* Action buttons */}
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: isRunning ? `${colors.amber}18` : `${colors.green}18`, borderColor: isRunning ? `${colors.amber}40` : `${colors.green}40` }]}
            onPress={() => actionMut.mutate(isRunning ? 'stop' : 'start')}
            disabled={actionMut.isPending}
          >
            <Feather name={isRunning ? 'pause-circle' : 'play-circle'} size={18} color={isRunning ? colors.amber : colors.green} />
            <Text style={[styles.actionBtnText, { color: isRunning ? colors.amber : colors.green }]}>
              {isRunning ? 'Stop' : 'Start'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: `${colors.blue}18`, borderColor: `${colors.blue}40` }]}
            onPress={() => actionMut.mutate('restart')}
            disabled={actionMut.isPending}
          >
            <Feather name="refresh-cw" size={18} color={colors.blue} />
            <Text style={[styles.actionBtnText, { color: colors.blue }]}>Restart</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: `${colors.primary}18`, borderColor: `${colors.primary}40` }]}
            onPress={() => actionMut.mutate('redeploy')}
            disabled={actionMut.isPending}
          >
            <Feather name="upload-cloud" size={18} color={colors.primary} />
            <Text style={[styles.actionBtnText, { color: colors.primary }]}>Redeploy</Text>
          </TouchableOpacity>
        </View>

        {/* Deployment history */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>DEPLOYMENT HISTORY</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {depLoading ? (
            <ActivityIndicator color={colors.primary} style={{ margin: 16 }} />
          ) : !deployments?.length ? (
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No deployments yet</Text>
          ) : (
            deployments.map(renderDeployment)
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, gap: 12,
  },
  backBtn: { padding: 2 },
  headerTitle: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  moreBtn: { padding: 4 },
  content: { padding: 16, gap: 12 },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 10 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  statusLabel: { fontFamily: 'Inter_700Bold', fontSize: 16 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  infoText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  actions: { flexDirection: 'row', gap: 10 },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 12, borderRadius: 12, borderWidth: 1,
  },
  actionBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  sectionTitle: {
    fontFamily: 'Inter_600SemiBold', fontSize: 11,
    letterSpacing: 1.2, paddingHorizontal: 4,
  },
  depRow: {
    flexDirection: 'row', alignItems: 'flex-start',
    paddingVertical: 10, gap: 12,
  },
  depDot: { width: 8, height: 8, borderRadius: 4, marginTop: 4 },
  depBody: { flex: 1, gap: 3 },
  depStatus: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  depDate: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  depSha: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center', paddingVertical: 8 },
});
