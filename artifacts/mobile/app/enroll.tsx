import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, Server } from '@/lib/api';
import { scanSubnet, isWifiConnected, type DiscoveredServer } from '@/lib/networkScan';
import { startMdnsDiscovery } from '@/lib/mdnsDiscovery';
import { mergeDiscoveredServers, upsertMdnsServer, removeMdnsServer } from '@/lib/discoveryMerge';
import { resolvePrefilledName, resolvePrefilledEndpoint, SCAN_RESET_STATE } from '@/lib/enrollHelpers';

type Step = 'form' | 'creating' | 'code' | 'waiting' | 'success';

export default function EnrollScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setActiveServer } = useServer();

  const params = useLocalSearchParams<{ host?: string; port?: string; scheme?: string; name?: string }>();
  const [step, setStep] = useState<Step>('form');

  // Form state — seeded from URL params when navigating from the Servers tab discovery panel
  const [name, setName] = useState(params.name ?? '');
  const [host, setHost] = useState(params.host ?? '');
  const [port, setPort] = useState(params.port ?? '7777');
  const [scheme, setScheme] = useState<'https' | 'http'>(params.scheme === 'http' ? 'http' : 'https');
  const [formError, setFormError] = useState<string | null>(null);

  // Enrollment state
  const [createdServer, setCreatedServer] = useState<Server | null>(null);
  const [enrollmentCode, setEnrollmentCode] = useState('');
  const [enrollExpiry, setEnrollExpiry] = useState<Date | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  // Network scan state
  const [scanState, setScanState] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [scanProgress, setScanProgress] = useState({ checked: 0, total: 254 });
  const [discovered, setDiscovered] = useState<DiscoveredServer[]>([]);
  const [mdnsDiscovered, setMdnsDiscovered] = useState<DiscoveredServer[]>([]);
  const [hasWifi, setHasWifi] = useState(true);
  const cancelRef = useRef({ cancelled: false });
  const mdnsCleanupRef = useRef<(() => void) | null>(null);

  // Polling
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelRef.current.cancelled = true;
      mdnsCleanupRef.current?.();
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Auto-start mDNS + subnet scan on mount
  useEffect(() => {
    // mDNS: results appear in < 1 second on development builds; no-op on Expo Go.
    mdnsCleanupRef.current = startMdnsDiscovery(
      (server) => {
        setMdnsDiscovered((prev) => {
          const { list, isNew } = upsertMdnsServer(prev, server);
          if (isNew) {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          }
          return list;
        });
      },
      (ip) => {
        // Remove from both sources so the card disappears regardless of whether
        // the server was found via mDNS, subnet scan, or both.
        setMdnsDiscovered((prev) => removeMdnsServer(prev, ip).list);
        setDiscovered((prev) => removeMdnsServer(prev, ip).list);
      },
    );
    // Subnet scan: slower fallback (up to ~30 s) for networks that block mDNS.
    startScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startScan = useCallback(async () => {
    // Cancel any in-flight scan and create a fresh, per-scan token.
    // We keep a local reference (myToken) for the lifetime of this invocation.
    // Checking myToken (not cancelRef.current) at the end ensures a newer
    // rescan can never mark this scan's state as 'done'.
    cancelRef.current.cancelled = true;
    const myToken = { cancelled: false };
    cancelRef.current = myToken;

    // Restart mDNS browser on rescan (no-op on Expo Go / web).
    mdnsCleanupRef.current?.();
    setMdnsDiscovered([]);
    mdnsCleanupRef.current = startMdnsDiscovery(
      (server) => {
        setMdnsDiscovered((prev) => {
          const { list, isNew } = upsertMdnsServer(prev, server);
          if (isNew) {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          }
          return list;
        });
      },
      (ip) => {
        // Remove from both sources so the card disappears regardless of whether
        // the server was found via mDNS, subnet scan, or both.
        setMdnsDiscovered((prev) => removeMdnsServer(prev, ip).list);
        setDiscovered((prev) => removeMdnsServer(prev, ip).list);
      },
    );

    // Reset discovery state only — form fields (host/port/scheme/name) are
    // intentionally NOT reset here so that values the user selected from a
    // card or typed manually survive the rescan cycle.  The pure model of
    // this contract lives in applyRescan / SCAN_RESET_STATE (enrollHelpers.ts)
    // and is regression-tested in enroll.rescan.test.ts.
    setDiscovered([]);
    setScanProgress({ checked: 0, total: 254 });
    setScanState('scanning');

    // Gate 1: WiFi only. getNetworkStateAsync().type must be WIFI + connected.
    // Cellular, unknown, and web states are rejected so we never scan a
    // carrier-assigned /24 or issue probes to public addresses.
    const onWifi = await isWifiConnected();
    if (!onWifi) {
      if (!myToken.cancelled) {
        setHasWifi(false);
        setScanState('done');
      }
      return;
    }
    setHasWifi(true);

    // Gate 2: private IP validation is enforced inside scanSubnet → getLocalIp().
    // If the IP is public (e.g. Ethernet with a public IP), scanSubnet returns
    // an empty result set without probing any hosts.
    await scanSubnet(
      (checked, total) => {
        if (!myToken.cancelled) setScanProgress({ checked, total });
      },
      (server) => {
        if (!myToken.cancelled) {
          setDiscovered((prev) => [...prev, server]);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
      },
      myToken,
    );

    // Only update UI state if this scan is still the active one
    if (!myToken.cancelled) {
      setScanState('done');
    }
  }, []);

  const handleSelectServer = useCallback((server: DiscoveredServer) => {
    if (server.management) {
      // Management metadata present — pre-fill with the reachable endpoint.
      // resolvePrefilledEndpoint always returns the advertised value regardless
      // of what the user has typed — management metadata is authoritative for
      // the routable endpoint (host/port/scheme).  This is intentionally
      // different from the name guard (resolvePrefilledName), which never
      // overwrites user-typed content.  See enrollHelpers.ts for the full
      // design rationale.
      const mgmt = server.management;
      setScheme((prev) =>
        resolvePrefilledEndpoint(prev, mgmt.scheme === 'http' ? 'http' : 'https') as 'http' | 'https',
      );
      setHost((prev) => resolvePrefilledEndpoint(prev, mgmt.host));
      setPort((prev) => resolvePrefilledEndpoint(prev, String(mgmt.port)));
    }
    // Pre-fill the name from the mDNS advertisement when available so the
    // user doesn't have to type it.  Applies to all servers (with or without
    // management metadata) — only sets the field when it is still empty so we
    // never clobber something the user has already typed.
    if (server.displayName) {
      setName((prev) => resolvePrefilledName(prev, server.displayName));
    }
    Haptics.selectionAsync().catch(() => {});
    // Note: when management metadata is absent we do NOT pre-fill host/port —
    // the discovered LAN IP is not routable from the cloud API server, so
    // auto-filling it would create a broken server record.
  }, []);

  const handleCreate = async () => {
    if (!name.trim()) { setFormError('Server name is required.'); return; }
    if (!host.trim()) { setFormError('Host or IP address is required.'); return; }
    const portNum = parseInt(port, 10);
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      setFormError('Port must be between 1 and 65535.');
      return;
    }
    setFormError(null);
    setApiError(null);
    setStep('creating');
    // Cancel any ongoing scan
    cancelRef.current.cancelled = true;
    try {
      const res = await api.servers.create({
        name: name.trim(),
        host: host.trim(),
        port: portNum,
        scheme,
      });
      setCreatedServer(res.server);
      setEnrollmentCode(res.enrollmentCode);
      setEnrollExpiry(new Date(res.expiresAt));
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStep('code');
      queryClient.invalidateQueries({ queryKey: ['servers'] });
    } catch (e: unknown) {
      setApiError(e instanceof Error ? e.message : 'Failed to create server.');
      setStep('form');
    }
  };

  const startPolling = () => {
    setStep('waiting');
    if (!createdServer) return;

    pollRef.current = setInterval(async () => {
      try {
        const server = await api.servers.get(createdServer.id);
        if (server.status === 'ONLINE') {
          if (pollRef.current) clearInterval(pollRef.current);
          setCreatedServer(server);
          setActiveServer(server);
          queryClient.invalidateQueries({ queryKey: ['servers'] });
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setStep('success');
        }
      } catch {}
    }, 5000);

    // Stop polling after 10 minutes
    setTimeout(() => {
      if (pollRef.current) clearInterval(pollRef.current);
    }, 600_000);
  };

  const handleDone = () => {
    router.replace('/(tabs)');
  };

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const progressPct = scanProgress.total > 0
    ? scanProgress.checked / scanProgress.total
    : 0;

  // Merge mDNS results (shown first, appear instantly) with subnet results
  // (slower fallback).  Deduplicate by IP — mDNS entry takes precedence.
  const mdnsIpSet = new Set(mdnsDiscovered.map((s) => s.ip));
  const allDiscovered = mergeDiscoveredServers(mdnsDiscovered, discovered);

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 },
        ]}
      >
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="x" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>Add Server</Text>
        <View style={{ width: 22 }} />
      </View>

      {/* Step indicators */}
      <StepBar step={step} colors={colors} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 40 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* ── Step 1: Form ───────────────────────────────────────────── */}
        {(step === 'form' || step === 'creating') && (
          <View style={styles.stepContent}>
            <StepTitle
              icon="server"
              title="Server details"
              subtitle="Enter the connection info for your Ubuntu server."
              colors={colors}
            />

            {(formError || apiError) ? (
              <ErrorBox message={formError ?? apiError ?? ''} colors={colors} />
            ) : null}

            {/* ── Network Scan Section ───────────────────────────────── */}
            {hasWifi && (
              <View style={[styles.scanCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                {/* Header row */}
                <View style={styles.scanHeader}>
                  <View style={styles.scanTitleRow}>
                    <Feather name="wifi" size={15} color={colors.primary} />
                    <Text style={[styles.scanTitle, { color: colors.foreground }]}>
                      Nearby Servers
                    </Text>
                  </View>
                  {scanState !== 'scanning' && (
                    <TouchableOpacity
                      onPress={startScan}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      style={[styles.rescanBtn, { borderColor: colors.border }]}
                    >
                      <Feather name="refresh-cw" size={12} color={colors.mutedForeground} />
                      <Text style={[styles.rescanText, { color: colors.mutedForeground }]}>
                        Rescan
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* Progress bar while scanning (subnet probe) */}
                {scanState === 'scanning' && (
                  <View style={styles.scanProgressWrap}>
                    <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                      <View
                        style={[
                          styles.progressFill,
                          { backgroundColor: colors.primary, width: `${Math.round(progressPct * 100)}%` },
                        ]}
                      />
                    </View>
                    <Text style={[styles.scanProgressText, { color: colors.mutedForeground }]}>
                      {allDiscovered.length > 0
                        ? `Found ${allDiscovered.length} · scanning subnet ${scanProgress.checked}/${scanProgress.total}`
                        : `Scanning… ${scanProgress.checked}/${scanProgress.total}`}
                    </Text>
                  </View>
                )}

                {/* Discovered servers — mDNS results first, then subnet-only results */}
                {allDiscovered.length > 0 && (
                  <View style={styles.discoveredList}>
                    {allDiscovered.map((s) => {
                    // Cards with management metadata are tappable and pre-fill the form.
                    // Cards without management info are identification-only: they confirm
                    // an agent is running on the LAN but the cloud API server cannot reach
                    // a raw LAN IP, so we never auto-fill from them.
                    const hasMgmt = !!s.management;
                    const isSelected = hasMgmt && host === s.management!.host;
                    const viaMdns = mdnsIpSet.has(s.ip);

                    if (hasMgmt) {
                      return (
                        <TouchableOpacity
                          key={s.ip}
                          style={[
                            styles.discoveredCard,
                            {
                              backgroundColor: isSelected
                                ? `${colors.primary}18`
                                : colors.background,
                              borderColor: isSelected ? colors.primary : colors.border,
                            },
                          ]}
                          onPress={() => handleSelectServer(s)}
                          activeOpacity={0.75}
                        >
                          <View style={[styles.discoveredIcon, { backgroundColor: `${colors.primary}20` }]}>
                            <Feather name="server" size={14} color={colors.primary} />
                          </View>
                          <View style={styles.discoveredInfo}>
                            {s.displayName ? (
                              <Text style={[styles.discoveredName, { color: colors.foreground }]}>
                                {s.displayName}
                              </Text>
                            ) : null}
                            <Text
                              style={[
                                s.displayName ? styles.discoveredHost : styles.discoveredIp,
                                { color: s.displayName ? colors.mutedForeground : colors.foreground },
                              ]}
                            >
                              {s.management!.host}
                            </Text>
                            <Text style={[styles.discoveredLabel, { color: colors.mutedForeground }]}>
                              {`${s.management!.scheme}://  ·  port ${s.management!.port}`}
                              {viaMdns ? '  ·  ⚡ mDNS' : ''}
                            </Text>
                          </View>
                          {isSelected ? (
                            <Feather name="check-circle" size={16} color={colors.primary} />
                          ) : (
                            <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
                          )}
                        </TouchableOpacity>
                      );
                    }

                    // Identification-only card — no host/port auto-fill (LAN IP is not
                    // routable from the cloud API server), but tappable when a displayName
                    // is available so the user can pre-fill just the name field.
                    const hasName = !!s.displayName;
                    const isNameSelected = hasName && name === s.displayName;
                    const CardWrapper = hasName ? TouchableOpacity : View;
                    const cardWrapperProps = hasName
                      ? { onPress: () => handleSelectServer(s), activeOpacity: 0.75 as number }
                      : {};
                    return (
                      <CardWrapper
                        key={s.ip}
                        style={[
                          styles.discoveredCard,
                          {
                            backgroundColor: isNameSelected ? `${colors.primary}10` : colors.background,
                            borderColor: isNameSelected ? colors.primary : colors.border,
                            opacity: hasName ? 1 : 0.75,
                          },
                        ]}
                        {...cardWrapperProps}
                      >
                        <View style={[styles.discoveredIcon, { backgroundColor: `${colors.border}` }]}>
                          <Feather name="info" size={14} color={colors.mutedForeground} />
                        </View>
                        <View style={styles.discoveredInfo}>
                          <Text style={[styles.discoveredIp, { color: colors.foreground }]}>
                            {s.displayName ?? s.ip}
                          </Text>
                          <Text style={[styles.discoveredLabel, { color: colors.mutedForeground }]}>
                            {s.ip}
                            {hasName ? ' · tap to use name' : ' · Agent confirmed · enter public hostname above'}
                            {viaMdns ? '  ·  ⚡ mDNS' : ''}
                          </Text>
                        </View>
                        {hasName && (
                          isNameSelected
                            ? <Feather name="check-circle" size={16} color={colors.primary} />
                            : <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
                        )}
                      </CardWrapper>
                    );
                  })}
                  </View>
                )}

                {/* No-results state (only after subnet scan finishes and mDNS found nothing) */}
                {scanState === 'done' && allDiscovered.length === 0 && (
                  <View style={styles.noResults}>
                    <Feather name="search" size={18} color={colors.mutedForeground} />
                    <Text style={[styles.noResultsText, { color: colors.mutedForeground }]}>
                      Nothing found — enter details manually
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* ── Manual form fields ───────────────────────────────── */}
            <Field label="Server name" colors={colors}>
              <InputRow icon="tag" colors={colors}>
                <TextInput
                  style={[styles.input, { color: colors.foreground }]}
                  placeholder="e.g. Production Server"
                  placeholderTextColor={colors.mutedForeground}
                  value={name}
                  onChangeText={setName}
                  returnKeyType="next"
                />
              </InputRow>
            </Field>

            <Field label="Host / IP address" colors={colors}>
              <InputRow icon="wifi" colors={colors}>
                <TextInput
                  style={[styles.input, { color: colors.foreground }]}
                  placeholder="192.168.1.100 or server.example.com"
                  placeholderTextColor={colors.mutedForeground}
                  value={host}
                  onChangeText={setHost}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="next"
                />
              </InputRow>
            </Field>

            <Field label="Agent port" colors={colors}>
              <InputRow icon="radio" colors={colors}>
                <TextInput
                  style={[styles.input, { color: colors.foreground }]}
                  placeholder="7777"
                  placeholderTextColor={colors.mutedForeground}
                  value={port}
                  onChangeText={setPort}
                  keyboardType="number-pad"
                  returnKeyType="done"
                />
              </InputRow>
            </Field>

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                { backgroundColor: colors.primary, opacity: step === 'creating' ? 0.7 : 1 },
              ]}
              onPress={handleCreate}
              disabled={step === 'creating'}
              activeOpacity={0.85}
            >
              {step === 'creating' ? (
                <ActivityIndicator color={colors.primaryForeground} size="small" />
              ) : (
                <>
                  <Feather name="plus" size={16} color={colors.primaryForeground} />
                  <Text style={[styles.primaryBtnText, { color: colors.primaryForeground }]}>
                    Add Server
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* ── Step 2: Show enrollment code ───────────────────────────── */}
        {step === 'code' && (
          <View style={styles.stepContent}>
            <StepTitle
              icon="key"
              title="Enrollment code"
              subtitle="Install the Synthetic Solutions agent on your Ubuntu server and use this code to connect it."
              colors={colors}
            />

            {/* Code display */}
            <View style={[styles.codeCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.codeLabel, { color: colors.mutedForeground }]}>
                Your enrollment code
              </Text>
              <Text style={[styles.code, { color: colors.primary }]}>
                {enrollmentCode}
              </Text>
              {enrollExpiry && (
                <Text style={[styles.codeExpiry, { color: colors.mutedForeground }]}>
                  Expires at {enrollExpiry.toLocaleTimeString()}
                </Text>
              )}
            </View>

            {/* Instructions */}
            <View style={[styles.instructionsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.instructionsTitle, { color: colors.foreground }]}>
                Run on your Ubuntu server:
              </Text>
              <View style={[styles.commandBlock, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <Text style={[styles.command, { color: colors.primary }]} selectable>
                  {`curl -sSL https://synthetic.solutions/install.sh | sudo bash`}
                </Text>
              </View>
              <View style={[styles.commandBlock, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <Text style={[styles.command, { color: colors.primary }]} selectable>
                  {`sudo synthetic-agent enroll \\\n  --code=${enrollmentCode} \\\n  --api=https://${process.env.EXPO_PUBLIC_DOMAIN ?? 'YOUR_API_URL'}`}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={startPolling}
              activeOpacity={0.85}
            >
              <Feather name="refresh-cw" size={16} color={colors.primaryForeground} />
              <Text style={[styles.primaryBtnText, { color: colors.primaryForeground }]}>
                I ran the command — check connection
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── Step 3: Waiting ─────────────────────────────────────────── */}
        {step === 'waiting' && (
          <View style={[styles.stepContent, styles.centered]}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.waitingTitle, { color: colors.foreground }]}>
              Waiting for agent…
            </Text>
            <Text style={[styles.waitingDesc, { color: colors.mutedForeground }]}>
              Checking every 5 seconds. This can take up to a minute after the
              agent command completes.
            </Text>
            <View style={[styles.waitingServer, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Feather name="server" size={16} color={colors.mutedForeground} />
              <Text style={[styles.waitingServerText, { color: colors.mutedForeground }]}>
                {host}:{port}
              </Text>
            </View>
          </View>
        )}

        {/* ── Step 4: Success ─────────────────────────────────────────── */}
        {step === 'success' && (
          <View style={[styles.stepContent, styles.centered]}>
            <View style={[styles.successIcon, { backgroundColor: `${colors.primary}20`, borderColor: `${colors.primary}40` }]}>
              <Feather name="check-circle" size={44} color={colors.primary} />
            </View>
            <Text style={[styles.successTitle, { color: colors.foreground }]}>
              Server connected!
            </Text>
            <Text style={[styles.successDesc, { color: colors.mutedForeground }]}>
              <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold' }}>
                {createdServer?.name}
              </Text>{' '}
              is online and ready to manage.
            </Text>
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={handleDone}
              activeOpacity={0.85}
            >
              <Text style={[styles.primaryBtnText, { color: colors.primaryForeground }]}>
                Go to Dashboard
              </Text>
              <Feather name="arrow-right" size={16} color={colors.primaryForeground} />
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

const STEPS: Step[] = ['form', 'code', 'waiting', 'success'];

function StepBar({ step, colors }: { step: Step; colors: ReturnType<typeof useColors> }) {
  const stepIndex = step === 'creating' ? 0 : STEPS.indexOf(step);
  return (
    <View style={stepBarStyles.container}>
      {STEPS.map((s, i) => (
        <View
          key={s}
          style={[
            stepBarStyles.dot,
            {
              backgroundColor: i <= stepIndex ? colors.primary : colors.border,
              width: i === stepIndex ? 20 : 8,
            },
          ]}
        />
      ))}
    </View>
  );
}

const stepBarStyles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 14 },
  dot: { height: 8, borderRadius: 4 },
});

function StepTitle({ icon, title, subtitle, colors }: {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  subtitle: string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={styles.stepTitleWrap}>
      <View style={[styles.stepIcon, { backgroundColor: `${colors.primary}18`, borderColor: `${colors.primary}35` }]}>
        <Feather name={icon} size={24} color={colors.primary} />
      </View>
      <Text style={[styles.stepTitle, { color: colors.foreground }]}>{title}</Text>
      <Text style={[styles.stepSubtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
    </View>
  );
}

function ErrorBox({ message, colors }: { message: string; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.errorBox, { backgroundColor: `${colors.red}18`, borderColor: `${colors.red}40` }]}>
      <Feather name="alert-circle" size={14} color={colors.red} />
      <Text style={[styles.errorText, { color: colors.red }]}>{message}</Text>
    </View>
  );
}

function Field({ label, children, colors }: { label: string; children: React.ReactNode; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>{label}</Text>
      {children}
    </View>
  );
}

function InputRow({ icon, children, colors }: { icon: keyof typeof Feather.glyphMap; children: React.ReactNode; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={[styles.inputWrap, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Feather name={icon} size={16} color={colors.mutedForeground} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 17, letterSpacing: -0.3 },
  scroll: { padding: 20 },
  stepContent: { gap: 16 },
  centered: { alignItems: 'center', paddingVertical: 40 },

  stepTitleWrap: { alignItems: 'center', gap: 10, marginBottom: 8 },
  stepIcon: { width: 64, height: 64, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepTitle: { fontFamily: 'Inter_700Bold', fontSize: 20, letterSpacing: -0.3, textAlign: 'center' },
  stepSubtitle: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center', lineHeight: 20 },

  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 13, flex: 1 },

  field: { gap: 6 },
  fieldLabel: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.8 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12 },
  input: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 15, padding: 0 },

  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 50, borderRadius: 12, marginTop: 4 },
  primaryBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },

  // Scan card
  scanCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 12 },
  scanHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  scanTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  scanTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  rescanBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  rescanText: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  scanProgressWrap: { gap: 6 },
  progressTrack: { height: 3, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 3, borderRadius: 2 },
  scanProgressText: { fontFamily: 'Inter_400Regular', fontSize: 12 },

  // Discovered servers
  discoveredList: { gap: 8 },
  discoveredCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 10, borderWidth: 1, padding: 12 },
  discoveredIcon: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  discoveredInfo: { flex: 1 },
  discoveredName: { fontFamily: 'Inter_700Bold', fontSize: 14, marginBottom: 1 },
  discoveredIp: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  discoveredHost: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },
  discoveredLabel: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },

  // No-results
  noResults: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  noResultsText: { fontFamily: 'Inter_400Regular', fontSize: 13, fontStyle: 'italic' },

  // Code step
  codeCard: { borderRadius: 14, borderWidth: 1, padding: 24, alignItems: 'center', gap: 8 },
  codeLabel: { fontFamily: 'Inter_400Regular', fontSize: 12, textTransform: 'uppercase', letterSpacing: 1 },
  code: { fontFamily: 'Inter_700Bold', fontSize: 40, letterSpacing: 12 },
  codeExpiry: { fontFamily: 'Inter_400Regular', fontSize: 12 },

  instructionsCard: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 12 },
  instructionsTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  commandBlock: { borderRadius: 8, borderWidth: 1, padding: 12 },
  command: { fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18 },

  waitingTitle: { fontFamily: 'Inter_700Bold', fontSize: 20, letterSpacing: -0.3, marginTop: 16, textAlign: 'center' },
  waitingDesc: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center', lineHeight: 20, maxWidth: 280 },
  waitingServer: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10, marginTop: 8 },
  waitingServerText: { fontFamily: 'Inter_400Regular', fontSize: 13 },

  successIcon: { width: 90, height: 90, borderRadius: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  successTitle: { fontFamily: 'Inter_700Bold', fontSize: 24, letterSpacing: -0.5, textAlign: 'center' },
  successDesc: { fontFamily: 'Inter_400Regular', fontSize: 15, textAlign: 'center', lineHeight: 22, maxWidth: 280 },
});
