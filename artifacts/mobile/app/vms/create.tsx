import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, type BackgroundJob } from '@/lib/api';
import { JobProgressBar } from '@/components/JobProgressBar';

const OS_OPTIONS = [
  { label: 'Ubuntu 22.04', os: 'ubuntu', ver: '22.04' },
  { label: 'Ubuntu 20.04', os: 'ubuntu', ver: '20.04' },
  { label: 'Debian 12', os: 'debian', ver: '12' },
  { label: 'CentOS 9', os: 'centos', ver: '9' },
  { label: 'Alpine', os: 'alpine', ver: '3.19' },
  { label: 'Custom', os: '', ver: '' },
];

const CPU_OPTIONS = [1, 2, 4, 8, 16];
const RAM_OPTIONS = [
  { label: '512 MB', value: 512 },
  { label: '1 GB', value: 1024 },
  { label: '2 GB', value: 2048 },
  { label: '4 GB', value: 4096 },
  { label: '8 GB', value: 8192 },
  { label: '16 GB', value: 16384 },
];
const DISK_OPTIONS = [10, 20, 40, 80, 100, 200, 500];

function SelectorRow<T>({
  label,
  options,
  selected,
  onSelect,
  formatLabel,
  colors,
}: {
  label: string;
  options: T[];
  selected: T;
  onSelect: (v: T) => void;
  formatLabel: (v: T) => string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {options.map((opt, i) => {
          const active = opt === selected;
          return (
            <TouchableOpacity
              key={i}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primary : colors.surface,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
              onPress={() => onSelect(opt)}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: active ? colors.primaryForeground : colors.foreground },
                ]}
              >
                {formatLabel(opt)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

export default function CreateVmScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const qc = useQueryClient();

  const [name, setName] = useState('');
  const [osIndex, setOsIndex] = useState(0);
  const [customOs, setCustomOs] = useState('');
  const [customVer, setCustomVer] = useState('');
  const [cpu, setCpu] = useState(2);
  const [ram, setRam] = useState(RAM_OPTIONS[2]); // 2 GB
  const [disk, setDisk] = useState(40);
  const [network, setNetwork] = useState('default');
  const [autostart, setAutostart] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [vmId, setVmId] = useState<number | null>(null);

  const serverId = activeServer?.id ?? 0;

  // Poll the job if we have one
  const { data: job } = useQuery({
    queryKey: ['job', serverId, jobId],
    queryFn: () => api.jobs.get(serverId, jobId!),
    enabled: !!jobId && !!serverId,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      if (s === 'RUNNING' || s === 'QUEUED') return 1500;
      return false;
    },
  });

  // Navigate to VM detail once job succeeds
  useEffect(() => {
    if (job?.status === 'SUCCESS' && vmId) {
      qc.invalidateQueries({ queryKey: ['vms', serverId] });
      // Small delay for visual feedback
      setTimeout(() => router.replace(`/vms/${vmId}` as any), 800);
    }
    if (job?.status === 'FAILED') {
      Alert.alert('VM creation failed', job.error ?? 'Unknown error');
      setJobId(null);
    }
  }, [job?.status, vmId]);

  const createMut = useMutation({
    mutationFn: () => {
      const selectedOs = OS_OPTIONS[osIndex];
      return api.vms.create(serverId, {
        name: name.trim(),
        os: selectedOs.os || customOs || undefined,
        osVersion: selectedOs.ver || customVer || undefined,
        cpuCount: cpu,
        ramMb: ram.value,
        diskGb: disk,
        network,
        autostart,
      });
    },
    onSuccess: (res) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setJobId(res.jobId);
      setVmId(res.vm.id);
    },
    onError: (err: any) => {
      Alert.alert('Failed to create VM', err?.message ?? 'Unknown error');
    },
  });

  const isCreating = !!jobId && job?.status !== 'SUCCESS' && job?.status !== 'FAILED';
  const canSubmit = name.trim().length > 0 && !isCreating;

  const selectedOs = OS_OPTIONS[osIndex];

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['bottom']}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll}>
          {/* Job Progress */}
          {job && <JobProgressBar job={job} style={styles.jobBar} />}

          {/* VM Name */}
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>VM NAME</Text>
            <View
              style={[
                styles.inputWrap,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Feather name="cpu" size={16} color={colors.mutedForeground} />
              <TextInput
                style={[styles.input, { color: colors.foreground }]}
                placeholder="e.g. web-server-01"
                placeholderTextColor={colors.mutedForeground}
                value={name}
                onChangeText={setName}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isCreating}
              />
            </View>
          </View>

          {/* OS Selection */}
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>OPERATING SYSTEM</Text>
            <View style={styles.osGrid}>
              {OS_OPTIONS.map((opt, i) => (
                <TouchableOpacity
                  key={i}
                  style={[
                    styles.osChip,
                    {
                      backgroundColor: osIndex === i ? `${colors.purple}20` : colors.surface,
                      borderColor: osIndex === i ? colors.purple : colors.border,
                    },
                  ]}
                  onPress={() => setOsIndex(i)}
                  activeOpacity={0.7}
                  disabled={isCreating}
                >
                  <Text style={[styles.chipText, { color: osIndex === i ? colors.purple : colors.foreground }]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {selectedOs.os === '' && (
              <View style={{ gap: 8, marginTop: 8 }}>
                <TextInput
                  style={[styles.inputWrap, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.foreground }]}
                  placeholder="OS name (e.g. fedora)"
                  placeholderTextColor={colors.mutedForeground}
                  value={customOs}
                  onChangeText={setCustomOs}
                  editable={!isCreating}
                />
                <TextInput
                  style={[styles.inputWrap, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.foreground }]}
                  placeholder="Version (e.g. 39)"
                  placeholderTextColor={colors.mutedForeground}
                  value={customVer}
                  onChangeText={setCustomVer}
                  editable={!isCreating}
                />
              </View>
            )}
          </View>

          {/* CPU */}
          <SelectorRow
            label="CPU CORES"
            options={CPU_OPTIONS}
            selected={cpu}
            onSelect={setCpu}
            formatLabel={(v) => `${v} vCPU`}
            colors={colors}
          />

          {/* RAM */}
          <SelectorRow
            label="RAM"
            options={RAM_OPTIONS}
            selected={ram}
            onSelect={setRam}
            formatLabel={(v) => v.label}
            colors={colors}
          />

          {/* Disk */}
          <SelectorRow
            label="DISK (GB)"
            options={DISK_OPTIONS}
            selected={disk}
            onSelect={setDisk}
            formatLabel={(v) => `${v} GB`}
            colors={colors}
          />

          {/* Network */}
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>NETWORK BRIDGE</Text>
            <View
              style={[
                styles.inputWrap,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Feather name="wifi" size={16} color={colors.mutedForeground} />
              <TextInput
                style={[styles.input, { color: colors.foreground }]}
                placeholder="default"
                placeholderTextColor={colors.mutedForeground}
                value={network}
                onChangeText={setNetwork}
                autoCapitalize="none"
                editable={!isCreating}
              />
            </View>
          </View>

          {/* Autostart toggle */}
          <View
            style={[
              styles.toggleRow,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View>
              <Text style={[styles.toggleLabel, { color: colors.foreground }]}>Autostart</Text>
              <Text style={[styles.toggleDesc, { color: colors.mutedForeground }]}>
                Start VM automatically when server boots
              </Text>
            </View>
            <Switch
              value={autostart}
              onValueChange={setAutostart}
              trackColor={{ false: colors.border, true: `${colors.primary}60` }}
              thumbColor={autostart ? colors.primary : colors.mutedForeground}
              disabled={isCreating}
            />
          </View>

          {/* Submit */}
          <TouchableOpacity
            style={[
              styles.submitBtn,
              {
                backgroundColor: canSubmit ? colors.primary : colors.surface,
                borderColor: canSubmit ? colors.primary : colors.border,
              },
            ]}
            onPress={() => createMut.mutate()}
            disabled={!canSubmit}
            activeOpacity={0.8}
          >
            {isCreating ? (
              <>
                <Feather name="loader" size={18} color={colors.mutedForeground} />
                <Text style={[styles.submitText, { color: colors.mutedForeground }]}>Creating VM…</Text>
              </>
            ) : (
              <>
                <Feather name="plus-circle" size={18} color={canSubmit ? colors.primaryForeground : colors.mutedForeground} />
                <Text style={[styles.submitText, { color: canSubmit ? colors.primaryForeground : colors.mutedForeground }]}>
                  Create VM
                </Text>
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 20, paddingBottom: 60 },
  jobBar: { marginBottom: 4 },
  fieldGroup: { gap: 8 },
  fieldLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 11, letterSpacing: 1 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 48,
  },
  input: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 15 },
  osGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  osChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  chipRow: { gap: 8, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  chipText: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
  },
  toggleLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 15, marginBottom: 2 },
  toggleDesc: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  submitBtn: {
    height: 54,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 8,
  },
  submitText: { fontFamily: 'Inter_700Bold', fontSize: 16 },
});
