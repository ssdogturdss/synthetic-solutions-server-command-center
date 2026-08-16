import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';

type Status =
  | 'ONLINE'
  | 'OFFLINE'
  | 'PENDING'
  | 'ERROR'
  | 'RUNNING'
  | 'STOPPED'
  | 'CREATING'
  | 'PAUSED'
  | 'CRASHED'
  | 'DELETING'
  | 'UNKNOWN'
  | 'DEPLOYING'
  | 'FAILED'
  | 'BUILDING'
  | 'SUCCESS'
  | string;

interface Props {
  status: Status;
  size?: 'sm' | 'md';
}

function useStatusConfig(status: Status, colors: ReturnType<typeof useColors>) {
  const map: Record<string, { color: string; dot: string; label: string }> = {
    ONLINE:   { color: colors.primary, dot: colors.primary, label: 'Online' },
    RUNNING:  { color: colors.primary, dot: colors.primary, label: 'Running' },
    SUCCESS:  { color: colors.primary, dot: colors.primary, label: 'Success' },
    OFFLINE:  { color: colors.mutedForeground, dot: colors.mutedForeground, label: 'Offline' },
    STOPPED:  { color: colors.mutedForeground, dot: colors.mutedForeground, label: 'Stopped' },
    UNKNOWN:  { color: colors.mutedForeground, dot: colors.mutedForeground, label: 'Unknown' },
    PENDING:  { color: colors.amber, dot: colors.amber, label: 'Pending' },
    CREATING: { color: colors.amber, dot: colors.amber, label: 'Creating' },
    DEPLOYING:{ color: colors.blue, dot: colors.blue, label: 'Deploying' },
    BUILDING: { color: colors.blue, dot: colors.blue, label: 'Building' },
    DELETING: { color: colors.amber, dot: colors.amber, label: 'Deleting' },
    PAUSED:   { color: colors.amber, dot: colors.amber, label: 'Paused' },
    ERROR:    { color: colors.red, dot: colors.red, label: 'Error' },
    CRASHED:  { color: colors.red, dot: colors.red, label: 'Crashed' },
    FAILED:   { color: colors.red, dot: colors.red, label: 'Failed' },
  };
  return map[status] ?? {
    color: colors.mutedForeground,
    dot: colors.mutedForeground,
    label: status,
  };
}

export function StatusBadge({ status, size = 'md' }: Props) {
  const colors = useColors();
  const config = useStatusConfig(status, colors);
  const isAnimated =
    status === 'PENDING' ||
    status === 'CREATING' ||
    status === 'DEPLOYING' ||
    status === 'BUILDING';

  const dotSize = size === 'sm' ? 6 : 8;
  const fontSize = size === 'sm' ? 10 : 11;
  const paddingH = size === 'sm' ? 6 : 8;
  const paddingV = size === 'sm' ? 2 : 3;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: `${config.color}18`,
          borderColor: `${config.color}40`,
          paddingHorizontal: paddingH,
          paddingVertical: paddingV,
        },
      ]}
    >
      <View
        style={[
          styles.dot,
          { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: config.dot },
        ]}
      />
      <Text style={[styles.label, { color: config.color, fontSize }]}>
        {config.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 20,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  dot: {
    flexShrink: 0,
  },
  label: {
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
});
