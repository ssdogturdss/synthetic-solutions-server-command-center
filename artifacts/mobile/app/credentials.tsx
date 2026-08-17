import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { api, Credential } from '@/lib/api';

const SERVICE_SUGGESTIONS = [
  'github', 'openai', 'anthropic', 'aws', 'cloudflare',
  's3', 'digitalocean', 'stripe', 'sendgrid', 'twilio',
  'google', 'azure', 'datadog', 'slack', 'other',
];

function serviceIcon(service: string): 'key' | 'cloud' | 'zap' | 'code' | 'settings' {
  if (['github', 'gitlab'].includes(service)) return 'code';
  if (['aws', 's3', 'digitalocean', 'azure', 'google'].includes(service)) return 'cloud';
  if (['openai', 'anthropic', 'xai'].includes(service)) return 'zap';
  if (['stripe', 'sendgrid', 'twilio'].includes(service)) return 'settings';
  return 'key';
}

export default function CredentialsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [showRotate, setShowRotate] = useState<Credential | null>(null);
  const [name, setName] = useState('');
  const [service, setService] = useState('');
  const [value, setValue] = useState('');
  const [rotateValue, setRotateValue] = useState('');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const query = useQuery({
    queryKey: ['credentials'],
    queryFn: () => api.credentials.list(),
  });

  const createMutation = useMutation({
    mutationFn: () => api.credentials.create({ name: name.trim(), service: service.trim(), value }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['credentials'] });
      setShowAdd(false);
      setName(''); setService(''); setValue('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const rotateMutation = useMutation({
    mutationFn: (id: number) => api.credentials.rotate(id, rotateValue),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['credentials'] });
      setShowRotate(null);
      setRotateValue('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.credentials.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['credentials'] }),
  });

  const handleDelete = (cred: Credential) => {
    Alert.alert('Delete Credential', `Delete "${cred.name}"?\n\nThis cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteMutation.mutate(cred.id) },
    ]);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Credentials</Text>
        <TouchableOpacity onPress={() => setShowAdd(true)}>
          <Feather name="plus" size={22} color={colors.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.notice, { backgroundColor: `${colors.amber}12`, borderColor: `${colors.amber}30` }]}>
          <Feather name="shield" size={14} color={colors.amber} />
          <Text style={[styles.noticeText, { color: colors.amber }]}>
            Secrets are encrypted (AES-256-GCM) and never returned in plaintext after storage.
          </Text>
        </View>

        {query.isLoading ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
        ) : query.data?.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="key" size={36} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No credentials stored</Text>
            <TouchableOpacity
              style={[styles.addFirstBtn, { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` }]}
              onPress={() => setShowAdd(true)}
            >
              <Feather name="plus" size={16} color={colors.primary} />
              <Text style={[styles.addFirstText, { color: colors.primary }]}>Add first credential</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {query.data?.map((cred, i) => (
              <CredentialRow
                key={cred.id}
                cred={cred}
                colors={colors}
                last={i === (query.data?.length ?? 0) - 1}
                onRotate={() => { setShowRotate(cred); setRotateValue(''); }}
                onDelete={() => handleDelete(cred)}
              />
            ))}
          </View>
        )}
      </ScrollView>

      {/* Add credential modal */}
      <Modal visible={showAdd} transparent animationType="slide" onRequestClose={() => setShowAdd(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Add Credential</Text>
              <TouchableOpacity onPress={() => setShowAdd(false)}>
                <Feather name="x" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Name</Text>
              <TextInput
                style={[styles.fieldInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground }]}
                placeholder="e.g. Production OpenAI Key"
                placeholderTextColor={colors.mutedForeground}
                value={name}
                onChangeText={setName}
              />
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Service</Text>
              <TextInput
                style={[styles.fieldInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground }]}
                placeholder="e.g. openai"
                placeholderTextColor={colors.mutedForeground}
                value={service}
                onChangeText={setService}
                autoCapitalize="none"
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.suggestions}>
                  {SERVICE_SUGGESTIONS.map((s) => (
                    <TouchableOpacity
                      key={s}
                      style={[styles.suggestBtn, { borderColor: service === s ? colors.primary : colors.border }, service === s && { backgroundColor: `${colors.primary}12` }]}
                      onPress={() => setService(s)}
                    >
                      <Text style={[styles.suggestText, { color: service === s ? colors.primary : colors.mutedForeground }]}>{s}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Secret Value</Text>
              <TextInput
                style={[styles.fieldInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground }]}
                placeholder="sk-… or paste your secret"
                placeholderTextColor={colors.mutedForeground}
                value={value}
                onChangeText={setValue}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: (!name.trim() || !service.trim() || !value || createMutation.isPending) ? 0.5 : 1 }]}
              onPress={() => createMutation.mutate()}
              disabled={!name.trim() || !service.trim() || !value || createMutation.isPending}
            >
              {createMutation.isPending ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Text style={styles.saveBtnText}>Save Credential</Text>
              )}
            </TouchableOpacity>

            {createMutation.isError && (
              <Text style={[styles.modalError, { color: colors.red }]}>{(createMutation.error as Error).message}</Text>
            )}
          </View>
        </View>
      </Modal>

      {/* Rotate credential modal */}
      <Modal visible={!!showRotate} transparent animationType="slide" onRequestClose={() => setShowRotate(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Rotate Secret</Text>
              <TouchableOpacity onPress={() => setShowRotate(null)}>
                <Feather name="x" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>
            {showRotate && (
              <Text style={[styles.rotateLabel, { color: colors.mutedForeground }]}>
                Updating: <Text style={{ color: colors.foreground }}>{showRotate.name}</Text>
              </Text>
            )}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>New Secret Value</Text>
              <TextInput
                style={[styles.fieldInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground }]}
                placeholder="Paste new secret…"
                placeholderTextColor={colors.mutedForeground}
                value={rotateValue}
                onChangeText={setRotateValue}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: (!rotateValue || rotateMutation.isPending) ? 0.5 : 1 }]}
              onPress={() => showRotate && rotateMutation.mutate(showRotate.id)}
              disabled={!rotateValue || rotateMutation.isPending}
            >
              {rotateMutation.isPending ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Text style={styles.saveBtnText}>Rotate</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function CredentialRow({ cred, colors, last, onRotate, onDelete }: {
  cred: Credential;
  colors: ReturnType<typeof useColors>;
  last: boolean;
  onRotate: () => void;
  onDelete: () => void;
}) {
  const icon = serviceIcon(cred.service);
  return (
    <View style={[styles.credRow, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
      <View style={[styles.credIcon, { backgroundColor: `${colors.purple}15`, borderColor: `${colors.purple}30` }]}>
        <Feather name={icon} size={14} color={colors.purple} />
      </View>
      <View style={styles.credBody}>
        <Text style={[styles.credName, { color: colors.foreground }]} numberOfLines={1}>{cred.name}</Text>
        <Text style={[styles.credService, { color: colors.mutedForeground }]}>{cred.service} · ••••••••</Text>
      </View>
      <View style={styles.credActions}>
        <TouchableOpacity onPress={onRotate} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="refresh-cw" size={15} color={colors.primary} />
        </TouchableOpacity>
        <TouchableOpacity onPress={onDelete} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="trash-2" size={15} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  scroll: { padding: 16, gap: 12 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 12, borderWidth: 1, padding: 12 },
  noticeText: { fontFamily: 'Inter_400Regular', fontSize: 12, flex: 1, lineHeight: 18 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 12 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 15 },
  addFirstBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
  addFirstText: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  card: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  credRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  credIcon: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  credBody: { flex: 1 },
  credName: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  credService: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },
  credActions: { flexDirection: 'row', gap: 16, alignItems: 'center' },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  modalSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 16 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontFamily: 'Inter_700Bold', fontSize: 20 },
  rotateLabel: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  field: { gap: 6 },
  fieldLabel: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  fieldInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Inter_400Regular', fontSize: 15 },
  suggestions: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  suggestBtn: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  suggestText: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  saveBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { fontFamily: 'Inter_700Bold', fontSize: 16, color: '#000' },
  modalError: { fontFamily: 'Inter_400Regular', fontSize: 13, textAlign: 'center' },
});
