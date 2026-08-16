import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import type { BackgroundJob } from '@/lib/api';

interface Props {
  job: BackgroundJob;
  style?: object;
}

const statusColors: Record<BackgroundJob['status'], string> = {
  QUEUED: '#6B7280',
  RUNNING: '#3B82F6',
  SUCCESS: '#22C55E',
  FAILED: '#EF4444',
  CANCELLED: '#6B7280',
};

const statusIcons: Record<BackgroundJob['status'], string> = {
  QUEUED: 'clock',
  RUNNING: 'loader',
  SUCCESS: 'check-circle',
  FAILED: 'x-circle',
  CANCELLED: 'slash',
};

const statusLabels: Record<BackgroundJob['status'], string> = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  SUCCESS: 'Complete',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

export function JobProgressBar({ job, style }: Props) {
  const colors = useColors();
  const color = statusColors[job.status] ?? '#6B7280';
  const icon = statusIcons[job.status] ?? 'activity';
  const label = statusLabels[job.status] ?? job.status;
  const pct = Math.min(100, Math.max(0, job.progress ?? 0));

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
    >
      <View style={styles.header}>
        <View style={styles.left}>
          <Feather name={icon as any} size={14} color={color} />
          <Text style={[styles.jobType, { color: colors.mutedForeground }]}>
            {job.type.replace(/_/g, ' ')}
          </Text>
        </View>
        <Text style={[styles.statusLabel, { color }]}>{label}</Text>
      </View>

      {/* Progress bar */}
      <View style={[styles.track, { backgroundColor: colors.border }]}>
        <View
          style={[
            styles.fill,
            { width: `${pct}%`, backgroundColor: color },
          ]}
        />
      </View>

      <View style={styles.footer}>
        {job.currentStep ? (
          <Text
            style={[styles.step, { color: colors.mutedForeground }]}
            numberOfLines={1}
          >
            {job.currentStep}
          </Text>
        ) : null}
        <Text style={[styles.pct, { color }]}>{pct}%</Text>
      </View>

      {job.error ? (
        <Text style={[styles.error, { color: colors.red }]} numberOfLines={2}>
          {job.error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  left: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  jobType: { fontFamily: 'Inter_500Medium', fontSize: 12, textTransform: 'capitalize' },
  statusLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: 3 },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  step: { fontFamily: 'Inter_400Regular', fontSize: 11, flex: 1 },
  pct: { fontFamily: 'Inter_700Bold', fontSize: 12 },
  error: { fontFamily: 'Inter_400Regular', fontSize: 11, lineHeight: 16 },
});
