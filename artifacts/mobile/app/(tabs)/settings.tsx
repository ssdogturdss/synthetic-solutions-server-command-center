import React, { useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { useServer } from '@/context/ServerContext';
import { StatusBadge } from '@/components/StatusBadge';
import { api, Backup, Credential } from '@/lib/api';

export default function SettingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, isAuthenticated, savedEmail, setupCredentials, clearCredentials } = useAuth();
  const { activeServer } = useServer();
  const queryClient = useQueryClient();
  const { sessionExpired } = useLocalSearchParams<{ sessionExpired?: string }>();
  const showSessionExpiredBanner = sessionExpired === '1';

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  // Credential setup form state
  const [editingCreds, setEditingCreds] = useState(!isAuthenticated);
  const [credsEmail, setCredsEmail] = useState(savedEmail ?? '');
  const [credsPassword, setCredsPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);
  const [credsError, setCredsError] = useState<string | null>(null);

  const backupsQuery = useQuery({
    queryKey: ['backups', activeServer?.id],
    queryFn: () => api.backups.list(activeServer!.id),
    enabled: !!activeServer,
    refetchInterval: 60_000,
  });

  const credsQuery = useQuery({
    queryKey: ['credentials'],
    queryFn: () => api.credentials.list(),
    enabled: isAuthenticated,
  });

  const notifPrefsQuery = useQuery({
    queryKey: ['notif-prefs'],
    queryFn: () => api.pushTokens.getPrefs(),
    enabled: isAuthenticated,
  });

  const notifPrefsMutation = useMutation({
    mutationFn: api.pushTokens.updatePrefs,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notif-prefs'] }),
  });

  const togglePref = async (key: string, value: boolean) => {
    await Haptics.selectionAsync();
    notifPrefsMutation.mutate({ [key]: value });
  };

  const handleSaveCredentials = async () => {
    if (!credsEmail.trim() || !credsPassword.trim()) {
      setCredsError('Email and password are required.');
      return;
    }
    setCredsError(null);
    setSavingCreds(true);
    try {
      await setupCredentials(credsEmail.trim(), credsPassword);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setCredsPassword('');
      setEditingCreds(false);
      queryClient.invalidateQueries();
    } catch (err: unknown) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setCredsError(err instanceof Error ? err.message : 'Login failed — check your credentials.');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleResetCredentials = () => {
    Alert.alert(
      'Reset credentials',
      'This will clear your saved login and you will need to re-enter them.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: async () => {
            await clearCredentials();
            setCredsEmail('');
            setCredsPassword('');
            setEditingCreds(true);
            queryClient.clear();
          },
        },
      ],
    );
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
      <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Settings</Text>
      </View>

      {showSessionExpiredBanner && (
        <View style={[styles.sessionExpiredBanner, { backgroundColor: colors.amber + '22', borderColor: colors.amber }]}>
          <Feather name="alert-triangle" size={16} color={colors.amber} />
          <Text style={[styles.sessionExpiredText, { color: colors.amber }]}>
            Session expired — please re-enter your credentials to stay logged in.
          </Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* ── API Credentials ── */}
        <SectionLabel label="API Credentials" colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {!isAuthenticated || editingCreds ? (
            /* Setup / edit form */
            <View style={styles.credsForm}>
              <Text style={[styles.credsHint, { color: colors.mutedForeground }]}>
                {isAuthenticated
                  ? 'Update your login credentials. These are saved securely and used to auto-sign in.'
                  : 'Enter your API server credentials. The app will sign in automatically from now on.'}
              </Text>

              {credsError ? (
                <View style={[styles.errorBox, { backgroundColor: `${colors.red}15`, borderColor: `${colors.red}35` }]}>
                  <Feather name="alert-circle" size={13} color={colors.red} />
                  <Text style={[styles.errorText, { color: colors.red }]}>{credsError}</Text>
                </View>
              ) : null}

              {/* Email */}
              <View style={styles.field}>
                <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Email</Text>
                <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Feather name="mail" size={15} color={colors.mutedForeground} />
                  <TextInput
                    style={[styles.input, { color: colors.foreground }]}
                    placeholder="you@example.com"
                    placeholderTextColor={colors.mutedForeground}
                    value={credsEmail}
                    onChangeText={setCredsEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    autoComplete="email"
                  />
                </View>
              </View>

              {/* Password */}
              <View style={styles.field}>
                <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Password</Text>
                <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Feather name="lock" size={15} color={colors.mutedForeground} />
                  <TextInput
                    style={[styles.input, { color: colors.foreground }]}
                    placeholder="Password"
                    placeholderTextColor={colors.mutedForeground}
                    value={credsPassword}
                    onChangeText={setCredsPassword}
                    secureTextEntry={!showPassword}
                    autoComplete="password"
                    onSubmitEditing={handleSaveCredentials}
                  />
                  <TouchableOpacity onPress={() => setShowPassword(v => !v)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                    <Feather name={showPassword ? 'eye-off' : 'eye'} size={15} color={colors.mutedForeground} />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.credsActions}>
                {isAuthenticated && (
                  <TouchableOpacity
                    style={[styles.cancelBtn, { borderColor: colors.border }]}
                    onPress={() => { setEditingCreds(false); setCredsError(null); }}
                  >
                    <Text style={[styles.cancelBtnText, { color: colors.mutedForeground }]}>Cancel</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: savingCreds ? 0.7 : 1, flex: 1 }]}
                  onPress={handleSaveCredentials}
                  disabled={savingCreds}
                >
                  {savingCreds
                    ? <ActivityIndicator size="small" color={colors.primaryForeground} />
                    : <Text style={[styles.saveBtnText, { color: colors.primaryForeground }]}>
                        {isAuthenticated ? 'Update & save' : 'Save & sign in'}
                      </Text>
                  }
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            /* Connected state */
            <View style={styles.connectedBlock}>
              <View style={[styles.connectedIcon, { backgroundColor: `${colors.primary}18`, borderColor: `${colors.primary}35` }]}>
                <Feather name="check-circle" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.connectedTitle, { color: colors.foreground }]}>
                  Signed in automatically
                </Text>
                <Text style={[styles.connectedSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                  {user?.email ?? savedEmail}
                  {user?.role ? `  ·  ${user.role}` : ''}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.editBtn, { borderColor: colors.border }]}
                onPress={() => { setCredsEmail(savedEmail ?? ''); setCredsPassword(''); setEditingCreds(true); }}
              >
                <Feather name="edit-2" size={14} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
          )}

          {/* Reset link — always visible when connected */}
          {isAuthenticated && !editingCreds && (
            <>
              <View style={[styles.divider, { backgroundColor: colors.border }]} />
              <TouchableOpacity style={styles.resetRow} onPress={handleResetCredentials}>
                <Feather name="trash-2" size={14} color={colors.red} />
                <Text style={[styles.resetText, { color: colors.red }]}>Clear saved credentials</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* ── Notifications ── */}
        {isAuthenticated && (
          <>
            <SectionLabel label="Notifications" colors={colors} />
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {notifPrefsQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} />
              ) : !notifPrefsQuery.data?.registered ? (
                <View style={styles.emptyRow}>
                  <Feather name="bell-off" size={18} color={colors.mutedForeground} />
                  <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                    Open the app on your phone to enable push alerts
                  </Text>
                </View>
              ) : (
                <>
                  <NotifToggle
                    label="Server offline" icon="wifi-off" iconColor={colors.red}
                    value={notifPrefsQuery.data.alertServerDown}
                    onToggle={v => togglePref('alertServerDown', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="High CPU (> 85%)" icon="cpu" iconColor={colors.amber}
                    value={notifPrefsQuery.data.alertHighCpu}
                    onToggle={v => togglePref('alertHighCpu', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="Disk almost full (> 85%)" icon="hard-drive" iconColor={colors.amber}
                    value={notifPrefsQuery.data.alertHighDisk}
                    onToggle={v => togglePref('alertHighDisk', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="Low memory (> 90%)" icon="zap" iconColor={colors.amber}
                    value={notifPrefsQuery.data.alertHighMemory}
                    onToggle={v => togglePref('alertHighMemory', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="Deploy success" icon="check-circle" iconColor={colors.primary}
                    value={notifPrefsQuery.data.alertDeploySuccess}
                    onToggle={v => togglePref('alertDeploySuccess', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="Deploy failure" icon="x-circle" iconColor={colors.red}
                    value={notifPrefsQuery.data.alertDeployFail}
                    onToggle={v => togglePref('alertDeployFail', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="Backup success" icon="archive" iconColor={colors.blue}
                    value={notifPrefsQuery.data.alertBackupSuccess}
                    onToggle={v => togglePref('alertBackupSuccess', v)} colors={colors} />
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <NotifToggle
                    label="Backup failure" icon="alert-triangle" iconColor={colors.red}
                    value={notifPrefsQuery.data.alertBackupFail}
                    onToggle={v => togglePref('alertBackupFail', v)} colors={colors} last />
                </>
              )}
            </View>
          </>
        )}

        {/* ── Backups ── */}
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

        {/* ── Stored Credentials ── */}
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

        {/* ── About ── */}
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

// ── Sub-components ─────────────────────────────────────────────────────────────

function SectionLabel({ label, colors }: { label: string; colors: ReturnType<typeof useColors> }) {
  return <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>{label}</Text>;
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

function NotifToggle({
  label, icon, iconColor, value, onToggle, colors, last,
}: {
  label: string;
  icon: string;
  iconColor: string;
  value: boolean;
  onToggle: (v: boolean) => void;
  colors: ReturnType<typeof useColors>;
  last?: boolean;
}) {
  return (
    <View style={[styles.notifRow, last && { paddingBottom: 0 }]}>
      <View style={[styles.rowIcon, { backgroundColor: `${iconColor}15`, borderColor: `${iconColor}30` }]}>
        <Feather name={icon as never} size={14} color={iconColor} />
      </View>
      <Text style={[styles.notifLabel, { color: colors.foreground }]}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onToggle}
        trackColor={{ false: colors.border, true: `${colors.primary}60` }}
        thumbColor={value ? colors.primary : colors.mutedForeground}
        ios_backgroundColor={colors.border}
      />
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

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  scroll: { padding: 16, gap: 8 },
  sectionLabel: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, marginTop: 12, marginBottom: 4, paddingHorizontal: 4 },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 12 },

  // Credentials — connected state
  connectedBlock: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  connectedIcon: { width: 40, height: 40, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  connectedTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  connectedSub: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },
  editBtn: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },

  // Credentials — form
  credsForm: { gap: 12 },
  credsHint: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 18 },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 12, flex: 1 },
  field: { gap: 5 },
  fieldLabel: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.8 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 11 },
  input: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14, padding: 0 },
  credsActions: { flexDirection: 'row', gap: 8 },
  cancelBtn: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 16, height: 42, alignItems: 'center', justifyContent: 'center' },
  cancelBtnText: { fontFamily: 'Inter_500Medium', fontSize: 14 },
  saveBtn: { borderRadius: 10, height: 42, alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },

  // Reset
  resetRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  resetText: { fontFamily: 'Inter_400Regular', fontSize: 13 },

  divider: { height: 1, marginHorizontal: -16 },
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

  // Notifications
  notifRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  notifLabel: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14 },

  // Session expired banner
  sessionExpiredBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 8, marginBottom: 4, borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
  sessionExpiredText: { fontFamily: 'Inter_500Medium', fontSize: 13, flex: 1, lineHeight: 18 },
});
