/**
 * Template deploy form — pre-filled config form for a chosen template.
 * Users fill in the template's env vars, choose a domain, and tap Deploy.
 */
import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet,
  ActivityIndicator, Alert, Switch, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { AppTemplate } from '@/lib/api';

export default function TemplateDeployScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const { templateId } = useLocalSearchParams<{ templateId: string }>();
  const qc = useQueryClient();
  const sid = activeServer?.id ?? 0;

  const { data: templates, isLoading: tplLoading } = useQuery({
    queryKey: ['templates'],
    queryFn: () => api.templates.list(),
    staleTime: 5 * 60_000,
  });

  const template: AppTemplate | undefined = templates?.find((t) => t.id === templateId);

  // Form state
  const [appName, setAppName] = useState('');
  const [domain, setDomain] = useState('');
  const [enableSsl, setEnableSsl] = useState(false);
  const [envValues, setEnvValues] = useState<Record<string, string>>({});

  // Seed defaults when template loads
  useEffect(() => {
    if (!template) return;
    setAppName(template.name);
    const defaults: Record<string, string> = {};
    for (const ev of template.envVars) {
      if (ev.default) defaults[ev.key] = ev.default;
    }
    setEnvValues(defaults);
  }, [template]);

  const deployMut = useMutation({
    mutationFn: async () => {
      if (!template) throw new Error('Template not loaded');

      // Validate required env vars
      const missing = template.envVars
        .filter((ev) => ev.required && !envValues[ev.key])
        .map((ev) => ev.label);
      if (missing.length) {
        throw new Error(`Required fields missing: ${missing.join(', ')}`);
      }

      return api.applications.createFromTemplate(sid, {
        name: appName.trim() || template.name,
        domain: domain.trim() || undefined,
        enableSsl,
        templateId: template.id,
        envVars: envValues,
        // dataDir is omitted — the server derives a unique isolated path per app
      });
    },
    onSuccess: (data) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void qc.invalidateQueries({ queryKey: ['apps', sid] });
      router.replace({
        pathname: '/apps/deploy-progress',
        params: { jobId: String(data.jobId), appId: String(data.application.id) },
      });
    },
    onError: (err) => {
      Alert.alert('Deploy Failed', err instanceof ApiError ? err.message : String(err));
    },
  });

  if (tplLoading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.centered}><ActivityIndicator size="large" color={colors.primary} /></View>
      </SafeAreaView>
    );
  }

  if (!template) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.centered}>
          <Text style={{ color: colors.red }}>Template not found</Text>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={{ color: colors.primary }}>Go back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Feather name="arrow-left" size={20} color={colors.foreground} />
          </TouchableOpacity>
          <View style={[styles.headerIcon, { backgroundColor: `${template.color}18`, borderColor: `${template.color}30` }]}>
            <Text style={{ fontSize: 18 }}>{template.emoji}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerTitle, { color: colors.foreground }]}>{template.name}</Text>
            <Text style={[styles.headerSub, { color: colors.mutedForeground }]} numberOfLines={1}>
              {template.tagline}
            </Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Description */}
          <View style={[styles.descBox, { backgroundColor: `${template.color}0A`, borderColor: `${template.color}25` }]}>
            <Text style={[styles.descText, { color: colors.foreground }]}>{template.description}</Text>
            <Text style={[styles.imageText, { color: colors.mutedForeground }]}>
              🐳 {template.dockerImage}
            </Text>
          </View>

          {/* Basic settings */}
          <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>BASIC SETTINGS</Text>
          <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Field label="App Name" required colors={colors}>
              <TextInput
                style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
                value={appName}
                onChangeText={setAppName}
                placeholder={template.name}
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
              />
            </Field>
            <Divider colors={colors} />
            <Field label="Domain" description="Leave blank to access via IP:port" colors={colors}>
              <TextInput
                style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
                value={domain}
                onChangeText={setDomain}
                placeholder="e.g. app.example.com"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
                keyboardType="url"
              />
            </Field>
            {!!domain && (
              <>
                <Divider colors={colors} />
                <View style={styles.toggleRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: colors.foreground }]}>Enable SSL</Text>
                    <Text style={[styles.fieldDesc, { color: colors.mutedForeground }]}>
                      Auto-provision Let's Encrypt certificate
                    </Text>
                  </View>
                  <Switch
                    value={enableSsl}
                    onValueChange={setEnableSsl}
                    trackColor={{ false: colors.border, true: `${colors.primary}60` }}
                    thumbColor={enableSsl ? colors.primary : colors.mutedForeground}
                    ios_backgroundColor={colors.border}
                  />
                </View>
              </>
            )}
            <Divider colors={colors} />
            {/* Data directory is server-derived (/opt/data/<serverId>/<appId>) — shown read-only for transparency */}
            <View style={styles.fieldWrap}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Data Directory</Text>
              <Text style={[styles.fieldDesc, { color: colors.mutedForeground }]}>
                Persistent storage — isolated per app under <Text style={{ fontFamily: 'Inter_500Medium' }}>/opt/data/</Text>
              </Text>
              <View style={[styles.readonlyField, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <Feather name="lock" size={12} color={colors.mutedForeground} />
                <Text style={[styles.readonlyText, { color: colors.mutedForeground }]}>
                  Auto-assigned on deploy
                </Text>
              </View>
            </View>
          </View>

          {/* Env vars */}
          {template.envVars.length > 0 && (
            <>
              <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>CONFIGURATION</Text>
              <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
                {template.envVars.map((ev, idx) => (
                  <React.Fragment key={ev.key}>
                    {idx > 0 && <Divider colors={colors} />}
                    <Field
                      label={ev.label}
                      description={ev.description}
                      required={ev.required}
                      colors={colors}
                    >
                      <TextInput
                        style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
                        value={envValues[ev.key] ?? ''}
                        onChangeText={(v) => setEnvValues((prev) => ({ ...prev, [ev.key]: v }))}
                        placeholder={ev.default ?? (ev.secret ? '••••••••' : '')}
                        placeholderTextColor={colors.mutedForeground}
                        secureTextEntry={ev.secret}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </Field>
                  </React.Fragment>
                ))}
              </View>
            </>
          )}

          {/* Notes */}
          {template.notes && (
            <View style={[styles.notesBox, { backgroundColor: `${colors.amber}08`, borderColor: `${colors.amber}25` }]}>
              <Feather name="alert-circle" size={13} color={colors.amber} />
              <Text style={[styles.notesText, { color: colors.mutedForeground }]}>{template.notes}</Text>
            </View>
          )}

          {/* Deploy button */}
          <TouchableOpacity
            style={[
              styles.deployBtn,
              { backgroundColor: colors.primary, opacity: deployMut.isPending ? 0.7 : 1 },
            ]}
            onPress={() => deployMut.mutate()}
            disabled={deployMut.isPending}
          >
            {deployMut.isPending ? (
              <ActivityIndicator color="#000" />
            ) : (
              <>
                <Feather name="upload-cloud" size={18} color="#000" />
                <Text style={styles.deployBtnText}>Deploy {template.name}</Text>
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({
  label, description, required, children, colors,
}: {
  label: string;
  description?: string;
  required?: boolean;
  children: React.ReactNode;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={styles.fieldWrap}>
      <View style={styles.fieldLabelRow}>
        <Text style={[styles.fieldLabel, { color: colors.foreground }]}>{label}</Text>
        {required && <Text style={[styles.requiredStar, { color: colors.red }]}> *</Text>}
      </View>
      {description && (
        <Text style={[styles.fieldDesc, { color: colors.mutedForeground }]}>{description}</Text>
      )}
      {children}
    </View>
  );
}

function Divider({ colors }: { colors: ReturnType<typeof useColors> }) {
  return <View style={[styles.divider, { backgroundColor: colors.border }]} />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, gap: 10,
  },
  backBtn: { padding: 2 },
  headerIcon: {
    width: 38, height: 38, borderRadius: 10,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  headerSub: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  descBox: { borderRadius: 12, borderWidth: 1, padding: 14, gap: 6 },
  descText: { fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 20 },
  imageText: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  sectionTitle: {
    fontFamily: 'Inter_600SemiBold', fontSize: 11,
    letterSpacing: 1.2, paddingHorizontal: 4,
  },
  section: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 14 },
  fieldWrap: { gap: 6 },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'center' },
  fieldLabel: { fontFamily: 'Inter_500Medium', fontSize: 14 },
  requiredStar: { fontFamily: 'Inter_700Bold', fontSize: 14 },
  fieldDesc: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  input: {
    borderWidth: 1, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
    fontFamily: 'Inter_400Regular', fontSize: 14,
  },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  divider: { height: StyleSheet.hairlineWidth },
  notesBox: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-start',
    borderRadius: 10, borderWidth: 1, padding: 12,
  },
  notesText: { fontFamily: 'Inter_400Regular', fontSize: 12, flex: 1, lineHeight: 18 },
  deployBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 15, borderRadius: 14, marginTop: 4,
  },
  deployBtnText: { fontFamily: 'Inter_700Bold', fontSize: 16, color: '#000' },
  readonlyField: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  readonlyText: { fontFamily: 'Inter_400Regular', fontSize: 13, fontStyle: 'italic' },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
});
