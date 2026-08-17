/**
 * Domain & DNS Manager screen.
 *
 * Lists domains with SSL status, expiry, and DNS records.
 * Add domain, add/delete DNS records.
 * Request SSL certificate via certbot.
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, FlatList, StyleSheet,
  ActivityIndicator, Alert, Modal, TextInput, ScrollView, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { Domain, DnsRecord } from '@/lib/api';

const SSL_STATUS_CONFIG: Record<string, { color: string; icon: string; label: string }> = {
  NONE: { color: '#6B7280', icon: 'unlock', label: 'No SSL' },
  PENDING: { color: '#F59E0B', icon: 'clock', label: 'Pending' },
  ACTIVE: { color: '#22C55E', icon: 'lock', label: 'Active' },
  EXPIRED: { color: '#EF4444', icon: 'alert-circle', label: 'Expired' },
  FAILED: { color: '#EF4444', icon: 'x-circle', label: 'Failed' },
};

function SslBadge({ status, colors }: { status: string; colors: ReturnType<typeof useColors> }) {
  const cfg = SSL_STATUS_CONFIG[status] ?? SSL_STATUS_CONFIG.NONE!;
  return (
    <View style={[styles.sslBadge, { backgroundColor: `${cfg.color}18`, borderColor: `${cfg.color}40` }]}>
      <Feather name={cfg.icon as any} size={11} color={cfg.color} />
      <Text style={[styles.sslText, { color: cfg.color }]}>{cfg.label}</Text>
    </View>
  );
}

const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV'] as const;
type DnsType = typeof DNS_TYPES[number];

export default function DomainsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const qc = useQueryClient();
  const sid = activeServer?.id ?? 0;

  const { data: domains, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ['domains', sid],
    queryFn: () => api.domains.list(sid),
    enabled: !!activeServer,
  });

  const [selectedDomain, setSelectedDomain] = useState<Domain | null>(null);
  const { data: records, isLoading: recordsLoading } = useQuery({
    queryKey: ['dns-records', selectedDomain?.id],
    queryFn: () => api.domains.records(sid, selectedDomain!.id),
    enabled: !!selectedDomain,
  });

  const [addDomainVisible, setAddDomainVisible] = useState(false);
  const [newDomainName, setNewDomainName] = useState('');
  const [newDomainProvider, setNewDomainProvider] = useState('');

  const [addRecordVisible, setAddRecordVisible] = useState(false);
  const [recordType, setRecordType] = useState<DnsType>('A');
  const [recordName, setRecordName] = useState('@');
  const [recordValue, setRecordValue] = useState('');
  const [recordTtl, setRecordTtl] = useState('3600');

  const addDomainMut = useMutation({
    mutationFn: () => api.domains.create(sid, { name: newDomainName.trim(), dnsProvider: newDomainProvider.trim() || undefined }),
    onSuccess: () => {
      setAddDomainVisible(false); setNewDomainName(''); setNewDomainProvider('');
      void qc.invalidateQueries({ queryKey: ['domains', sid] });
    },
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed'),
  });

  const addRecordMut = useMutation({
    mutationFn: () => api.domains.createRecord(sid, selectedDomain!.id, {
      type: recordType, name: recordName.trim(), value: recordValue.trim(),
      ttl: parseInt(recordTtl, 10) || 3600,
    }),
    onSuccess: () => {
      setAddRecordVisible(false);
      setRecordName('@'); setRecordValue(''); setRecordTtl('3600');
      void qc.invalidateQueries({ queryKey: ['dns-records', selectedDomain?.id] });
    },
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed'),
  });

  const deleteRecordMut = useMutation({
    mutationFn: ({ domainId, recordId }: { domainId: number; recordId: number }) =>
      api.domains.deleteRecord(sid, domainId, recordId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dns-records', selectedDomain?.id] }),
    onError: (err) => Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed'),
  });

  const sslIssueMut = useMutation({
    mutationFn: (domain: string) => api.nginx.sslIssue(sid, { domain }),
    onSuccess: () => { Alert.alert('SSL', 'Certificate issued successfully!'); void qc.invalidateQueries({ queryKey: ['domains', sid] }); },
    onError: (err) => Alert.alert('SSL failed', err instanceof ApiError ? err.message : 'certbot error'),
  });

  const showDomainActions = (d: Domain) => {
    Alert.alert(d.name, d.sslStatus === 'ACTIVE' ? 'SSL active' : 'No active SSL', [
      { text: 'Manage DNS Records', onPress: () => setSelectedDomain(d) },
      {
        text: d.sslStatus === 'ACTIVE' ? 'Renew SSL' : 'Issue SSL Certificate',
        onPress: () => Alert.alert(
          d.sslStatus === 'ACTIVE' ? 'Renew SSL?' : 'Issue SSL?',
          'This will run certbot. Ensure DNS is pointing to this server and port 80 is open.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Proceed', onPress: () => sslIssueMut.mutate(d.name) },
          ],
        ),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const confirmDeleteRecord = (r: DnsRecord) => {
    Alert.alert(`Delete ${r.type} record?`, `${r.name} → ${r.value}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteRecordMut.mutate({ domainId: r.domainId, recordId: r.id }) },
    ]);
  };

  const formatExpiry = (s: string | null | undefined) => {
    if (!s) return null;
    const d = new Date(s);
    const now = new Date();
    const days = Math.ceil((d.getTime() - now.getTime()) / 86400000);
    const label = days < 0 ? 'Expired' : days < 14 ? `${days}d left` : d.toLocaleDateString();
    return { label, warn: days < 14 };
  };

  const renderDomain = ({ item }: { item: Domain }) => {
    const expiry = formatExpiry(item.sslExpiresAt);
    return (
      <TouchableOpacity
        style={[styles.domainCard, { backgroundColor: colors.card, borderColor: colors.border }]}
        onPress={() => showDomainActions(item)}
        activeOpacity={0.75}
      >
        <View style={[styles.domainIcon, { backgroundColor: `${colors.purple}18` }]}>
          <Feather name="globe" size={20} color={colors.purple} />
        </View>
        <View style={styles.domainBody}>
          <Text style={[styles.domainName, { color: colors.foreground }]}>{item.name}</Text>
          <View style={styles.domainMeta}>
            <SslBadge status={item.sslStatus} colors={colors} />
            {expiry && (
              <Text style={[styles.expiryText, { color: expiry.warn ? colors.red : colors.mutedForeground }]}>
                {expiry.label}
              </Text>
            )}
            {item.dnsProvider && (
              <Text style={[styles.providerText, { color: colors.mutedForeground }]}>
                {item.dnsProvider}
              </Text>
            )}
          </View>
        </View>
        <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
      </TouchableOpacity>
    );
  };

  const renderRecord = (r: DnsRecord) => (
    <TouchableOpacity
      key={r.id}
      style={[styles.recordRow, { borderBottomColor: colors.border }]}
      onLongPress={() => confirmDeleteRecord(r)}
    >
      <View style={[styles.recordTypeBadge, { backgroundColor: `${colors.blue}18` }]}>
        <Text style={[styles.recordType, { color: colors.blue }]}>{r.type}</Text>
      </View>
      <View style={styles.recordBody}>
        <Text style={[styles.recordName, { color: colors.foreground }]}>{r.name}</Text>
        <Text style={[styles.recordValue, { color: colors.mutedForeground }]} numberOfLines={1}>
          {r.value}
        </Text>
      </View>
      <Text style={[styles.recordTtl, { color: colors.mutedForeground }]}>{r.ttl}s</Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => {
          if (selectedDomain) setSelectedDomain(null);
          else router.back();
        }} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>
          {selectedDomain ? selectedDomain.name : 'Domain Manager'}
        </Text>
        {!selectedDomain ? (
          <TouchableOpacity
            style={[styles.addBtn, { backgroundColor: colors.primary }]}
            onPress={() => setAddDomainVisible(true)}
          >
            <Feather name="plus" size={16} color="#000" />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.addBtn, { backgroundColor: colors.primary }]}
            onPress={() => setAddRecordVisible(true)}
          >
            <Feather name="plus" size={16} color="#000" />
          </TouchableOpacity>
        )}
      </View>

      {!selectedDomain ? (
        // Domains list
        <FlatList
          data={domains ?? []}
          keyExtractor={(d) => String(d.id)}
          renderItem={renderDomain}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={colors.primary} />}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            !isLoading ? (
              <View style={styles.empty}>
                <Feather name="globe" size={40} color={colors.mutedForeground} />
                <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No Domains</Text>
                <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                  Add a domain to configure DNS and SSL
                </Text>
                <TouchableOpacity
                  style={[styles.emptyBtn, { backgroundColor: colors.primary }]}
                  onPress={() => setAddDomainVisible(true)}
                >
                  <Text style={{ fontFamily: 'Inter_600SemiBold', color: '#000' }}>Add Domain</Text>
                </TouchableOpacity>
              </View>
            ) : <ActivityIndicator color={colors.primary} style={{ margin: 32 }} />
          }
        />
      ) : (
        // DNS records for selected domain
        <ScrollView contentContainerStyle={styles.listContent}>
          {/* SSL status card */}
          <View style={[styles.sslCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <SslBadge status={selectedDomain.sslStatus} colors={colors} />
            {selectedDomain.sslExpiresAt && (
              <Text style={[styles.expiryText, { color: colors.mutedForeground }]}>
                Expires {formatExpiry(selectedDomain.sslExpiresAt)?.label}
              </Text>
            )}
            {selectedDomain.sslStatus !== 'ACTIVE' && (
              <TouchableOpacity
                style={[styles.sslIssueBtn, { backgroundColor: `${colors.primary}18`, borderColor: `${colors.primary}40` }]}
                onPress={() => sslIssueMut.mutate(selectedDomain.name)}
                disabled={sslIssueMut.isPending}
              >
                {sslIssueMut.isPending
                  ? <ActivityIndicator size="small" color={colors.primary} />
                  : <><Feather name="lock" size={14} color={colors.primary} /><Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>Issue SSL Certificate</Text></>}
              </TouchableOpacity>
            )}
          </View>

          {/* DNS records */}
          <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>DNS RECORDS</Text>
          <View style={[styles.recordsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {recordsLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: 16 }} />
            ) : (records ?? []).length === 0 ? (
              <Text style={[styles.emptyRecords, { color: colors.mutedForeground }]}>No DNS records</Text>
            ) : (
              (records ?? []).map(renderRecord)
            )}
          </View>
          <Text style={[styles.dnsHint, { color: colors.mutedForeground }]}>
            💡 These records are stored locally for reference. Configure your actual DNS at your registrar or DNS provider.
          </Text>
        </ScrollView>
      )}

      {/* Add Domain Modal */}
      <Modal visible={addDomainVisible} transparent animationType="slide">
        <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={() => setAddDomainVisible(false)} />
        <View style={[styles.sheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Add Domain</Text>
          <TextInput
            style={[styles.sheetInput, { color: colors.foreground, borderColor: colors.border }]}
            value={newDomainName} onChangeText={setNewDomainName}
            placeholder="example.com" placeholderTextColor={colors.mutedForeground}
            autoCapitalize="none" autoCorrect={false} autoFocus keyboardType="url"
          />
          <TextInput
            style={[styles.sheetInput, { color: colors.foreground, borderColor: colors.border }]}
            value={newDomainProvider} onChangeText={setNewDomainProvider}
            placeholder="DNS provider (optional, e.g. cloudflare)"
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="none" autoCorrect={false}
          />
          <View style={styles.sheetActions}>
            <TouchableOpacity style={[styles.sheetCancel, { borderColor: colors.border }]} onPress={() => setAddDomainVisible(false)}>
              <Text style={{ color: colors.foreground }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sheetConfirm, { backgroundColor: colors.primary }]}
              onPress={() => addDomainMut.mutate()}
              disabled={!newDomainName.trim() || addDomainMut.isPending}
            >
              {addDomainMut.isPending
                ? <ActivityIndicator size="small" color="#000" />
                : <Text style={{ fontFamily: 'Inter_600SemiBold', color: '#000' }}>Add</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add DNS Record Modal */}
      <Modal visible={addRecordVisible} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={[{ flex: 1, backgroundColor: colors.background }]} edges={['top']}>
          <View style={[styles.modalHeader2, { borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={() => setAddRecordVisible(false)}>
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle2, { color: colors.foreground }]}>Add DNS Record</Text>
            <View style={{ width: 22 }} />
          </View>
          <ScrollView contentContainerStyle={styles.recordFormContent}>
            <Text style={[styles.fieldLabel2, { color: colors.foreground }]}>Record Type</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.typeRow}>
                {DNS_TYPES.map((t) => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.typeChip, { borderColor: t === recordType ? colors.primary : colors.border, backgroundColor: t === recordType ? `${colors.primary}18` : 'transparent' }]}
                    onPress={() => setRecordType(t)}
                  >
                    <Text style={[styles.typeChipText, { color: t === recordType ? colors.primary : colors.mutedForeground }]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
            <Text style={[styles.fieldLabel2, { color: colors.foreground }]}>Name</Text>
            <TextInput
              style={[styles.formInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
              value={recordName} onChangeText={setRecordName}
              placeholder="@ or subdomain" placeholderTextColor={colors.mutedForeground}
              autoCapitalize="none" autoCorrect={false}
            />
            <Text style={[styles.fieldLabel2, { color: colors.foreground }]}>Value</Text>
            <TextInput
              style={[styles.formInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
              value={recordValue} onChangeText={setRecordValue}
              placeholder="IP address, hostname, or value"
              placeholderTextColor={colors.mutedForeground}
              autoCapitalize="none" autoCorrect={false}
            />
            <Text style={[styles.fieldLabel2, { color: colors.foreground }]}>TTL (seconds)</Text>
            <TextInput
              style={[styles.formInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
              value={recordTtl} onChangeText={setRecordTtl}
              keyboardType="numeric" placeholder="3600"
              placeholderTextColor={colors.mutedForeground}
            />
            <TouchableOpacity
              style={[styles.addRecordBtn, { backgroundColor: colors.primary }]}
              onPress={() => addRecordMut.mutate()}
              disabled={addRecordMut.isPending || !recordValue.trim()}
            >
              {addRecordMut.isPending
                ? <ActivityIndicator size="small" color="#000" />
                : <Text style={{ fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#000' }}>Add Record</Text>}
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>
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
  addBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  listContent: { padding: 16, gap: 10 },
  domainCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 14, borderWidth: 1, padding: 14,
  },
  domainIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  domainBody: { flex: 1, gap: 6 },
  domainName: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  domainMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  sslBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, borderWidth: 1,
  },
  sslText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  expiryText: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  providerText: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  emptyTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 18 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center' },
  emptyBtn: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  // DNS detail
  sslCard: {
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap',
    gap: 10, borderRadius: 12, borderWidth: 1, padding: 14,
  },
  sslIssueBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1,
  },
  sectionLabel: {
    fontFamily: 'Inter_600SemiBold', fontSize: 11,
    letterSpacing: 1.2, paddingHorizontal: 4, marginTop: 8,
  },
  recordsCard: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  recordRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  recordTypeBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, minWidth: 40, alignItems: 'center' },
  recordType: { fontFamily: 'Inter_700Bold', fontSize: 11 },
  recordBody: { flex: 1 },
  recordName: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  recordValue: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  recordTtl: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  emptyRecords: { fontFamily: 'Inter_400Regular', fontSize: 14, padding: 16, textAlign: 'center' },
  dnsHint: { fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, paddingHorizontal: 4 },
  // Modals
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    borderTopWidth: 1, padding: 24, gap: 12,
  },
  sheetTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 17, textAlign: 'center' },
  sheetInput: {
    borderWidth: 1, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
    fontFamily: 'Inter_400Regular', fontSize: 14,
  },
  sheetActions: { flexDirection: 'row', gap: 12 },
  sheetCancel: { flex: 1, paddingVertical: 12, borderRadius: 10, borderWidth: 1, alignItems: 'center' },
  sheetConfirm: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  modalHeader2: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1,
  },
  modalTitle2: { fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  recordFormContent: { padding: 20, gap: 12 },
  fieldLabel2: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  formInput: {
    borderWidth: 1, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
    fontFamily: 'Inter_400Regular', fontSize: 14,
  },
  typeRow: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  typeChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  typeChipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  addRecordBtn: {
    paddingVertical: 14, borderRadius: 12,
    alignItems: 'center', marginTop: 8,
  },
});
