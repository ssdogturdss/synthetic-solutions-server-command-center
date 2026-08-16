import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, type DockerContainer, type DockerImage, type DockerVolume, type DockerNetwork } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';
import { ConfirmModal } from '@/components/ConfirmModal';
import { StatusBadge } from '@/components/StatusBadge';

type Tab = 'containers' | 'images' | 'volumes' | 'networks';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'containers', label: 'Containers', icon: 'box' },
  { id: 'images', label: 'Images', icon: 'layers' },
  { id: 'volumes', label: 'Volumes', icon: 'hard-drive' },
  { id: 'networks', label: 'Networks', icon: 'git-branch' },
];

const STATE_COLOR: Record<string, string> = {
  running: '#22C55E',
  exited: '#64748B',
  paused: '#F59E0B',
  created: '#3B82F6',
  restarting: '#F59E0B',
  removing: '#EF4444',
  dead: '#EF4444',
};

// ─── Container card ──────────────────────────────────────────────────────────

function ContainerCard({ container, onAction, onLogs }: {
  container: DockerContainer;
  onAction: (name: string, action: 'start' | 'stop' | 'restart' | 'remove') => void;
  onLogs: (name: string) => void;
}) {
  const colors = useColors();
  const stateColor = STATE_COLOR[container.state] ?? '#64748B';
  const displayName = container.name.replace(/^\//, '');

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: `${stateColor}30` }]}>
      <View style={[styles.strip, { backgroundColor: stateColor }]} />
      <View style={styles.cardBody}>
        <View style={styles.cardHeader}>
          <View style={styles.cardLeft}>
            <Text style={[styles.containerName, { color: colors.foreground }]} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={[styles.imageName, { color: colors.mutedForeground }]} numberOfLines={1}>
              {container.image}
            </Text>
          </View>
          <View style={[styles.statePill, { backgroundColor: `${stateColor}20` }]}>
            <Text style={[styles.stateText, { color: stateColor }]}>{container.state}</Text>
          </View>
        </View>

        {/* Stats */}
        <View style={styles.statsRow}>
          <Stat icon="cpu" label="CPU" value={`${container.cpuPercent?.toFixed(1) ?? '—'}%`} colors={colors} />
          <Stat
            icon="database"
            label="RAM"
            value={
              container.memUsageMb != null
                ? `${container.memUsageMb.toFixed(0)} MB`
                : '—'
            }
            colors={colors}
          />
          {container.ports?.length > 0 && (
            <Stat
              icon="link"
              label="Ports"
              value={container.ports.slice(0, 2).map((p) => `${p.hostPort}`).join(', ')}
              colors={colors}
            />
          )}
        </View>

        {/* Actions */}
        <View style={styles.actionRow}>
          {container.state !== 'running' ? (
            <ActionChip icon="play" label="Start" color={colors.green} onPress={() => onAction(container.name, 'start')} />
          ) : (
            <>
              <ActionChip icon="square" label="Stop" color={colors.amber} onPress={() => onAction(container.name, 'stop')} />
              <ActionChip icon="refresh-cw" label="Restart" color={colors.blue} onPress={() => onAction(container.name, 'restart')} />
            </>
          )}
          <ActionChip icon="file-text" label="Logs" color={colors.cyan} onPress={() => onLogs(container.name)} />
          <ActionChip icon="trash-2" label="Remove" color={colors.red} onPress={() => onAction(container.name, 'remove')} />
        </View>
      </View>
    </View>
  );
}

function Stat({ icon, label, value, colors }: { icon: string; label: string; value: string; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.stat, { backgroundColor: colors.surface }]}>
      <Feather name={icon as any} size={10} color={colors.mutedForeground} />
      <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.statValue, { color: colors.foreground }]}>{value}</Text>
    </View>
  );
}

function ActionChip({ icon, label, color, onPress }: { icon: string; label: string; color: string; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[styles.actionChip, { backgroundColor: `${color}15`, borderColor: `${color}30` }]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <Feather name={icon as any} size={12} color={color} />
      <Text style={[styles.actionChipText, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}

// ─── Image card ──────────────────────────────────────────────────────────────

function ImageCard({ image, onRemove }: { image: DockerImage; onRemove: (id: string) => void }) {
  const colors = useColors();
  const tag = image.tags?.[0] ?? image.id.slice(7, 19);
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, paddingLeft: 16 }]}>
      <View style={styles.cardBody}>
        <View style={styles.cardHeader}>
          <View style={styles.cardLeft}>
            <Text style={[styles.containerName, { color: colors.foreground }]} numberOfLines={1}>{tag}</Text>
            {image.tags?.length > 1 && (
              <Text style={[styles.imageName, { color: colors.mutedForeground }]}>
                +{image.tags.length - 1} more tags
              </Text>
            )}
          </View>
          <Text style={[styles.statValue, { color: colors.mutedForeground }]}>
            {image.sizeMb ? `${image.sizeMb.toFixed(0)} MB` : '—'}
          </Text>
        </View>
        <View style={styles.actionRow}>
          <ActionChip icon="trash-2" label="Remove" color={colors.red} onPress={() => onRemove(image.id)} />
        </View>
      </View>
    </View>
  );
}

// ─── Volume card ─────────────────────────────────────────────────────────────

function VolumeCard({ volume }: { volume: DockerVolume }) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, paddingLeft: 16 }]}>
      <View style={styles.cardBody}>
        <View style={styles.cardHeader}>
          <View style={styles.cardLeft}>
            <Text style={[styles.containerName, { color: colors.foreground }]} numberOfLines={1}>{volume.name}</Text>
            <Text style={[styles.imageName, { color: colors.mutedForeground }]}>{volume.driver}</Text>
          </View>
          {volume.sizeMb != null && (
            <Text style={[styles.statValue, { color: colors.mutedForeground }]}>
              {volume.sizeMb.toFixed(0)} MB
            </Text>
          )}
        </View>
        <Text style={[styles.imageName, { color: colors.mutedForeground }]} numberOfLines={1}>
          {volume.mountpoint}
        </Text>
      </View>
    </View>
  );
}

// ─── Network card ────────────────────────────────────────────────────────────

function NetworkCard({ network }: { network: DockerNetwork }) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, paddingLeft: 16 }]}>
      <View style={styles.cardBody}>
        <View style={styles.cardHeader}>
          <View style={styles.cardLeft}>
            <Text style={[styles.containerName, { color: colors.foreground }]}>{network.name}</Text>
            <Text style={[styles.imageName, { color: colors.mutedForeground }]}>
              {network.driver} · {network.scope}
            </Text>
          </View>
          <View style={[styles.statePill, { backgroundColor: `${colors.blue}20` }]}>
            <Text style={[styles.stateText, { color: colors.blue }]}>{network.containers} container{network.containers !== 1 ? 's' : ''}</Text>
          </View>
        </View>
        {network.subnet && (
          <Text style={[styles.imageName, { color: colors.mutedForeground }]}>
            {network.subnet}{network.gateway ? ` · gw ${network.gateway}` : ''}
          </Text>
        )}
      </View>
    </View>
  );
}

// ─── Log viewer sheet ────────────────────────────────────────────────────────

function LogSheet({ serverId, containerName, onClose, colors }: {
  serverId: number;
  containerName: string;
  onClose: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['docker-logs', serverId, containerName],
    queryFn: () => api.docker.containerLogs(serverId, containerName, 200),
    staleTime: 0,
  });

  return (
    <View style={[styles.logSheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.logHeader}>
        <Text style={[styles.logTitle, { color: colors.foreground }]}>{containerName.replace(/^\//, '')} Logs</Text>
        <TouchableOpacity onPress={onClose}>
          <Feather name="x" size={20} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>
      <ScrollView style={styles.logScroll} contentContainerStyle={styles.logContent}>
        {isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (data?.lines?.length ?? 0) === 0 ? (
          <Text style={[styles.logEmpty, { color: colors.mutedForeground }]}>No log output</Text>
        ) : (
          data!.lines.map((line, i) => (
            <Text key={i} style={[styles.logLine, { color: colors.foreground }]}>
              {line}
            </Text>
          ))
        )}
      </ScrollView>
    </View>
  );
}

// ─── Pull image sheet ────────────────────────────────────────────────────────

function PullSheet({ onPull, onClose, colors }: {
  onPull: (image: string) => void;
  onClose: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  const [image, setImage] = useState('');
  return (
    <View style={[styles.logSheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.logHeader}>
        <Text style={[styles.logTitle, { color: colors.foreground }]}>Pull Image</Text>
        <TouchableOpacity onPress={onClose}><Feather name="x" size={20} color={colors.mutedForeground} /></TouchableOpacity>
      </View>
      <View style={styles.logContent}>
        <TextInput
          style={[styles.pullInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.foreground }]}
          placeholder="e.g. nginx:latest"
          placeholderTextColor={colors.mutedForeground}
          value={image}
          onChangeText={setImage}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity
          style={[styles.pullBtn, { backgroundColor: colors.primary }]}
          onPress={() => { if (image.trim()) { onPull(image.trim()); onClose(); } }}
          activeOpacity={0.8}
        >
          <Text style={[styles.pullBtnText, { color: colors.primaryForeground }]}>Pull</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─── Main screen ─────────────────────────────────────────────────────────────

export default function DockerScreen() {
  const colors = useColors();
  const { activeServer } = useServer();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<Tab>('containers');
  const [logContainer, setLogContainer] = useState<string | null>(null);
  const [showPull, setShowPull] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<{ kind: 'container' | 'image' | 'volume' | 'network'; id: string; name: string } | null>(null);

  const serverId = activeServer?.id ?? 0;

  const containersQ = useQuery({
    queryKey: ['docker-containers', serverId],
    queryFn: () => api.docker.containers(serverId),
    enabled: !!serverId && activeTab === 'containers',
    refetchInterval: 10_000,
    retry: false,
  });

  const imagesQ = useQuery({
    queryKey: ['docker-images', serverId],
    queryFn: () => api.docker.images(serverId),
    enabled: !!serverId && activeTab === 'images',
    retry: false,
  });

  const volumesQ = useQuery({
    queryKey: ['docker-volumes', serverId],
    queryFn: () => api.docker.volumes(serverId),
    enabled: !!serverId && activeTab === 'volumes',
    retry: false,
  });

  const networksQ = useQuery({
    queryKey: ['docker-networks', serverId],
    queryFn: () => api.docker.networks(serverId),
    enabled: !!serverId && activeTab === 'networks',
    retry: false,
  });

  const containerActionMut = useMutation({
    mutationFn: ({ name, action }: { name: string; action: 'start' | 'stop' | 'restart' | 'remove' }) =>
      api.docker.containerAction(serverId, name, action),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['docker-containers', serverId] }),
    onError: (err: any) => Alert.alert('Action failed', err?.message),
  });

  const removeImageMut = useMutation({
    mutationFn: (id: string) => api.docker.removeImage(serverId, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['docker-images', serverId] }),
    onError: (err: any) => Alert.alert('Remove failed', err?.message),
  });

  // Volume/network create & delete are not supported by the agent (read-only)

  const pullImageMut = useMutation({
    mutationFn: (image: string) => api.docker.pullImage(serverId, image),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['docker-images', serverId] }),
    onError: (err: any) => Alert.alert('Pull failed', err?.message),
  });

  const handleContainerAction = useCallback((name: string, action: 'start' | 'stop' | 'restart' | 'remove') => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (action === 'remove') {
      setConfirmRemove({ kind: 'container', id: name, name: name.replace(/^\//, '') });
      return;
    }
    containerActionMut.mutate({ name, action });
  }, [containerActionMut]);

  const activeQ = activeTab === 'containers' ? containersQ
    : activeTab === 'images' ? imagesQ
    : activeTab === 'volumes' ? volumesQ
    : networksQ;

  const isLoading = activeQ.isLoading;
  const error = activeQ.error as any;

  const renderContent = () => {
    if (isLoading) {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>Loading…</Text>
        </View>
      );
    }

    if (error) {
      const msg = error?.message ?? 'Cannot reach server agent';
      const isOffline = msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('reach');
      return (
        <EmptyState
          icon={isOffline ? 'wifi-off' : 'alert-triangle'}
          title={isOffline ? 'Agent offline' : 'Error'}
          description={isOffline
            ? 'The server agent is not reachable. Ensure the agent is running.'
            : msg}
        />
      );
    }

    if (activeTab === 'containers') {
      const data = containersQ.data ?? [];
      if (!data.length) return <EmptyState icon="box" title="No containers" description="No Docker containers found on this server." />;
      return (
        <FlatList
          data={data}
          keyExtractor={(c) => c.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <ContainerCard
              container={item}
              onAction={handleContainerAction}
              onLogs={(name) => setLogContainer(name)}
            />
          )}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => containersQ.refetch()} tintColor={colors.primary} />}
        />
      );
    }

    if (activeTab === 'images') {
      const data = imagesQ.data ?? [];
      if (!data.length) return <EmptyState icon="layers" title="No images" description="No Docker images found. Pull an image to get started." actionLabel="Pull Image" onAction={() => setShowPull(true)} />;
      return (
        <FlatList
          data={data}
          keyExtractor={(i) => i.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <ImageCard
              image={item}
              onRemove={(id) => setConfirmRemove({ kind: 'image', id, name: item.tags?.[0] ?? id.slice(7, 15) })}
            />
          )}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => imagesQ.refetch()} tintColor={colors.primary} />}
        />
      );
    }

    if (activeTab === 'volumes') {
      const data = volumesQ.data ?? [];
      if (!data.length) return <EmptyState icon="hard-drive" title="No volumes" description="No Docker volumes found on this server." />;
      return (
        <FlatList
          data={data}
          keyExtractor={(v) => v.name}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <VolumeCard
              volume={item}
            />
          )}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => volumesQ.refetch()} tintColor={colors.primary} />}
        />
      );
    }

    if (activeTab === 'networks') {
      const data = networksQ.data ?? [];
      if (!data.length) return <EmptyState icon="git-branch" title="No networks" description="No Docker networks found on this server." />;
      return (
        <FlatList
          data={data}
          keyExtractor={(n) => n.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <NetworkCard
              network={item}
            />
          )}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => networksQ.refetch()} tintColor={colors.primary} />}
        />
      );
    }

    return null;
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['bottom']}>
      {/* Tab bar */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabBar}
        style={[styles.tabBarWrap, { borderBottomColor: colors.border }]}
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              style={[
                styles.tab,
                active && [styles.tabActive, { borderBottomColor: colors.primary }],
              ]}
              onPress={() => setActiveTab(tab.id)}
              activeOpacity={0.7}
            >
              <Feather name={tab.icon as any} size={14} color={active ? colors.primary : colors.mutedForeground} />
              <Text style={[styles.tabText, { color: active ? colors.primary : colors.mutedForeground }]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Main content */}
      <View style={{ flex: 1 }}>{renderContent()}</View>

      {/* FAB */}
      {activeTab === 'images' && (
        <TouchableOpacity
          style={[styles.fab, { backgroundColor: colors.primary }]}
          onPress={() => setShowPull(true)}
          activeOpacity={0.8}
        >
          <Feather name="download" size={22} color={colors.primaryForeground} />
        </TouchableOpacity>
      )}

      {/* Log sheet */}
      {logContainer && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <View style={styles.logOverlay} />
          <LogSheet
            serverId={serverId}
            containerName={logContainer}
            onClose={() => setLogContainer(null)}
            colors={colors}
          />
        </View>
      )}

      {/* Pull image sheet */}
      {showPull && (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
          <View style={styles.logOverlay} />
          <PullSheet
            onPull={(img) => pullImageMut.mutate(img)}
            onClose={() => setShowPull(false)}
            colors={colors}
          />
        </View>
      )}

      {/* Confirm remove */}
      <ConfirmModal
        visible={!!confirmRemove}
        title={`Remove ${confirmRemove?.kind}`}
        message={`Are you sure you want to remove "${confirmRemove?.name}"?`}
        confirmLabel="Remove"
        onConfirm={() => {
          if (!confirmRemove) return;
          const { kind, id } = confirmRemove;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
          if (kind === 'container') containerActionMut.mutate({ name: id, action: 'remove' });
          else if (kind === 'image') removeImageMut.mutate(id);
          // Volumes and networks are read-only via the agent (no remove API)
          setConfirmRemove(null);
        }}
        onCancel={() => setConfirmRemove(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabBarWrap: { flexGrow: 0, borderBottomWidth: 1 },
  tabBar: { paddingHorizontal: 12, gap: 4 },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: {},
  tabText: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  listContent: { padding: 14, gap: 10, paddingBottom: 100 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  strip: { width: 3 },
  cardBody: { flex: 1, padding: 13, gap: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  cardLeft: { flex: 1 },
  containerName: { fontFamily: 'Inter_700Bold', fontSize: 14, letterSpacing: -0.2 },
  imageName: { fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 2 },
  statePill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  stateText: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  statsRow: { flexDirection: 'row', gap: 6 },
  stat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  statLabel: { fontFamily: 'Inter_400Regular', fontSize: 10 },
  statValue: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  actionChipText: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  fab: {
    position: 'absolute',
    bottom: 28,
    right: 20,
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#22C55E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  logOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  logSheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    maxHeight: '70%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  logTitle: { fontFamily: 'Inter_700Bold', fontSize: 15 },
  logScroll: { flex: 1 },
  logContent: { padding: 14, gap: 2 },
  logEmpty: { fontFamily: 'Inter_400Regular', fontSize: 13, textAlign: 'center', marginTop: 20 },
  logLine: { fontFamily: 'SpaceMono', fontSize: 11, lineHeight: 18 },
  pullInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 46,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    marginBottom: 12,
  },
  pullBtn: {
    height: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pullBtnText: { fontFamily: 'Inter_700Bold', fontSize: 15 },
});
