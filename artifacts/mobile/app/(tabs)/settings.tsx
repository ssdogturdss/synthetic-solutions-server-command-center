import React, { useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { useServer } from '@/context/ServerContext';
import { StatusBadge } from '@/components/StatusBadge';
import { api, Backup, Credential } from '@/lib/api';

export default function SettingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();
  const { activeServer } = useServer();
  const queryClient = useQueryClient();
  const [loggingOut, setLoggingOut] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const backupsQuery = useQuery({
    queryKey: ['backups', activeServer?.id],
    queryFn: () => api.backups.list(activeServer!.id),
    enabled: !!activeServer,
    refetchInterval: 60_000,
  });

  const credsQuery = useQuery({
    queryKey: ['credentials'],
    queryFn: () => api.credentials.list(),
  });

  const handleLogout = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setLoggingOut(true);
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          try {
            await logout();
            queryClient.clear();
          } finally {
            setLoggingOut(false);
          }
        },
      },
    ]);
  };

  const handleDeleteCredential = (id: number, name: string) => {
    Alert.alert('Delete Credential', `Delete "${name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.credentials.delete(id);
            queryClient.invalidateQueries({ queryKey: ['credentials'] });
          } catch {}
        },
      },
    ]);
  };

  const roleColor = (role: string) => {
    if (role === 'OWNER') return colors.amber;
    if (role === 'ADMIN') return colors.blue;
    if (role === 'OPERATOR') return colors.primary;
    return colors.mutedForeground;
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}
      >
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Settings</Text>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Account */}
        <SectionLabel label="Account" colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.accountRow}>
            <View
              style={[styles.avatar, { backgroundColor: `${colors.primary}20`, borderColor: `${colors.primary}40` }]}
            >
              <Text style={[styles.avatarText, { color: colors.primary }]}>
                {user?.displayName?.[0] ?? user?.username?.[0]?.toUpperCase() ?? '?'}
              </Text>
            </View>
            <View style={styles.accountInfo}>
              <Text style={[styles.accountName, { color: colors.foreground }]}>
                {user?.displayName ?? user?.username}
              </Text>
              <Text style={[styles.accountEmail, { color: colors.mutedForeground }]}>
                {user?.email}
              </Text>
            </View>
            <View style={[styles.roleBadge, { backgroundColor: `${roleColor(user?.role ?? '')}18`, borderColor: `${roleColor(user?.role ?? '')}40` }]}>
              <Text style={[styles.roleText, { color: roleColor(user?.role ?? '') }]}>
                {user?.role}
              </Text>
            </View>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <TouchableOpacity
            style={[styles.logoutBtn, { opacity: loggingOut ? 0.6 : 1 }]}
            onPress={handleLogout}
            disabled={loggingOut}
            activeOpacity={0.7}
          >
            {loggingOut ? (
              <ActivityIndicator size="small" color={colors.red} />
            ) : (
              <Feather name="log-out" size={16} color={colors.red} />
            )}
            <Text style={[styles.logoutText, { color: colors.red }]}>Sign out</Text>
          </TouchableOpacity>
        </View>

        {/* Backups */}
        {activeServer ? (
          <>
            <SectionLabel label={`Backups · ${activeServer.name}`} colors={colors} />
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {backupsQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} />
              ) : backupsQuery.data?.length === 0 ? (
                <View style={styles.emptyRow}>
                  <Feather name="archive" size={18} color={colors.mutedForeground} />
                  <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No backups yet</Text>
                </View>
              ) : (
                backupsQuery.data?.map((b, i) => (
                  <BackupItem
                    key={b.id}
                    backup={b}
                    colors={colors}
                    last={i === (backupsQuery.data?.length ?? 0) - 1}
                  />
                ))
              )}
            </View>
          </>
        ) : null}

        {/* Credentials */}
        <SectionLabel label="Stored Credentials" colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {credsQuery.isLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : credsQuery.data?.length === 0 ? (
            <View style={styles.emptyRow}>
              <Feather name="key" size={18} color={colors.mutedForeground} />
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No credentials stored</Text>
            </View>
          ) : (
            credsQuery.data?.map((c, i) => (
              <CredentialItem
                key={c.id}
                credential={c}
                colors={colors}
                last={i === (credsQuery.data?.length ?? 0) - 1}
                onDelete={() => handleDeleteCredential(c.id, c.name)}
              />
            ))
          )}
        </View>

        {/* App info */}
        <SectionLabel label="About" colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <InfoRow label="App" value="Synthetic Solutions Command Center" colors={colors} />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <InfoRow label="Version" value="1.0.0" colors={colors} last />
        </View>
      </ScrollView>
    </View>
  );
}

function SectionLabel({ label, colors }: { label: string; colors: ReturnType<typeof useColors> }) {
  return (
    <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>{label}</Text>
  );
}

function InfoRow({ label, value, colors, last }: { label: string; value: string; colors: ReturnType<typeof useColors>; last?: boolean }) {
  return (
    <View style={[styles.infoRow, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
      <Text style={[styles.infoLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.infoValue, { color: colors.foreground }]}>{value}</Text>
    </View>
  );
}

function BackupItem({ backup, colors, last }: { backup: Backup; colors: ReturnType<typeof useColors>; last?: boolean }) {
  const sizeStr = backup.sizeBytes
    ? backup.sizeBytes > 1_000_000_000
      ? `${(backup.sizeBytes / 1e9).toFixed(1)} GB`
      : `${(backup.sizeBytes / 1e6).toFixed(1)} MB`
    : null;

  return (
    <View style={[styles.listRow, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: `${colors.amber}15`, borderColor: `${colors.amber}30` }]}>
        <Feather name="archive" size={14} color={colors.amber} />
      </View>
      <View style={styles.listRowBody}>
        <Text style={[styles.listRowTitle, { color: colors.foreground }]} numberOfLines={1}>{backup.name}</Text>
        <Text style={[styles.listRowSub, { color: colors.mutedForeground }]}>{backup.type}{sizeStr ? ` · ${sizeStr}` : ''}</Text>
      </View>
      <StatusBadge status={backup.status} size="sm" />
    </View>
  );
}

function CredentialItem({ credential, colors, last, onDelete }: { credential: Credential; colors: ReturnType<typeof useColors>; last?: boolean; onDelete: () => void }) {
  return (
    <View style={[styles.listRow, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: `${colors.purple}15`, borderColor: `${colors.purple}30` }]}>
        <Feather name="key" size={14} color={colors.purple} />
      </View>
      <View style={styles.listRowBody}>
        <Text style={[styles.listRowTitle, { color: colors.foreground }]} numberOfLines={1}>{credential.name}</Text>
        <Text style={[styles.listRowSub, { color: colors.mutedForeground }]}>{credential.service}</Text>
      </View>
      <TouchableOpacity onPress={onDelete} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <Feather name="trash-2" size={15} color={colors.mutedForeground} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  scroll: { padding: 16, gap: 8 },
  sectionLabel: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, marginTop: 12, marginBottom: 4, paddingHorizontal: 4 },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 12 },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 46, height: 46, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: 'Inter_700Bold', fontSize: 18 },
  accountInfo: { flex: 1 },
  accountName: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  accountEmail: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  roleBadge: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  roleText: { fontFamily: 'Inter_600SemiBold', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },
  divider: { height: 1, marginHorizontal: -16 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoutText: { fontFamily: 'Inter_500Medium', fontSize: 14 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 13 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  rowIcon: { width: 32, height: 32, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  listRowBody: { flex: 1 },
  listRowTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  listRowSub: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  infoLabel: { fontFamily: 'Inter_400Regular', fontSize: 13 },
  infoValue: { fontFamily: 'Inter_500Medium', fontSize: 13 },
});
