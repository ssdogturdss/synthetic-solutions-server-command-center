/**
 * NGINX Proxy Manager screen.
 *
 * Shows live proxy rules from the agent's NGINX config.
 * Add rule form → config diff preview → apply with audit.
 * Reload, enable, disable, delete configs.
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, FlatList, StyleSheet,
  ActivityIndicator, Alert, RefreshControl, Modal, TextInput,
  ScrollView, Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { NginxConfig, NginxRule } from '@/lib/api';

export default function NginxScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const qc = useQueryClient();
  const sid = activeServer?.id ?? 0;

  // DB-backed nginx rules (for quick list)
  const { data: rules, isLoading: rulesLoading, refetch: refetchRules, isRefetching } = useQuery({
    queryKey: ['nginx-rules', sid],
    queryFn: () => api.nginx.list(sid),
    enabled: !!activeServer,
  });

  // Live configs from agent
  const { data: configs, refetch: refetchConfigs } = useQuery({
    queryKey: ['nginx-configs', sid],
    queryFn: () => api.nginx.configs(sid),
    enabled: !!activeServer,
  });

  const reloadMut = useMutation({
    mutationFn: () => api.nginx.reload(sid),
    onSuccess: () => { Alert.alert('NGINX', 'Reloaded successfully'); void refetchConfigs(); },
    onError: (err) => Alert.alert('Reload failed', err instanceof ApiError ? err.message : 'Error'),
  });

  const enableMut = useMutation({
    mutationFn: (name: string) => api.nginx.enable(sid, name),
    onSuccess: () => void refetchConfigs(),
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed'),
  });

  const disableMut = useMutation({
    mutationFn: (name: string) => api.nginx.disable(sid, name),
    onSuccess: () => void refetchConfigs(),
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed'),
  });

  const deleteMut = useMutation({
    mutationFn: (name: string) => api.nginx.deleteConfig(sid, name),
    onSuccess: () => { void refetchConfigs(); void refetchRules(); },
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed'),
  });

  // Add rule form state
  const [addVisible, setAddVisible] = useState(false);
  const [configName, setConfigName] = useState('');
  const [domain, setDomain] = useState('');
  const [target, setTarget] = useState('');
  const [sslEnabled, setSslEnabled] = useState(false);
  const [previewContent, setPreviewContent] = useState<string | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);

  const addMut = useMutation({
    mutationFn: () => api.nginx.writeConfig(sid, {
      name: configName.endsWith('.conf') ? configName : `${configName}.conf`,
      domain,
      target,
      sslEnabled,
    }),
    onSuccess: (data) => {
      setAddVisible(false);
      setConfigName(''); setDomain(''); setTarget(''); setSslEnabled(false);
      void refetchConfigs(); void refetchRules();
      void qc.invalidateQueries({ queryKey: ['nginx-rules', sid] });
      Alert.alert('Config applied', `Proxy rule for ${domain} → ${target} is live.`);
    },
    onError: (err) => Alert.alert('Failed', err instanceof ApiError ? err.message : 'Config write error'),
  });

  const deleteRuleMut = useMutation({
    mutationFn: (id: number) => api.nginx.deleteRule(sid, id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['nginx-rules', sid] }),
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Delete failed'),
  });

  const confirmDeleteRule = (rule: NginxRule) => {
    Alert.alert(`Delete rule for ${rule.domain}?`, 'This will remove the DB record but not the live NGINX config. Use "Delete Config" to remove from NGINX.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete Record', style: 'destructive', onPress: () => deleteRuleMut.mutate(rule.id) },
    ]);
  };

  const showConfigActions = (config: NginxConfig) => {
    Alert.alert(config.name, config.isEnabled ? 'Currently enabled' : 'Currently disabled', [
      {
        text: config.isEnabled ? 'Disable' : 'Enable',
        onPress: () => config.isEnabled ? disableMut.mutate(config.name) : enableMut.mutate(config.name),
      },
      {
        text: 'Delete Config',
        style: 'destructive',
        onPress: () => Alert.alert('Delete?', `Remove ${config.name} from NGINX?`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => deleteMut.mutate(config.name) },
        ]),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const renderRule = ({ item }: { item: NginxRule }) => (
    <TouchableOpacity
      style={[styles.ruleCard, { backgroundColor: colors.card, borderColor: colors.border }]}
      onLongPress={() => confirmDeleteRule(item)}
      activeOpacity={0.75}
    >
      <View style={[styles.ruleIcon, { backgroundColor: `${colors.green}18` }]}>
        <Feather name="arrow-right-circle" size={20} color={colors.green} />
      </View>
      <View style={styles.ruleBody}>
        <Text style={[styles.ruleDomain, { color: colors.foreground }]} numberOfLines={1}>
          {item.domain}
        </Text>
        <View style={styles.ruleTargetRow}>
          <Feather name="arrow-right" size={12} color={colors.mutedForeground} />
          <Text style={[styles.ruleTarget, { color: colors.mutedForeground }]} numberOfLines={1}>
            {item.target}
          </Text>
        </View>
      </View>
      <View style={styles.ruleBadges}>
        {item.sslEnabled === 1 && (
          <View style={[styles.badge, { backgroundColor: `${colors.green}18` }]}>
            <Feather name="lock" size={10} color={colors.green} />
            <Text style={[styles.badgeText, { color: colors.green }]}>SSL</Text>
          </View>
        )}
        <View style={[styles.badge, { backgroundColor: item.isActive === 1 ? `${colors.primary}18` : colors.border }]}>
          <Text style={[styles.badgeText, { color: item.isActive === 1 ? colors.primary : colors.mutedForeground }]}>
            {item.isActive === 1 ? 'Active' : 'Inactive'}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );

  const renderConfig = (config: NginxConfig, idx: number) => (
    <TouchableOpacity
      key={config.name}
      style={[styles.configRow, { borderBottomColor: colors.border }]}
      onPress={() => showConfigActions(config)}
    >
      <Feather name="file-text" size={16} color={config.isEnabled ? colors.green : colors.mutedForeground} />
      <Text style={[styles.configName, { color: colors.foreground }]} numberOfLines={1}>
        {config.name}
      </Text>
      <View style={[styles.enabledBadge, { backgroundColor: config.isEnabled ? `${colors.green}18` : `${colors.mutedForeground}12` }]}>
        <Text style={[styles.enabledText, { color: config.isEnabled ? colors.green : colors.mutedForeground }]}>
          {config.isEnabled ? 'enabled' : 'disabled'}
        </Text>
      </View>
      <Feather name="more-vertical" size={15} color={colors.mutedForeground} />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>NGINX Manager</Text>
        <TouchableOpacity
          style={[styles.reloadBtn, { borderColor: colors.border }]}
          onPress={() => reloadMut.mutate()}
          disabled={reloadMut.isPending}
        >
          {reloadMut.isPending
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <><Feather name="refresh-cw" size={14} color={colors.primary} /><Text style={[styles.reloadText, { color: colors.primary }]}>Reload</Text></>}
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.addBtn, { backgroundColor: colors.primary }]}
          onPress={() => setAddVisible(true)}
        >
          <Feather name="plus" size={16} color="#000" />
        </TouchableOpacity>
      </View>

      <ScrollView
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { void refetchRules(); void refetchConfigs(); }} tintColor={colors.primary} />}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Live configs section */}
        {configs && configs.length > 0 && (
          <>
            <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>LIVE NGINX CONFIGS</Text>
            <View style={[styles.configsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {configs.map(renderConfig)}
            </View>
          </>
        )}

        {/* DB rules */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>PROXY RULES</Text>
        {rulesLoading ? (
          <View style={styles.centered}><ActivityIndicator color={colors.primary} /></View>
        ) : (rules ?? []).length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Feather name="server" size={32} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No proxy rules yet</Text>
            <TouchableOpacity onPress={() => setAddVisible(true)}>
              <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold' }}>Add your first rule</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.rulesList}>
            {(rules ?? []).map((rule) => renderRule({ item: rule }))}
          </View>
        )}
      </ScrollView>

      {/* Add rule modal */}
      <Modal visible={addVisible} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={[styles.modalContainer, { backgroundColor: colors.background }]} edges={['top']}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={() => setAddVisible(false)}>
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>Add Proxy Rule</Text>
            <View style={{ width: 22 }} />
          </View>
          <ScrollView contentContainerStyle={styles.formContent}>
            <View style={styles.infoBox}>
              <Feather name="info" size={14} color={colors.blue} />
              <Text style={[styles.infoText, { color: colors.mutedForeground }]}>
                The config will be written, validated with `nginx -t`, and reloaded only if valid. A backup is made automatically.
              </Text>
            </View>

            <Field label="Config Name" value={configName} onChangeText={setConfigName}
              placeholder="myapp.conf" colors={colors} hint="Filename in /etc/nginx/sites-available" />
            <Field label="Domain" value={domain} onChangeText={setDomain}
              placeholder="app.example.com" colors={colors} keyboardType="url" />
            <Field label="Upstream Target" value={target} onChangeText={setTarget}
              placeholder="localhost:3000" colors={colors} hint="host:port or upstream address" />

            <View style={[styles.switchField, { borderColor: colors.border }]}>
              <View>
                <Text style={[styles.fieldLabel, { color: colors.foreground }]}>Enable HTTPS redirect</Text>
                <Text style={[styles.fieldHint, { color: colors.mutedForeground }]}>
                  Adds 301 redirect for HTTP → HTTPS
                </Text>
              </View>
              <Switch
                value={sslEnabled}
                onValueChange={setSslEnabled}
                trackColor={{ false: colors.border, true: `${colors.primary}80` }}
                thumbColor={sslEnabled ? colors.primary : colors.mutedForeground}
              />
            </View>

            <TouchableOpacity
              style={[styles.applyBtn, { backgroundColor: colors.primary, opacity: addMut.isPending ? 0.6 : 1 }]}
              onPress={() => addMut.mutate()}
              disabled={addMut.isPending || !configName || !domain || !target}
            >
              {addMut.isPending
                ? <ActivityIndicator size="small" color="#000" />
                : <><Feather name="check" size={16} color="#000" /><Text style={styles.applyBtnText}>Save & Apply</Text></>}
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

function Field({ label, value, onChangeText, placeholder, colors, hint, keyboardType }: {
  label: string; value: string; onChangeText: (t: string) => void;
  placeholder: string; colors: ReturnType<typeof useColors>; hint?: string;
  keyboardType?: 'default' | 'url';
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: colors.foreground }]}>{label}</Text>
      {hint && <Text style={[styles.fieldHint, { color: colors.mutedForeground }]}>{hint}</Text>}
      <TextInput
        style={[styles.fieldInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
        value={value} onChangeText={onChangeText} placeholder={placeholder}
        placeholderTextColor={colors.mutedForeground}
        autoCapitalize="none" autoCorrect={false}
        keyboardType={keyboardType ?? 'default'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, gap: 8,
  },
  backBtn: { padding: 2 },
  headerTitle: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  reloadBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, borderWidth: 1,
  },
  reloadText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  addBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  scrollContent: { padding: 16, gap: 10 },
  sectionLabel: {
    fontFamily: 'Inter_600SemiBold', fontSize: 11,
    letterSpacing: 1.2, paddingHorizontal: 4, marginTop: 8,
  },
  configsCard: { borderRadius: 14, borderWidth: 1, overflow: 'hidden', marginBottom: 4 },
  configRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  configName: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 13 },
  enabledBadge: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 5 },
  enabledText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  rulesList: { gap: 8 },
  ruleCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 14, borderWidth: 1, padding: 14,
  },
  ruleIcon: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  ruleBody: { flex: 1, gap: 4 },
  ruleDomain: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  ruleTargetRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  ruleTarget: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  ruleBadges: { flexDirection: 'column', gap: 4 },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5,
  },
  badgeText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  centered: { padding: 32, alignItems: 'center' },
  emptyCard: {
    borderRadius: 14, borderWidth: 1, padding: 32,
    alignItems: 'center', gap: 12,
  },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  // Modal
  modalContainer: { flex: 1 },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1,
  },
  modalTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  formContent: { padding: 20, gap: 16 },
  infoBox: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-start',
    backgroundColor: '#1e3a5f22', borderRadius: 10, padding: 12,
  },
  infoText: { fontFamily: 'Inter_400Regular', fontSize: 13, flex: 1, lineHeight: 18 },
  fieldGroup: { gap: 4 },
  fieldLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  fieldHint: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  fieldInput: {
    borderWidth: 1, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
    fontFamily: 'Inter_400Regular', fontSize: 14,
  },
  switchField: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderRadius: 10, borderWidth: 1, padding: 14, gap: 12,
  },
  applyBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 14, borderRadius: 12, marginTop: 8,
  },
  applyBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#000' },
});
