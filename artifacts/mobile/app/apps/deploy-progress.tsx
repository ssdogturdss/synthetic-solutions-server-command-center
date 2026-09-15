/**
 * Live deployment progress screen.
 *
 * Listens to WebSocket job_progress events for the current job.
 * Polls the job status every 3s as a fallback.
 * Shows step-by-step progress with a status bar.
 */

import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as SecureStore from '@/lib/secureStorage';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api } from '@/lib/api';

const DEPLOY_STEPS = [
  { label: 'Queued', minProgress: 0 },
  { label: 'Connecting to server', minProgress: 10 },
  { label: 'Building application', minProgress: 20 },
  { label: 'Starting container', minProgress: 70 },
  { label: 'Configuring proxy', minProgress: 80 },
  { label: 'Health check', minProgress: 90 },
  { label: 'Complete', minProgress: 100 },
];

function getActiveStep(progress: number, currentStep: string | null): number {
  if (currentStep) {
    const idx = DEPLOY_STEPS.findIndex((s) => s.label.toLowerCase().includes(currentStep.toLowerCase().slice(0, 8)));
    if (idx >= 0) return idx;
  }
  let idx = 0;
  for (let i = 0; i < DEPLOY_STEPS.length; i++) {
    if (progress >= DEPLOY_STEPS[i]!.minProgress) idx = i;
  }
  return idx;
}

export default function DeployProgressScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const params = useLocalSearchParams<{ jobId: string; appId: string; appName: string }>();

  const jobId = parseInt(params.jobId ?? '0', 10);
  const appId = parseInt(params.appId ?? '0', 10);
  const appName = params.appName ?? 'Application';
  const sid = activeServer?.id ?? 0;

  const [wsProgress, setWsProgress] = useState<number | null>(null);
  const [wsStep, setWsStep] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Poll job status every 3s
  // React Query v5: refetchInterval callback receives the Query object
  const { data: job } = useQuery({
    queryKey: ['job', sid, jobId],
    queryFn: () => api.jobs.get(sid, jobId),
    enabled: !!jobId && !!activeServer,
    refetchInterval: (query) => {
      const d = query.state.data as typeof job;
      if (d?.status === 'SUCCESS' || d?.status === 'FAILED') return false;
      return 3000;
    },
  });

  // Connect to WS for live progress events
  useEffect(() => {
    if (!activeServer) return;
    let ws: WebSocket | null = null;

    const connect = async () => {
      const token = await SecureStore.getItemAsync('ss_access_token');
      if (!token) return;
      const domain = process.env.EXPO_PUBLIC_DOMAIN ?? 'localhost';
      const proto = domain.startsWith('localhost') ? 'ws' : 'wss';
      ws = new WebSocket(`${proto}://${domain}/api/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', token, serverId: sid }));
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data as string) as Record<string, unknown>;
          if ((msg['type'] === 'job_progress' || msg['type'] === 'job_started') && msg['dbJobId'] === jobId) {
            setWsProgress(msg['progress'] as number);
            setWsStep(msg['currentStep'] as string | null ?? null);
          }
          if (msg['type'] === 'job_completed' && msg['dbJobId'] === jobId) {
            setWsProgress(100);
          }
        } catch {}
      };
    };

    void connect();
    return () => { wsRef.current?.close(); };
  }, [activeServer?.id, sid, jobId]);

  const progress = wsProgress ?? job?.progress ?? 0;
  const currentStep = wsStep ?? job?.currentStep ?? null;
  const status = job?.status ?? 'QUEUED';
  const isFailed = status === 'FAILED';
  const isSuccess = status === 'SUCCESS' || progress >= 100;
  const isActive = !isFailed && !isSuccess;

  const activeStepIdx = getActiveStep(progress, currentStep);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Deploying</Text>
        {(isSuccess || isFailed) && (
          <TouchableOpacity onPress={() => router.replace('/apps')} style={styles.doneBtn}>
            <Text style={[styles.doneBtnText, { color: colors.primary }]}>Done</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* App card */}
        <View style={[styles.appCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.appIcon, { backgroundColor: `${colors.blue}18` }]}>
            <Feather name="package" size={24} color={colors.blue} />
          </View>
          <View>
            <Text style={[styles.appName, { color: colors.foreground }]}>{appName}</Text>
            <Text style={[styles.appSub, { color: colors.mutedForeground }]}>
              {isSuccess ? 'Deployment successful' : isFailed ? 'Deployment failed' : 'Deploying…'}
            </Text>
          </View>
          {isActive && <ActivityIndicator size="small" color={colors.primary} style={{ marginLeft: 'auto' }} />}
          {isSuccess && <Feather name="check-circle" size={24} color={colors.green} style={{ marginLeft: 'auto' }} />}
          {isFailed && <Feather name="alert-circle" size={24} color={colors.red} style={{ marginLeft: 'auto' }} />}
        </View>

        {/* Progress bar */}
        <View style={styles.progressSection}>
          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${progress}%`,
                  backgroundColor: isFailed ? colors.red : isSuccess ? colors.green : colors.primary,
                },
              ]}
            />
          </View>
          <Text style={[styles.progressLabel, { color: colors.mutedForeground }]}>
            {progress}%
          </Text>
        </View>

        {/* Step list */}
        <View style={[styles.stepsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {DEPLOY_STEPS.map((step, idx) => {
            const isDone = idx < activeStepIdx || isSuccess;
            const isCurrentStep = idx === activeStepIdx && isActive;
            const isFutureStep = idx > activeStepIdx && !isSuccess;

            return (
              <View key={step.label} style={[styles.stepRow, idx < DEPLOY_STEPS.length - 1 && { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }]}>
                <View style={[
                  styles.stepDot,
                  {
                    backgroundColor: isDone || isSuccess
                      ? colors.green
                      : isCurrentStep
                        ? isFailed && idx === activeStepIdx ? colors.red : colors.primary
                        : colors.border,
                  },
                ]}>
                  {isDone || (isSuccess && idx < DEPLOY_STEPS.length - 1)
                    ? <Feather name="check" size={10} color="#fff" />
                    : isCurrentStep && isActive
                      ? <ActivityIndicator size="small" color="#fff" />
                      : null}
                </View>
                <Text style={[
                  styles.stepLabel,
                  {
                    color: isDone || isSuccess ? colors.foreground
                      : isCurrentStep ? colors.foreground
                        : colors.mutedForeground,
                    fontFamily: isCurrentStep ? 'Inter_600SemiBold' : 'Inter_400Regular',
                  },
                ]}>
                  {step.label}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Error message */}
        {isFailed && job?.error && (
          <View style={[styles.errorCard, { backgroundColor: `${colors.red}12`, borderColor: `${colors.red}30` }]}>
            <Feather name="alert-triangle" size={16} color={colors.red} />
            <Text style={[styles.errorText, { color: colors.red }]}>{job.error}</Text>
          </View>
        )}

        {/* Success actions */}
        {isSuccess && (
          <View style={styles.successActions}>
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: colors.primary }]}
              onPress={() => router.replace(`/apps/${appId}`)}
            >
              <Feather name="external-link" size={16} color="#000" />
              <Text style={styles.actionBtnText}>View App</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Failed actions */}
        {isFailed && (
          <View style={styles.successActions}>
            <TouchableOpacity
              style={[styles.actionBtn, { borderColor: colors.border, borderWidth: 1 }]}
              onPress={() => router.replace('/apps')}
            >
              <Text style={{ fontFamily: 'Inter_600SemiBold', color: colors.foreground }}>Back to Apps</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1,
  },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 20 },
  doneBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  doneBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  content: { padding: 20, gap: 16 },
  appCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    borderRadius: 16, borderWidth: 1, padding: 16,
  },
  appIcon: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  appName: { fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  appSub: { fontFamily: 'Inter_400Regular', fontSize: 13, marginTop: 2 },
  progressSection: { gap: 8 },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4 },
  progressLabel: { fontFamily: 'Inter_400Regular', fontSize: 12, textAlign: 'right' },
  stepsCard: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  stepRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 12,
  },
  stepDot: {
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
  },
  stepLabel: { fontSize: 14, flex: 1 },
  errorCard: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    borderRadius: 12, borderWidth: 1, padding: 14,
  },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 13, flex: 1, lineHeight: 18 },
  successActions: { gap: 10 },
  actionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 14, borderRadius: 12,
  },
  actionBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#000' },
});
