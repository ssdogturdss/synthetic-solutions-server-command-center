import React, { useCallback, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, type Vm } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/EmptyState';
import { LoadingScreen } from '@/components/LoadingScreen';
import { ConfirmModal } from '@/components/ConfirmModal';

const STATUS_COLOR: Record<string, string> = {
  RUNNING: '#22C55E',
  STOPPED: '#64748B',
  PAUSED: '#F59E0B',
  CREATING: '#3B82F6',
  DELETING: '#EF4444',
  CRASHED: '#EF4444',
  UNKNOWN: '#64748B',
};

function VmCard({
  vm,
  onAction,
  onPress,
}: {
  vm: Vm;
  onAction: (vm: Vm, action: 'start' | 'stop' | 'restart' | 'delete') => void;
  onPress: (vm: Vm) => void;
}) {
  const colors = useColors();
  const statusColor = STATUS_COLOR[vm.status] ?? '#64748B';

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      onPress={() => onPress(vm)}
      activeOpacity={0.8}
    >
      {/* Status strip */}
      <View style={[styles.strip, { backgroundColor: statusColor }]} />

      <View style={styles.cardInner}>
        <View style={styles.cardTop}>
          <View style={styles.cardMeta}>
            <Text style={[styles.vmName, { color: colors.foreground }]} numberOfLines={1}>
              {vm.name}
            </Text>
            {vm.os && (
              <Text style={[styles.vmOs, { color: colors.mutedForeground }]}>
                {vm.os} {vm.osVersion ?? ''}
              </Text>
            )}
          </View>
          <StatusBadge status={vm.status} />
        </View>

        {/* Resources */}
        <View style={styles.resources}>
          <ResourcePill icon="cpu" label={`${vm.cpuCount} CPU`} colors={colors} />
          <ResourcePill
            icon="database"
            label={vm.ramMb >= 1024 ? `${(vm.ramMb / 1024).toFixed(0)} GB RAM` : `${vm.ramMb} MB`}
            colors={colors}
          />
          <ResourcePill icon="hard-drive" label={`${vm.diskGb} GB`} colors={colors} />
        </View>

        {/* Actions */}
        <View style={styles.actions}>
          {vm.status === 'STOPPED' || vm.status === 'CRASHED' ? (
            <ActionBtn icon="play" color={colors.green} onPress={() => onAction(vm, 'start')} label="Start" />
          ) : vm.status === 'RUNNING' ? (
            <>
              <ActionBtn icon="square" color={colors.amber} onPress={() => onAction(vm, 'stop')} label="Stop" />
              <ActionBtn icon="refresh-cw" color={colors.blue} onPress={() => onAction(vm, 'restart')} label="Restart" />
            </>
          ) : null}
          <ActionBtn icon="trash-2" color={colors.red} onPress={() => onAction(vm, 'delete')} label="Delete" />
        </View>
      </View>
    </TouchableOpacity>
  );
}

function ResourcePill({
  icon,
  label,
  colors,
}: {
  icon: string;
  label: string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={[styles.pill, { backgroundColor: colors.surface }]}>
      <Feather name={icon as any} size={11} color={colors.mutedForeground} />
      <Text style={[styles.pillText, { color: colors.mutedForeground }]}>{label}</Text>
    </View>
  );
}

function ActionBtn({
  icon,
  color,
  onPress,
  label,
}: {
  icon: string;
  color: string;
  onPress: () => void;
  label: string;
}) {
  return (
    <TouchableOpacity
      style={[styles.actionBtn, { backgroundColor: `${color}18`, borderColor: `${color}30` }]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <Feather name={icon as any} size={13} color={color} />
      <Text style={[styles.actionBtnText, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}

interface DeleteTarget {
  vm: Vm;
}

export default function VmsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const qc = useQueryClient();
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const { data: vms, isLoading, refetch } = useQuery({
    queryKey: ['vms', activeServer?.id],
    queryFn: () => api.vms.list(activeServer!.id),
    enabled: !!activeServer,
    staleTime: 15_000,
  });

  const actionMut = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: number;
      action: 'start' | 'stop' | 'restart' | 'delete';
    }) => api.vms.action(activeServer!.id, id, action),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vms', activeServer?.id] }),
  });

  const handleAction = useCallback(
    (vm: Vm, action: 'start' | 'stop' | 'restart' | 'delete') => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      if (action === 'delete') {
        setDeleteTarget({ vm });
        return;
      }
      actionMut.mutate({ id: vm.id, action });
    },
    [actionMut],
  );

  const confirmDelete = useCallback(() => {
    if (!deleteTarget) return;
    actionMut.mutate({ id: deleteTarget.vm.id, action: 'delete' });
    setDeleteTarget(null);
  }, [deleteTarget, actionMut]);

  if (isLoading) return <LoadingScreen />;

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['bottom']}
    >
      <FlatList
        data={vms ?? []}
        keyExtractor={(v) => String(v.id)}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={refetch}
            tintColor={colors.primary}
          />
        }
        ListEmptyComponent={
          <EmptyState
            icon="cpu"
            title="No virtual machines"
            description="Create your first VM to get started."
            actionLabel="Create VM"
            onAction={() => router.push('/vms/create')}
          />
        }
        renderItem={({ item }) => (
          <VmCard
            vm={item}
            onAction={handleAction}
            onPress={(vm) => router.push(`/vms/${vm.id}` as any)}
          />
        )}
        ListHeaderComponent={
          vms?.length ? (
            <Text style={[styles.countLabel, { color: colors.mutedForeground }]}>
              {vms.length} virtual machine{vms.length !== 1 ? 's' : ''}
            </Text>
          ) : null
        }
      />

      {/* FAB */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.primary }]}
        onPress={() => router.push('/vms/create')}
        activeOpacity={0.8}
      >
        <Feather name="plus" size={22} color={colors.primaryForeground} />
      </TouchableOpacity>

      <ConfirmModal
        visible={!!deleteTarget}
        title="Delete VM"
        message={`Are you sure you want to delete "${deleteTarget?.vm.name}"? This cannot be undone.`}
        confirmLabel="Delete VM"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { padding: 16, gap: 12, paddingBottom: 100 },
  countLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    marginBottom: 4,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  strip: { width: 4 },
  cardInner: { flex: 1, padding: 14, gap: 12 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  cardMeta: { flex: 1 },
  vmName: { fontFamily: 'Inter_700Bold', fontSize: 16, letterSpacing: -0.2 },
  vmOs: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 2 },
  resources: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  pillText: { fontFamily: 'Inter_500Medium', fontSize: 11 },
  actions: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  actionBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  fab: {
    position: 'absolute',
    bottom: 28,
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#22C55E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
});
