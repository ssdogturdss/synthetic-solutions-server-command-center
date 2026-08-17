import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, Backup } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';

const BACKUP_TYPES = [
  { value: 'nginx_config', label: 'NGINX Config', icon: 'settings' as const },
  { value: 'application', label: 'Application', icon: 'box' as const },
  { value: 'docker_volume', label: 'Docker Volume', icon: 'database' as const },
  { value: 'postgres', label: 'PostgreSQL', icon: 'database' as const },
  { value: 'vm_snapshot', label: 'VM Snapshot', icon: 'cpu' as const },
  { value: 'full', label: 'Full Backup', icon: 'archive' as const },
] as const;

function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return '—';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${(bytes / 1e3).toFixed(0)} KB`;
}

function formatDate(date: string | null | undefined): string {
  if (!date) return '—';
  return new Date(date).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function BackupsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { activeServer } = useServer();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [selectedType, setSelectedType] = useState('nginx_config');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const query = useQuery({
    queryKey: ['backups', activeServer?.id],
    queryFn: () => api.backups.list(activeServer!.id),
    enabled: !!activeServer,
    // Poll faster while any backup is in-progress so progress feels live.
    refetchInterval: (query) => {
      const backups = (query.state.data ?? []) as { status: string }[];
      const hasActive = backups.some((b) => b.status === 'RUNNING' || b.status === 'VERIFYING');
      return hasActive ? 3_000 : 10_000;
    },
  });

  const createMutation = useMutation({
    mutationFn: (type: string) =>
      api.backups.create(activeServer!.id, {
        name: `${type}-${new Date().toISOString().slice(0, 10)}`,
        type,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['backups', activeServer?.id] });
      setShowCreate(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const retryMutation = useMutation({
    mutationFn: (backup: Backup) =>
      api.backups.create(activeServer!.id, {
        name: `${backup.type}-retry-${new Date().toISOString().slice(0, 10)}`,
        type: backup.type,
        destinationType: backup.destinationType,
        destination: backup.destination ?? undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['backups', activeServer?.id] });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.backups.delete(activeServer!.id, id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['backups', activeServer?.id] });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: number) => api.backups.restore(activeServer!.id, id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['backups', activeServer?.id] });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const handleRestore = (backup: Backup) => {
    Alert.alert(
      'Restore Backup',
      `Restore "${backup.name}"?\n\nThis will overwrite current configuration. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', style: 'destructive', onPress: () => restoreMutation.mutate(backup.id) },
      ],
    );
  };

  const handleDelete = (backup: Backup) => {
    Alert.alert('Delete Backup', `Delete "${backup.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteMutation.mutate(backup.id) },
    ]);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Backups</Text>
        <TouchableOpacity onPress={() => setShowCreate(true)} disabled={!activeServer}>
          <Feather name="plus" size={22} color={activeServer ? colors.primary : colors.mutedForeground} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        {query.isLoading ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
        ) : !activeServer ? (
          <View style={styles.empty}>
            <Feather name="server" size={36} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No server selected</Text>
          </View>
        ) : query.data?.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="archive" size={36} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No backups yet</Text>
            <TouchableOpacity
              style={[styles.createFirstBtn, { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` }]}
              onPress={() => setShowCreate(true)}
            >
              <Feather name="plus" size={16} color={colors.primary} />
              <Text style={[styles.createFirstText, { color: colors.primary }]}>Create first backup</Text>
            </TouchableOpacity>
          </View>
        ) : (
          query.data?.map((backup) => (
            <BackupCard
              key={backup.id}
              backup={backup}
              colors={colors}
              onRestore={() => handleRestore(backup)}
              onDelete={() => handleDelete(backup)}
              onRetry={() => retryMutation.mutate(backup)}
              retrying={retryMutation.isPending && retryMutation.variables?.id === backup.id}
            />
          ))
        )}
      </ScrollView>

      {/* Create backup modal */}
      <Modal visible={showCreate} transparent animationType="slide" onRequestClose={() => setShowCreate(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>New Backup</Text>
              <TouchableOpacity onPress={() => setShowCreate(false)}>
                <Feather name="x" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.modalSubtitle, { color: colors.mutedForeground }]}>Select what to back up</Text>
            <View style={styles.typeGrid}>
              {BACKUP_TYPES.map((t) => (
                <TouchableOpacity
                  key={t.value}
                  style={[
                    styles.typeBtn,
                    { backgroundColor: colors.background, borderColor: selectedType === t.value ? colors.primary : colors.border },
                    selectedType === t.value && { backgroundColor: `${colors.primary}12` },
                  ]}
                  onPress={() => setSelectedType(t.value)}
                >
                  <Feather name={t.icon} size={20} color={selectedType === t.value ? colors.primary : colors.mutedForeground} />
                  <Text style={[styles.typeBtnText, { color: selectedType === t.value ? colors.primary : colors.foreground }]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={[styles.runBtn, { backgroundColor: colors.primary, opacity: createMutation.isPending ? 0.6 : 1 }]}
              onPress={() => createMutation.mutate(selectedType)}
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Feather name="play" size={16} color="#000" />
              )}
              <Text style={styles.runBtnText}>{createMutation.isPending ? 'Starting…' : 'Start Backup'}</Text>
            </TouchableOpacity>
            {createMutation.isError && (
              <Text style={[styles.modalError, { color: colors.red }]}>
                {(createMutation.error as Error).message}
              </Text>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function BackupCard({
  backup,
  colors,
  onRestore,
  onDelete,
  onRetry,
  retrying,
}: {
  backup: Backup;
  colors: ReturnType<typeof useColors>;
  onRestore: () => void;
  onDelete: () => void;
  onRetry: () => void;
  retrying: boolean;
}) {
  const running = backup.status === 'RUNNING' || backup.status === 'VERIFYING';
  const failed = backup.status === 'FAILED';

  // Pick icon colour by status
  const iconColor = failed ? colors.red : colors.amber;
  const iconBg = failed ? `${colors.red}15` : `${colors.amber}15`;
  const iconBorder = failed ? `${colors.red}30` : `${colors.amber}30`;

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: failed ? `${colors.red}30` : colors.border }]}>
      <View style={styles.cardTop}>
        <View style={[styles.cardIcon, { backgroundColor: iconBg, borderColor: iconBorder }]}>
          <Feather name={failed ? 'alert-circle' : 'archive'} size={18} color={iconColor} />
        </View>
        <View style={styles.cardBody}>
          <Text style={[styles.cardTitle, { color: colors.foreground }]} numberOfLines={1}>{backup.name}</Text>
          <Text style={[styles.cardSub, { color: colors.mutedForeground }]}>
            {backup.type} · {formatSize(backup.sizeBytes)}
          </Text>
        </View>
        <StatusBadge status={backup.status} size="sm" />
      </View>

      <View style={[styles.cardMeta, { borderTopColor: colors.border }]}>
        <Text style={[styles.metaText, { color: colors.mutedForeground }]}>
          {backup.completedAt ? `Completed ${formatDate(backup.completedAt)}` : `Created ${formatDate(backup.createdAt)}`}
        </Text>
        {backup.destinationType && (
          <Text style={[styles.metaText, { color: colors.mutedForeground }]}>· {backup.destinationType}</Text>
        )}
      </View>

      {backup.error && (
        <View style={[styles.errorBox, { backgroundColor: `${colors.red}10`, borderColor: `${colors.red}25` }]}>
          <Feather name="alert-triangle" size={12} color={colors.red} style={{ marginTop: 1 }} />
          <Text style={[styles.errorText, { color: colors.red }]}>{backup.error}</Text>
        </View>
      )}

      {!running && (
        <View style={styles.cardActions}>
          {backup.status === 'SUCCESS' && (
            <TouchableOpacity style={[styles.actionBtn, { borderColor: colors.border }]} onPress={onRestore}>
              <Feather name="rotate-ccw" size={14} color={colors.foreground} />
              <Text style={[styles.actionBtnText, { color: colors.foreground }]}>Restore</Text>
            </TouchableOpacity>
          )}
          {failed && (
            <TouchableOpacity
              style={[styles.actionBtn, { borderColor: `${colors.primary}40`, opacity: retrying ? 0.6 : 1 }]}
              onPress={onRetry}
              disabled={retrying}
            >
              {retrying ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Feather name="refresh-cw" size={14} color={colors.primary} />
              )}
              <Text style={[styles.actionBtnText, { color: colors.primary }]}>{retrying ? 'Retrying…' : 'Retry'}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[styles.actionBtn, { borderColor: `${colors.red}40` }]} onPress={onDelete}>
            <Feather name="trash-2" size={14} color={colors.red} />
            <Text style={[styles.actionBtnText, { color: colors.red }]}>Delete</Text>
          </TouchableOpacity>
        </View>
      )}

      {running && (
        <View style={styles.runningRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.runningText, { color: colors.primary }]}>{backup.status === 'VERIFYING' ? 'Verifying…' : 'Running…'}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  scroll: { padding: 16, gap: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 12 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 15 },
  createFirstBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
  createFirstText: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardIcon: { width: 40, height: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  cardBody: { flex: 1 },
  cardTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  cardSub: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 2 },
  cardMeta: { flexDirection: 'row', gap: 4, borderTopWidth: 1, paddingTop: 8 },
  metaText: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, borderRadius: 8, borderWidth: 1, padding: 8 },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 12, flex: 1 },
  cardActions: { flexDirection: 'row', gap: 8 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
  actionBtnText: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  runningRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  runningText: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  modalSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 16 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontFamily: 'Inter_700Bold', fontSize: 20 },
  modalSubtitle: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  typeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  typeBtn: { width: '47%', borderRadius: 12, borderWidth: 1.5, padding: 14, alignItems: 'center', gap: 8 },
  typeBtnText: { fontFamily: 'Inter_500Medium', fontSize: 13, textAlign: 'center' },
  runBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 14 },
  runBtnText: { fontFamily: 'Inter_700Bold', fontSize: 16, color: '#000' },
  modalError: { fontFamily: 'Inter_400Regular', fontSize: 13, textAlign: 'center' },
});
