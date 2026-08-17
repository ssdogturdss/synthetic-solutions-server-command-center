/**
 * Application detail screen — status, deployment history, webhook auto-deploy.
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet,
  ActivityIndicator, Alert, RefreshControl, Switch, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError, type Deployment, type WebhookInfo } from '@/lib/api';

const STATUS_COLORS: Record<string, string> = {
  RUNNING: '#22C55E', STOPPED: '#6B7280', DEPLOYING: '#F59E0B',
  BUILDING: '#60A5FA', FAILED: '#EF4444', SUCCESS: '#22C55E',
  QUEUED: '#9CA3AF', CLONING: '#60A5FA', STARTING: '#A78BFA',
  CONFIGURING: '#F59E0B', HEALTH_CHECK: '#34D399', ROLLED_BACK: '#6B7280',
};

function formatDate(s: string | null | undefined): string {
  if (!s) return '—';
  return new Date(s).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function AppDetailScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const { id } = useLocalSearchParams<{ id: string }>();
  const appId = parseInt(id ?? '0', 10);
  const sid = activeServer?.id ?? 0;
  const qc = useQueryClient();

  const [webhookExpanded, setWebhookExpanded] = useState(false);
  const [secretRevealed, setSecretRevealed] = useState(false);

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

  const { data: webhookInfo, isLoading: webhookLoading } = useQuery({
    queryKey: ['app-webhook', sid, appId],
    queryFn: () => api.applications.getWebhook(sid, appId),
    enabled: !!appId && webhookExpanded,
  });

  const actionMut = useMutation({
    mutationFn: (action: 'start' | 'stop' | 'restart' | 'redeploy') =>
      api.applications.action(sid, appId, action),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['app', sid, appId] });
      void qc.invalidateQueries({ queryKey: ['apps', sid] });
      void qc.invalidateQueries({ queryKey: ['app-deployments', appId] });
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

  const webhookToggleMut = useMutation({
    mutationFn: (autoDeploy: boolean) =>
      api.applications.updateWebhook(sid, appId, { autoDeploy }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['app-webhook', sid, appId] }),
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed to toggle'),
  });

  const regenerateMut = useMutation({
    mutationFn: () => api.applications.regenerateWebhookSecret(sid, appId),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['app-webhook', sid, appId] });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('Secret regenerated', 'Copy the new secret from the webhook panel and update it in GitHub.');
    },
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed to regenerate'),
  });

  const copyToClipboard = async (text: string, label: string) => {
    await Clipboard.setStringAsync(text);
    await Haptics.selectionAsync();
    Alert.alert(`${label} copied`, undefined, [{ text: 'OK' }]);
  };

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
            {(app.source as { templateName?: string } | null)?.templateName && (
              <View style={[styles.templateBadge, { backgroundColor: `${colors.purple}15`, borderColor: `${colors.purple}30` }]}>
                <Text style={{ fontSize: 10 }}>
                  {(app.source as { templateId?: string } | null)?.templateId === 'wordpress' ? '📝' :
                   (app.source as { templateId?: string } | null)?.templateId === 'ghost' ? '👻' :
                   (app.source as { templateId?: string } | null)?.templateId === 'n8n' ? '⚡' :
                   (app.source as { templateId?: string } | null)?.templateId === 'nextcloud' ? '☁️' :
                   (app.source as { templateId?: string } | null)?.templateId === 'grafana' ? '📊' :
                   (app.source as { templateId?: string } | null)?.templateId === 'uptime-kuma' ? '🟢' :
                   (app.source as { templateId?: string } | null)?.templateId === 'vaultwarden' ? '🔐' :
                   (app.source as { templateId?: string } | null)?.templateId === 'gitea' ? '🐙' : '📦'}
                </Text>
                <Text style={[styles.templateBadgeText, { color: colors.purple }]}>
                  {(app.source as { templateName?: string } | null)?.templateName}
                </Text>
              </View>
            )}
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

        {/* ── Auto-deploy (GitHub webhook) ── */}
        <TouchableOpacity
          style={[styles.sectionHeader, { borderColor: colors.border }]}
          onPress={() => { setWebhookExpanded(v => !v); setSecretRevealed(false); }}
          activeOpacity={0.7}
        >
          <View style={styles.sectionHeaderLeft}>
            <View style={[styles.sectionIcon, { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` }]}>
              <Feather name="git-branch" size={14} color={colors.primary} />
            </View>
            <View>
              <Text style={[styles.sectionHeaderTitle, { color: colors.foreground }]}>Auto-deploy</Text>
              <Text style={[styles.sectionHeaderSub, { color: colors.mutedForeground }]}>
                {app.autoDeploy ? `Watching ${app.deployBranch ?? 'main'}` : 'Disabled — push to redeploy automatically'}
              </Text>
            </View>
          </View>
          <Feather name={webhookExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>

        {webhookExpanded && (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 14 }]}>
            {webhookLoading ? (
              <ActivityIndicator color={colors.primary} />
            ) : webhookInfo ? (
              <WebhookPanel
                info={webhookInfo}
                secretRevealed={secretRevealed}
                onRevealSecret={() => setSecretRevealed(v => !v)}
                onCopyUrl={() => copyToClipboard(webhookInfo.webhookUrl, 'Webhook URL')}
                onCopySecret={() => copyToClipboard(webhookInfo.secret, 'Secret')}
                onToggle={(v) => { void Haptics.selectionAsync(); webhookToggleMut.mutate(v); }}
                onRegenerate={() =>
                  Alert.alert(
                    'Regenerate secret?',
                    'The old secret will stop working immediately. Update GitHub before regenerating.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Regenerate', style: 'destructive', onPress: () => regenerateMut.mutate() },
                    ],
                  )
                }
                toggling={webhookToggleMut.isPending}
                regenerating={regenerateMut.isPending}
                colors={colors}
              />
            ) : null}
          </View>
        )}

        {/* Deployment history */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>DEPLOYMENT HISTORY</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {depLoading ? (
            <ActivityIndicator color={colors.primary} style={{ margin: 16 }} />
          ) : !deployments?.length ? (
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No deployments yet</Text>
          ) : (
            deployments.map((dep) => <DeploymentRow key={dep.id} dep={dep} colors={colors} />)
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// ── WebhookPanel ───────────────────────────────────────────────────────────────

function WebhookPanel({
  info, secretRevealed, onRevealSecret, onCopyUrl, onCopySecret,
  onToggle, onRegenerate, toggling, regenerating, colors,
}: {
  info: WebhookInfo;
  secretRevealed: boolean;
  onRevealSecret: () => void;
  onCopyUrl: () => void;
  onCopySecret: () => void;
  onToggle: (v: boolean) => void;
  onRegenerate: () => void;
  toggling: boolean;
  regenerating: boolean;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  return (
    <>
      {/* Toggle */}
      <View style={styles.toggleRow}>
        <View>
          <Text style={[styles.fieldLabel, { color: colors.foreground }]}>Enable auto-deploy</Text>
          <Text style={[styles.fieldSub, { color: colors.mutedForeground }]}>
            Redeploy automatically on every push to <Text style={{ fontFamily: 'Inter_600SemiBold' }}>{info.deployBranch}</Text>
          </Text>
        </View>
        <Switch
          value={info.autoDeploy}
          onValueChange={onToggle}
          disabled={toggling}
          trackColor={{ false: colors.border, true: `${colors.primary}60` }}
          thumbColor={info.autoDeploy ? colors.primary : colors.mutedForeground}
          ios_backgroundColor={colors.border}
        />
      </View>

      {/* Webhook URL */}
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Payload URL</Text>
        <TouchableOpacity
          style={[styles.copyRow, { backgroundColor: colors.background, borderColor: colors.border }]}
          onPress={onCopyUrl}
          activeOpacity={0.7}
        >
          <Text style={[styles.monoText, { color: colors.foreground, flex: 1 }]} numberOfLines={1}>
            {info.webhookUrl}
          </Text>
          <Feather name="copy" size={14} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {/* Secret */}
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Secret</Text>
        <View style={styles.secretRow}>
          <TouchableOpacity
            style={[styles.copyRow, { backgroundColor: colors.background, borderColor: colors.border, flex: 1 }]}
            onPress={onCopySecret}
            activeOpacity={0.7}
          >
            <Text style={[styles.monoText, { color: colors.foreground, flex: 1 }]} numberOfLines={1}>
              {secretRevealed ? info.secret : '••••••••••••••••••••••••••••••••'}
            </Text>
            <Feather name="copy" size={14} color={colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.iconBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
            onPress={onRevealSecret}
          >
            <Feather name={secretRevealed ? 'eye-off' : 'eye'} size={15} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Instructions */}
      <View style={[styles.hintBox, { backgroundColor: `${colors.primary}08`, borderColor: `${colors.primary}20` }]}>
        <Feather name="info" size={13} color={colors.primary} />
        <Text style={[styles.hintText, { color: colors.mutedForeground }]}>
          In your GitHub repo → Settings → Webhooks → Add webhook. Set Content type to{' '}
          <Text style={{ fontFamily: 'Inter_600SemiBold', color: colors.foreground }}>application/json</Text>
          {', '}send only{' '}
          <Text style={{ fontFamily: 'Inter_600SemiBold', color: colors.foreground }}>Push events</Text>.
        </Text>
      </View>

      {/* Last triggered */}
      {info.lastWebhookAt && (
        <Text style={[styles.fieldSub, { color: colors.mutedForeground }]}>
          Last triggered: {new Date(info.lastWebhookAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </Text>
      )}

      {/* Regenerate */}
      <TouchableOpacity
        style={[styles.dangerBtn, { borderColor: `${colors.red}40` }]}
        onPress={onRegenerate}
        disabled={regenerating}
      >
        {regenerating ? (
          <ActivityIndicator size="small" color={colors.red} />
        ) : (
          <>
            <Feather name="refresh-cw" size={13} color={colors.red} />
            <Text style={[styles.dangerBtnText, { color: colors.red }]}>Regenerate secret</Text>
          </>
        )}
      </TouchableOpacity>
    </>
  );
}

// ── DeploymentRow ──────────────────────────────────────────────────────────────

function DeploymentRow({ dep, colors }: { dep: Deployment; colors: ReturnType<typeof import('@/hooks/useColors').useColors> }) {
  const depColor = STATUS_COLORS[dep.status] ?? colors.mutedForeground;
  const isGitHub = dep.triggerSource === 'github-push';
  return (
    <View style={[styles.depRow, { borderBottomColor: colors.border }]}>
      <View style={[styles.depDot, { backgroundColor: depColor }]} />
      <View style={styles.depBody}>
        <View style={styles.depTopRow}>
          <Text style={[styles.depStatus, { color: depColor }]}>{dep.status}</Text>
          {isGitHub && (
            <View style={[styles.triggerBadge, { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` }]}>
              <Feather name="git-branch" size={10} color={colors.primary} />
              <Text style={[styles.triggerBadgeText, { color: colors.primary }]}>GitHub push</Text>
            </View>
          )}
        </View>
        <Text style={[styles.depDate, { color: colors.mutedForeground }]}>
          {new Date(dep.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          {dep.completedAt ? ` · ${new Date(dep.completedAt).toLocaleString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
        </Text>
        {dep.commitSha && (
          <Text style={[styles.depSha, { color: colors.mutedForeground }]}>
            {dep.commitSha.slice(0, 7)}
            {dep.commitMessage ? ` — ${dep.commitMessage.split('\n')[0]}` : ''}
          </Text>
        )}
      </View>
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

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
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  templateBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1,
  },
  templateBadgeText: { fontFamily: 'Inter_500Medium', fontSize: 11 },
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

  // Section header (collapsible)
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 12, paddingHorizontal: 4,
    borderRadius: 12, borderWidth: 1,
    paddingLeft: 12,
    backgroundColor: 'transparent',
  },
  sectionHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  sectionIcon: { width: 30, height: 30, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  sectionHeaderTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  sectionHeaderSub: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },

  // Webhook panel
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fieldBlock: { gap: 6 },
  fieldLabel: { fontFamily: 'Inter_500Medium', fontSize: 12 },
  fieldSub: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  copyRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10,
  },
  secretRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  iconBtn: { width: 38, height: 38, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  monoText: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12 },
  hintBox: { flexDirection: 'row', gap: 8, borderRadius: 8, borderWidth: 1, padding: 10, alignItems: 'flex-start' },
  hintText: { fontFamily: 'Inter_400Regular', fontSize: 12, flex: 1, lineHeight: 18 },
  dangerBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 9, borderRadius: 8, borderWidth: 1,
  },
  dangerBtnText: { fontFamily: 'Inter_500Medium', fontSize: 13 },

  sectionTitle: {
    fontFamily: 'Inter_600SemiBold', fontSize: 11,
    letterSpacing: 1.2, paddingHorizontal: 4,
  },
  depRow: {
    flexDirection: 'row', alignItems: 'flex-start',
    paddingVertical: 10, gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  depDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  depBody: { flex: 1, gap: 3 },
  depTopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  depStatus: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  depDate: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  depSha: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 11 },
  triggerBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderRadius: 4, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 2,
  },
  triggerBadgeText: { fontFamily: 'Inter_500Medium', fontSize: 10 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center', paddingVertical: 8 },
});
