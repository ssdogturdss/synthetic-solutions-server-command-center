import React, { useCallback, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Switch,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, type Vm, type BackgroundJob } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import { LoadingScreen } from '@/components/LoadingScreen';
import { JobProgressBar } from '@/components/JobProgressBar';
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

function DetailRow({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <Text style={[styles.rowLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.rowValue, { color: colors.foreground }]}>{value}</Text>
    </View>
  );
}

function ActionButton({
  icon,
  label,
  color,
  onPress,
  disabled,
}: {
  icon: string;
  label: string;
  color: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <TouchableOpacity
      style={[
        styles.actionBtn,
        { backgroundColor: `${color}18`, borderColor: `${color}35`, opacity: disabled ? 0.4 : 1 },
      ]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.7}
    >
      <Feather name={icon as any} size={18} color={color} />
      <Text style={[styles.actionLabel, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function VmDetailScreen() {
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { activeServer } = useServer();
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const serverId = activeServer?.id ?? 0;
  const vmId = parseInt(id, 10);

  const { data: vm, isLoading, refetch } = useQuery({
    queryKey: ['vm', serverId, vmId],
    queryFn: () => api.vms.get(serverId, vmId),
    enabled: !!serverId && !isNaN(vmId),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (status === 'CREATING' || status === 'DELETING') return 3000;
      return false;
    },
  });

  const { data: jobs } = useQuery({
    queryKey: ['jobs', serverId],
    queryFn: () => api.jobs.list(serverId, 10),
    enabled: !!serverId,
    refetchInterval: vm?.status === 'CREATING' || vm?.status === 'DELETING' ? 3000 : false,
  });

  const activeJob = jobs?.find(
    (j) => j.status === 'RUNNING' || j.status === 'QUEUED',
  );

  const actionMut = useMutation({
    mutationFn: (action: 'start' | 'stop' | 'restart' | 'delete') =>
      api.vms.action(serverId, vmId, action),
    onSuccess: (_, action) => {
      if (action === 'delete') {
        router.back();
      }
      qc.invalidateQueries({ queryKey: ['vm', serverId, vmId] });
      qc.invalidateQueries({ queryKey: ['vms', serverId] });
    },
    onError: (err: any) => {
      Alert.alert('Action failed', err?.message ?? 'Unknown error');
    },
  });

  const handleAction = useCallback(
    (action: 'start' | 'stop' | 'restart' | 'delete') => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      if (action === 'delete') {
        setConfirmDelete(true);
        return;
      }
      actionMut.mutate(action);
    },
    [actionMut],
  );

  if (isLoading || !vm) return <LoadingScreen />;

  const statusColor = STATUS_COLOR[vm.status] ?? '#64748B';
  const isTransitioning = vm.status === 'CREATING' || vm.status === 'DELETING';

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['bottom']}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={refetch}
            tintColor={colors.primary}
          />
        }
      >
        {/* Hero card */}
        <View style={[styles.heroCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.heroIcon, { backgroundColor: `${statusColor}18` }]}>
            <Feather name="cpu" size={28} color={statusColor} />
          </View>
          <Text style={[styles.vmName, { color: colors.foreground }]}>{vm.name}</Text>
          {vm.os && (
            <Text style={[styles.vmOs, { color: colors.mutedForeground }]}>
              {vm.os} {vm.osVersion ?? ''}
            </Text>
          )}
          <View style={{ marginTop: 8 }}>
            <StatusBadge status={vm.status} />
          </View>
        </View>

        {/* Job progress if transitioning */}
        {isTransitioning && activeJob && (
          <JobProgressBar job={activeJob} style={styles.jobBar} />
        )}

        {/* Resource tiles */}
        <View style={styles.tiles}>
          <ResourceTile label="CPU Cores" value={String(vm.cpuCount)} icon="cpu" color={colors.purple} colors={colors} />
          <ResourceTile
            label="RAM"
            value={vm.ramMb >= 1024 ? `${(vm.ramMb / 1024).toFixed(0)} GB` : `${vm.ramMb} MB`}
            icon="database"
            color={colors.blue}
            colors={colors}
          />
          <ResourceTile label="Disk" value={`${vm.diskGb} GB`} icon="hard-drive" color={colors.cyan} colors={colors} />
          <ResourceTile label="Network" value={vm.network} icon="wifi" color={colors.green} colors={colors} />
        </View>

        {/* Actions */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>ACTIONS</Text>
        <View style={styles.actionsGrid}>
          {(vm.status === 'STOPPED' || vm.status === 'CRASHED') && (
            <ActionButton
              icon="play"
              label="Start"
              color={colors.green}
              disabled={isTransitioning}
              onPress={() => handleAction('start')}
            />
          )}
          {vm.status === 'RUNNING' && (
            <>
              <ActionButton
                icon="pause"
                label="Stop"
                color={colors.amber}
                disabled={isTransitioning}
                onPress={() => handleAction('stop')}
              />
              <ActionButton
                icon="refresh-cw"
                label="Restart"
                color={colors.blue}
                disabled={isTransitioning}
                onPress={() => handleAction('restart')}
              />
            </>
          )}
          <ActionButton
            icon="trash-2"
            label="Delete"
            color={colors.red}
            disabled={isTransitioning}
            onPress={() => handleAction('delete')}
          />
        </View>

        {/* Details */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>DETAILS</Text>
        <View style={[styles.detailsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <DetailRow label="VM ID" value={String(vm.id)} />
          <DetailRow label="Status" value={vm.status} />
          <DetailRow label="Network" value={vm.network} />
          {vm.os && <DetailRow label="OS" value={`${vm.os} ${vm.osVersion ?? ''}`.trim()} />}
          <DetailRow label="Autostart" value={vm.autostart ? 'Enabled' : 'Disabled'} />
          <DetailRow label="Created" value={new Date(vm.createdAt).toLocaleDateString()} />
          <View style={[styles.row, { borderBottomWidth: 0 }]}>
            <Text style={[styles.rowLabel, { color: colors.mutedForeground }]}>Server</Text>
            <Text style={[styles.rowValue, { color: colors.foreground }]}>
              {activeServer?.name ?? String(vm.serverId)}
            </Text>
          </View>
        </View>
      </ScrollView>

      <ConfirmModal
        visible={confirmDelete}
        title="Delete VM"
        message={`Delete "${vm.name}"? This action cannot be undone and all VM data will be lost.`}
        confirmLabel="Delete VM"
        onConfirm={() => {
          setConfirmDelete(false);
          actionMut.mutate('delete');
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </SafeAreaView>
  );
}

function ResourceTile({
  label,
  value,
  icon,
  color,
  colors,
}: {
  label: string;
  value: string;
  icon: string;
  color: string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.tileIcon, { backgroundColor: `${color}18` }]}>
        <Feather name={icon as any} size={16} color={color} />
      </View>
      <Text style={[styles.tileValue, { color: colors.foreground }]}>{value}</Text>
      <Text style={[styles.tileLabel, { color: colors.mutedForeground }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 16, gap: 16, paddingBottom: 40 },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 6,
  },
  heroIcon: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  vmName: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.4 },
  vmOs: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  jobBar: { borderRadius: 14 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flex: 1,
    minWidth: '44%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    alignItems: 'center',
    gap: 6,
  },
  tileIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileValue: { fontFamily: 'Inter_700Bold', fontSize: 16 },
  tileLabel: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  sectionTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 1.2,
    marginTop: 4,
  },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  actionBtn: {
    flex: 1,
    minWidth: '44%',
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: 'center',
    gap: 6,
  },
  actionLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  detailsCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
  },
  rowLabel: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  rowValue: { fontFamily: 'Inter_500Medium', fontSize: 14 },
});
