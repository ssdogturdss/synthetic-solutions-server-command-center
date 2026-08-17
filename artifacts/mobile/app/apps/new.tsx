/**
 * New Application form — source type picker + dynamic fields.
 *
 * Step 1: Choose source type (Docker, Git, GitHub, Compose)
 * Step 2: Fill in source details + app config
 * Step 3: Submit → navigate to deploy progress screen
 */

import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, Switch, ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';

type SourceType = 'docker' | 'git' | 'github';
type DeploymentType = 'docker' | 'nodejs' | 'python' | 'static' | 'nextjs' | 'react' | 'docker-compose';

const SOURCE_OPTIONS: { type: SourceType; label: string; icon: string; description: string }[] = [
  { type: 'docker', label: 'Docker Image', icon: 'box', description: 'Pull & run a Docker Hub image' },
  { type: 'git', label: 'Git Repository', icon: 'git-branch', description: 'Clone & build from any Git URL' },
  { type: 'github', label: 'GitHub', icon: 'github', description: 'Deploy from a GitHub repository' },
];

const DEPLOY_TYPES: { value: DeploymentType; label: string }[] = [
  { value: 'docker', label: 'Docker Container' },
  { value: 'docker-compose', label: 'Docker Compose' },
  { value: 'nodejs', label: 'Node.js' },
  { value: 'python', label: 'Python' },
  { value: 'nextjs', label: 'Next.js' },
  { value: 'react', label: 'React (Static)' },
  { value: 'static', label: 'Static Files' },
];

export default function NewAppScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();

  const [step, setStep] = useState<1 | 2>(1);
  const [sourceType, setSourceType] = useState<SourceType>('docker');

  // Step 2 fields
  const [appName, setAppName] = useState('');
  const [dockerImage, setDockerImage] = useState('');
  const [gitUrl, setGitUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [deploymentType, setDeploymentType] = useState<DeploymentType>('docker');
  const [domain, setDomain] = useState('');
  const [internalPort, setInternalPort] = useState('3000');
  const [enableSsl, setEnableSsl] = useState(false);

  const [submitting, setSubmitting] = useState(false);

  const sid = activeServer?.id ?? 0;

  const submit = async () => {
    if (!appName.trim()) { Alert.alert('Validation', 'App name is required'); return; }

    const source = buildSource();
    if (!source) return;

    setSubmitting(true);
    try {
      const result = await api.applications.create(sid, {
        name: appName.trim(),
        source,
        deploymentType,
        domain: domain.trim() || undefined,
        enableSsl,
        internalPort: parseInt(internalPort, 10) || 3000,
      });
      router.replace({ pathname: '/apps/deploy-progress', params: { jobId: result.jobId, appId: result.application.id, appName: result.application.name } });
    } catch (err) {
      Alert.alert('Deploy failed', err instanceof ApiError ? err.message : 'Unknown error');
    } finally {
      setSubmitting(false);
    }
  };

  const buildSource = (): { type: SourceType; image?: string; url?: string; branch?: string } | null => {
    if (sourceType === 'docker') {
      if (!dockerImage.trim()) { Alert.alert('Validation', 'Docker image name is required'); return null; }
      return { type: 'docker', image: dockerImage.trim() };
    }
    if (sourceType === 'git' || sourceType === 'github' || sourceType === 'compose') {
      if (!gitUrl.trim()) { Alert.alert('Validation', 'Repository URL is required'); return null; }
      return { type: sourceType, url: gitUrl.trim(), branch: branch.trim() || 'main' };
    }
    return null;
  };

  const renderStep1 = () => (
    <View style={styles.stepContent}>
      <Text style={[styles.stepTitle, { color: colors.foreground }]}>Choose Source</Text>
      <Text style={[styles.stepSub, { color: colors.mutedForeground }]}>How do you want to deploy your application?</Text>
      <View style={styles.sourceGrid}>
        {SOURCE_OPTIONS.map((opt) => {
          const active = opt.type === sourceType;
          return (
            <TouchableOpacity
              key={opt.type}
              style={[
                styles.sourceCard,
                { backgroundColor: colors.card, borderColor: active ? colors.primary : colors.border },
              ]}
              onPress={() => setSourceType(opt.type)}
              activeOpacity={0.75}
            >
              <View style={[styles.sourceIconBox, { backgroundColor: active ? `${colors.primary}20` : `${colors.mutedForeground}12` }]}>
                <Feather name={opt.icon as any} size={22} color={active ? colors.primary : colors.mutedForeground} />
              </View>
              <Text style={[styles.sourceLabel, { color: active ? colors.primary : colors.foreground }]}>
                {opt.label}
              </Text>
              <Text style={[styles.sourceDesc, { color: colors.mutedForeground }]} numberOfLines={2}>
                {opt.description}
              </Text>
              {active && (
                <View style={[styles.checkDot, { backgroundColor: colors.primary }]}>
                  <Feather name="check" size={10} color="#000" />
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      <TouchableOpacity
        style={[styles.nextBtn, { backgroundColor: colors.primary }]}
        onPress={() => setStep(2)}
      >
        <Text style={styles.nextBtnText}>Continue</Text>
        <Feather name="arrow-right" size={16} color="#000" />
      </TouchableOpacity>
    </View>
  );

  const renderStep2 = () => (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.formContent}>
        <Text style={[styles.stepTitle, { color: colors.foreground }]}>Configure App</Text>

        {/* App name */}
        <View style={styles.field}>
          <Text style={[styles.label, { color: colors.foreground }]}>Application Name *</Text>
          <TextInput
            style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
            value={appName}
            onChangeText={setAppName}
            placeholder="my-app"
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>

        {/* Source-specific fields */}
        {sourceType === 'docker' ? (
          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.foreground }]}>Docker Image *</Text>
            <TextInput
              style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
              value={dockerImage}
              onChangeText={setDockerImage}
              placeholder="nginx:latest or user/image:tag"
              placeholderTextColor={colors.mutedForeground}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        ) : (
          <>
            <View style={styles.field}>
              <Text style={[styles.label, { color: colors.foreground }]}>
                {sourceType === 'github' ? 'GitHub Repo URL *' : 'Git Repository URL *'}
              </Text>
              <TextInput
                style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
                value={gitUrl}
                onChangeText={setGitUrl}
                placeholder="https://github.com/user/repo"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
            </View>
            <View style={styles.field}>
              <Text style={[styles.label, { color: colors.foreground }]}>Branch</Text>
              <TextInput
                style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
                value={branch}
                onChangeText={setBranch}
                placeholder="main"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
          </>
        )}

        {/* Deployment type */}
        {sourceType !== 'docker' && (
          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.foreground }]}>Deployment Type</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.typeRow}>
                {DEPLOY_TYPES.filter(t => t.value !== 'docker-compose').map((t) => (
                  <TouchableOpacity
                    key={t.value}
                    style={[styles.typeChip, { borderColor: t.value === deploymentType ? colors.primary : colors.border, backgroundColor: t.value === deploymentType ? `${colors.primary}18` : 'transparent' }]}
                    onPress={() => setDeploymentType(t.value)}
                  >
                    <Text style={[styles.typeChipText, { color: t.value === deploymentType ? colors.primary : colors.mutedForeground }]}>
                      {t.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        )}

        {/* Domain */}
        <View style={styles.field}>
          <Text style={[styles.label, { color: colors.foreground }]}>Domain (optional)</Text>
          <TextInput
            style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
            value={domain}
            onChangeText={setDomain}
            placeholder="app.example.com"
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
        </View>

        {/* Port */}
        <View style={styles.field}>
          <Text style={[styles.label, { color: colors.foreground }]}>Internal Port</Text>
          <TextInput
            style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
            value={internalPort}
            onChangeText={setInternalPort}
            placeholder="3000"
            placeholderTextColor={colors.mutedForeground}
            keyboardType="numeric"
          />
        </View>

        {/* SSL toggle */}
        {!!domain.trim() && (
          <View style={[styles.field, styles.switchRow]}>
            <View style={styles.flex}>
              <Text style={[styles.label, { color: colors.foreground }]}>Enable HTTPS</Text>
              <Text style={[styles.switchHint, { color: colors.mutedForeground }]}>
                Issues a Let's Encrypt certificate (requires public DNS)
              </Text>
            </View>
            <Switch
              value={enableSsl}
              onValueChange={setEnableSsl}
              trackColor={{ false: colors.border, true: `${colors.primary}80` }}
              thumbColor={enableSsl ? colors.primary : colors.mutedForeground}
            />
          </View>
        )}

        {/* Actions */}
        <View style={styles.formActions}>
          <TouchableOpacity
            style={[styles.backBtn2, { borderColor: colors.border }]}
            onPress={() => setStep(1)}
          >
            <Feather name="arrow-left" size={16} color={colors.foreground} />
            <Text style={[styles.backBtn2Text, { color: colors.foreground }]}>Back</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.deploySubmitBtn, { backgroundColor: colors.primary, opacity: submitting ? 0.6 : 1 }]}
            onPress={submit}
            disabled={submitting}
          >
            {submitting
              ? <ActivityIndicator size="small" color="#000" />
              : <>
                  <Feather name="upload-cloud" size={16} color="#000" />
                  <Text style={styles.deploySubmitText}>Deploy Now</Text>
                </>}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => (step === 1 ? router.back() : setStep(1))} style={styles.backIcon}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>New Application</Text>
        <View style={styles.stepIndicator}>
          <Text style={[styles.stepNum, { color: step === 1 ? colors.primary : colors.mutedForeground }]}>1</Text>
          <View style={[styles.stepLine, { backgroundColor: step === 2 ? colors.primary : colors.border }]} />
          <Text style={[styles.stepNum, { color: step === 2 ? colors.primary : colors.mutedForeground }]}>2</Text>
        </View>
      </View>
      <View style={styles.flex}>
        {step === 1 ? (
          <ScrollView contentContainerStyle={styles.scrollPad}>{renderStep1()}</ScrollView>
        ) : renderStep2()}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, gap: 12,
  },
  backIcon: { padding: 2 },
  headerTitle: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  stepIndicator: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepNum: { fontFamily: 'Inter_700Bold', fontSize: 14 },
  stepLine: { width: 24, height: 2, borderRadius: 1 },
  scrollPad: { padding: 20 },
  stepContent: { gap: 16 },
  stepTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, marginBottom: 2 },
  stepSub: { fontFamily: 'Inter_400Regular', fontSize: 14, marginBottom: 8 },
  sourceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  sourceCard: {
    width: '47%', borderRadius: 14, borderWidth: 1.5,
    padding: 14, gap: 8, position: 'relative',
  },
  sourceIconBox: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  sourceLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  sourceDesc: { fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 16 },
  checkDot: {
    position: 'absolute', top: 10, right: 10,
    width: 18, height: 18, borderRadius: 9,
    alignItems: 'center', justifyContent: 'center',
  },
  nextBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 14, borderRadius: 12, marginTop: 8,
  },
  nextBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#000' },
  formContent: { padding: 20, gap: 16, paddingBottom: 40 },
  field: { gap: 6 },
  label: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  input: {
    borderWidth: 1, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
    fontFamily: 'Inter_400Regular', fontSize: 14,
  },
  typeRow: { flexDirection: 'row', gap: 8 },
  typeChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  typeChipText: { fontFamily: 'Inter_500Medium', fontSize: 12 },
  switchRow: { flexDirection: 'row', alignItems: 'center' },
  switchHint: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 2 },
  formActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
  backBtn2: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 14, borderRadius: 12, borderWidth: 1,
  },
  backBtn2Text: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  deploySubmitBtn: {
    flex: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 14, borderRadius: 12,
  },
  deploySubmitText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#000' },
});
