import React, { useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActivityIndicator,
  Alert,
  Linking,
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
import { useQuery, useInfiniteQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, GitHubRepo, GitHubBranch, GitHubStatus, Server } from '@/lib/api';

WebBrowser.maybeCompleteAuthSession();

export default function GitHubScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { activeServer, setActiveServer } = useServer();
  const queryClient = useQueryClient();
  const [patToken, setPatToken] = useState('');
  const [showPat, setShowPat] = useState(false);
  const [showDeploy, setShowDeploy] = useState<GitHubRepo | null>(null);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [selectedServer, setSelectedServer] = useState<Server | null>(null);
  const [selectedDeploymentType, setSelectedDeploymentType] = useState<string>('docker');
  const [internalPort, setInternalPort] = useState('3000');
  const [lastDeploymentType, setLastDeploymentType] = useState<string>('docker');
  const [lastInternalPort, setLastInternalPort] = useState<string>('3000');
  const [repoSearch, setRepoSearch] = useState('');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  useEffect(() => {
    AsyncStorage.multiGet(['lastDeploymentType', 'lastInternalPort']).then((pairs) => {
      const type = pairs[0][1];
      const port = pairs[1][1];
      if (type) {
        setLastDeploymentType(type);
        setSelectedDeploymentType(type);
      }
      if (port) {
        setLastInternalPort(port);
        setInternalPort(port);
      }
    });
  }, []);

  const DEPLOYMENT_TYPES = [
    { value: 'docker', label: 'Docker' },
    { value: 'nodejs', label: 'Node.js' },
    { value: 'python', label: 'Python' },
    { value: 'static', label: 'Static' },
    { value: 'nextjs', label: 'Next.js' },
    { value: 'react', label: 'React' },
  ];

  const statusQuery = useQuery({
    queryKey: ['github-status'],
    queryFn: () => api.github.status(),
    refetchInterval: 60_000,
  });

  const reposQuery = useInfiniteQuery({
    queryKey: ['github-repos'],
    queryFn: ({ pageParam }) => api.github.repos(pageParam as number),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length > 0 ? allPages.length + 1 : undefined,
    enabled: !!statusQuery.data?.connected,
  });

  const branchesQuery = useQuery({
    queryKey: ['github-branches', showDeploy?.fullName],
    queryFn: () => {
      const [owner, repo] = showDeploy!.fullName.split('/');
      return api.github.branches(owner, repo);
    },
    enabled: !!showDeploy,
  });

  const serversQuery = useQuery({
    queryKey: ['servers'],
    queryFn: () => api.servers.list(),
  });

  const connectPat = useMutation({
    mutationFn: () => api.github.connectPat(patToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['github-status'] });
      queryClient.invalidateQueries({ queryKey: ['github-repos'] });
      setPatToken('');
      setShowPat(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: () => api.github.disconnect(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['github-status'] });
      queryClient.invalidateQueries({ queryKey: ['github-repos'] });
    },
  });

  const deployMutation = useMutation({
    mutationFn: async ({ repo, branch, server, deploymentType, port }: { repo: GitHubRepo; branch: string; server: Server; deploymentType: string; port: number }) => {
      return api.applications.create(server.id, {
        name: repo.name,
        source: {
          type: 'github',
          repo: repo.fullName,
          branch,
        },
        deploymentType: deploymentType as 'docker' | 'nodejs' | 'python' | 'static' | 'nextjs' | 'react',
        internalPort: port,
      });
    },
    onSuccess: (result, variables) => {
      setShowDeploy(null);
      // Persist the successful deployment type and port for next time
      const portStr = String(variables.port);
      AsyncStorage.multiSet([
        ['lastDeploymentType', variables.deploymentType],
        ['lastInternalPort', portStr],
      ]);
      setLastDeploymentType(variables.deploymentType);
      setLastInternalPort(portStr);
      // Make the deploy target the active server so deploy-progress can poll it
      setActiveServer(variables.server);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.push({
        pathname: '/apps/deploy-progress',
        params: {
          jobId: result.jobId,
          appId: result.application.id,
          appName: result.application.name,
        },
      });
    },
  });

  const handleDisconnect = () => {
    Alert.alert('Disconnect GitHub', 'Remove your GitHub connection?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: () => disconnectMutation.mutate() },
    ]);
  };

  const handleAuthUrl = async () => {
    try {
      const { url } = await api.github.authUrl();
      const result = await WebBrowser.openAuthSessionAsync(url, 'exp://');
      if (result.type === 'success') {
        queryClient.invalidateQueries({ queryKey: ['github-status'] });
        queryClient.invalidateQueries({ queryKey: ['github-repos'] });
      }
    } catch {
      setShowPat(true); // Fallback to PAT
    }
  };

  const connected = statusQuery.data?.connected;

  const allRepos = reposQuery.data?.pages.flat() ?? [];
  const filteredRepos = repoSearch.trim()
    ? allRepos.filter((r) =>
        r.name.toLowerCase().includes(repoSearch.trim().toLowerCase()) ||
        r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase())
      )
    : allRepos;

  const portNum = parseInt(internalPort, 10);
  const portError = internalPort.trim() === ''
    ? 'Port is required'
    : isNaN(portNum) || internalPort.trim() !== String(portNum)
      ? 'Port must be a number'
      : portNum < 1 || portNum > 65535
        ? 'Port must be between 1 and 65535'
        : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>GitHub</Text>
        <View style={{ width: 22 }} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Connection status */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.cardRow}>
            <View style={[styles.ghIcon, { backgroundColor: '#24292E20', borderColor: '#24292E40' }]}>
              <Feather name="github" size={22} color={colors.foreground} />
            </View>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>
                {connected ? (statusQuery.data?.login ?? 'Connected') : 'Not connected'}
              </Text>
              <Text style={[styles.cardSub, { color: colors.mutedForeground }]}>
                {connected ? statusQuery.data?.name ?? 'GitHub account' : 'Connect to deploy repos directly'}
              </Text>
            </View>
            <View style={[styles.statusDot, { backgroundColor: connected ? `${colors.primary}20` : `${colors.mutedForeground}20`, borderColor: connected ? `${colors.primary}40` : `${colors.mutedForeground}40` }]}>
              <View style={[styles.statusDotInner, { backgroundColor: connected ? colors.primary : colors.mutedForeground }]} />
            </View>
          </View>

          {!connected ? (
            <View style={styles.connectBtns}>
              <TouchableOpacity
                style={[styles.connectBtn, { backgroundColor: colors.foreground }]}
                onPress={handleAuthUrl}
              >
                <Feather name="github" size={16} color={colors.background} />
                <Text style={[styles.connectBtnText, { color: colors.background }]}>Connect with GitHub</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.patBtn, { borderColor: colors.border }]}
                onPress={() => setShowPat(true)}
              >
                <Text style={[styles.patBtnText, { color: colors.mutedForeground }]}>Use Personal Access Token</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.disconnectBtn, { borderColor: `${colors.red}40` }]}
              onPress={handleDisconnect}
            >
              <Text style={[styles.disconnectText, { color: colors.red }]}>Disconnect</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Repositories */}
        {connected && (
          <>
            <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>Your Repositories</Text>

            {/* Search bar */}
            {(allRepos.length > 0 || repoSearch.length > 0) && (
              <View style={[styles.searchBar, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Feather name="search" size={15} color={colors.mutedForeground} />
                <TextInput
                  style={[styles.searchInput, { color: colors.foreground }]}
                  placeholder="Filter by name…"
                  placeholderTextColor={colors.mutedForeground}
                  value={repoSearch}
                  onChangeText={setRepoSearch}
                  autoCapitalize="none"
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                  returnKeyType="search"
                />
                {repoSearch.length > 0 && (
                  <TouchableOpacity onPress={() => setRepoSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Feather name="x" size={15} color={colors.mutedForeground} />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {reposQuery.isLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: 20 }} />
            ) : (
              <>
                {filteredRepos.map((repo) => (
                  <RepoCard
                    key={repo.id}
                    repo={repo}
                    colors={colors}
                    canDeploy={!!serversQuery.data?.length}
                    onDeploy={() => {
                      setShowDeploy(repo);
                      setSelectedBranch(repo.defaultBranch);
                      setSelectedServer(activeServer ?? serversQuery.data?.[0] ?? null);
                      setSelectedDeploymentType(lastDeploymentType);
                      setInternalPort(lastInternalPort);
                    }}
                  />
                ))}
                {/* Empty state: only when all pages loaded and nothing matches */}
                {filteredRepos.length === 0 && repoSearch.trim().length > 0 && !reposQuery.hasNextPage && (
                  <View style={[styles.emptySearch, { borderColor: colors.border }]}>
                    <Feather name="search" size={20} color={colors.mutedForeground} />
                    <Text style={[styles.emptySearchText, { color: colors.mutedForeground }]}>No repos match "{repoSearch}"</Text>
                  </View>
                )}
              </>
            )}
            {/* Always show Load more when more pages exist, even during a search */}
            {reposQuery.hasNextPage && (
              <TouchableOpacity
                style={[styles.loadMoreBtn, { borderColor: colors.border }]}
                onPress={() => reposQuery.fetchNextPage()}
                disabled={reposQuery.isFetchingNextPage}
              >
                {reposQuery.isFetchingNextPage ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={[styles.loadMoreText, { color: colors.primary }]}>
                    {repoSearch.trim() ? 'Load more to expand search' : 'Load more'}
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>

      {/* PAT modal */}
      <Modal visible={showPat} transparent animationType="slide" onRequestClose={() => setShowPat(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Personal Access Token</Text>
              <TouchableOpacity onPress={() => setShowPat(false)}>
                <Feather name="x" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.modalSubtitle, { color: colors.mutedForeground }]}>
              Create a token at github.com/settings/tokens with repo scope.
            </Text>
            <TextInput
              style={[styles.fieldInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground }]}
              placeholder="ghp_…"
              placeholderTextColor={colors.mutedForeground}
              value={patToken}
              onChangeText={setPatToken}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: (!patToken || connectPat.isPending) ? 0.5 : 1 }]}
              onPress={() => connectPat.mutate()}
              disabled={!patToken || connectPat.isPending}
            >
              {connectPat.isPending ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Text style={styles.saveBtnText}>Connect</Text>
              )}
            </TouchableOpacity>
            {connectPat.isError && (
              <Text style={[styles.modalError, { color: colors.red }]}>{(connectPat.error as Error).message}</Text>
            )}
          </View>
        </View>
      </Modal>

      {/* Deploy modal */}
      <Modal visible={!!showDeploy} transparent animationType="slide" onRequestClose={() => setShowDeploy(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]} numberOfLines={1}>Deploy {showDeploy?.name}</Text>
              <TouchableOpacity onPress={() => setShowDeploy(null)}>
                <Feather name="x" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Branch</Text>
              {branchesQuery.isLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.branchRow}>
                    {(branchesQuery.data ?? [{ name: showDeploy?.defaultBranch ?? 'main', sha: '' }]).map((b) => (
                      <TouchableOpacity
                        key={b.name}
                        style={[
                          styles.branchBtn,
                          { borderColor: selectedBranch === b.name ? colors.primary : colors.border },
                          selectedBranch === b.name && { backgroundColor: `${colors.primary}15` },
                        ]}
                        onPress={() => setSelectedBranch(b.name)}
                      >
                        <Feather name="git-branch" size={12} color={selectedBranch === b.name ? colors.primary : colors.mutedForeground} />
                        <Text style={[styles.branchText, { color: selectedBranch === b.name ? colors.primary : colors.foreground }]}>{b.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              )}
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Deployment Type</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.branchRow}>
                  {DEPLOYMENT_TYPES.map((dt) => (
                    <TouchableOpacity
                      key={dt.value}
                      style={[
                        styles.branchBtn,
                        { borderColor: selectedDeploymentType === dt.value ? colors.primary : colors.border },
                        selectedDeploymentType === dt.value && { backgroundColor: `${colors.primary}15` },
                      ]}
                      onPress={() => {
                        setSelectedDeploymentType(dt.value);
                        setLastDeploymentType(dt.value);
                        AsyncStorage.setItem('lastDeploymentType', dt.value);
                      }}
                    >
                      <Text style={[styles.branchText, { color: selectedDeploymentType === dt.value ? colors.primary : colors.foreground }]}>{dt.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Internal Port</Text>
              <TextInput
                style={[styles.fieldInput, { backgroundColor: colors.background, borderColor: portError ? colors.red : colors.border, color: colors.foreground }]}
                placeholder="3000"
                placeholderTextColor={colors.mutedForeground}
                value={internalPort}
                onChangeText={(val) => {
                  setInternalPort(val);
                  setLastInternalPort(val);
                  AsyncStorage.setItem('lastInternalPort', val);
                }}
                keyboardType="number-pad"
                maxLength={5}
              />
              {portError && (
                <Text style={[styles.fieldError, { color: colors.red }]}>{portError}</Text>
              )}
            </View>

            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>Target Server</Text>
              {serversQuery.isLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : serversQuery.data?.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.branchRow}>
                    {serversQuery.data.map((srv) => (
                      <TouchableOpacity
                        key={srv.id}
                        style={[
                          styles.branchBtn,
                          { borderColor: selectedServer?.id === srv.id ? colors.primary : colors.border },
                          selectedServer?.id === srv.id && { backgroundColor: `${colors.primary}15` },
                        ]}
                        onPress={() => setSelectedServer(srv)}
                      >
                        <Feather name="server" size={12} color={selectedServer?.id === srv.id ? colors.primary : colors.mutedForeground} />
                        <Text style={[styles.branchText, { color: selectedServer?.id === srv.id ? colors.primary : colors.foreground }]}>{srv.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              ) : (
                <View style={[styles.noServerWarn, { backgroundColor: `${colors.amber}12`, borderColor: `${colors.amber}30` }]}>
                  <Feather name="alert-triangle" size={14} color={colors.amber} />
                  <Text style={[styles.noServerWarnText, { color: colors.amber }]}>No servers available — add one first</Text>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={[styles.deployBtn, { backgroundColor: colors.primary, opacity: (!selectedServer || !!portError || deployMutation.isPending) ? 0.5 : 1 }]}
              onPress={() => showDeploy && selectedServer && !portError && deployMutation.mutate({ repo: showDeploy, branch: selectedBranch, server: selectedServer, deploymentType: selectedDeploymentType, port: portNum })}
              disabled={!selectedServer || !!portError || deployMutation.isPending}
            >
              {deployMutation.isPending ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Feather name="upload-cloud" size={16} color="#000" />
              )}
              <Text style={styles.deployBtnText}>{deployMutation.isPending ? 'Deploying…' : 'Deploy'}</Text>
            </TouchableOpacity>

            {deployMutation.isError && (
              <Text style={[styles.modalError, { color: colors.red }]}>{(deployMutation.error as Error).message}</Text>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function RepoCard({ repo, colors, canDeploy, onDeploy }: { repo: GitHubRepo; colors: ReturnType<typeof useColors>; canDeploy: boolean; onDeploy: () => void }) {
  return (
    <View style={[styles.repoCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.repoTop}>
        <Feather name={repo.private ? 'lock' : 'book'} size={14} color={colors.mutedForeground} />
        <View style={styles.repoInfo}>
          <Text style={[styles.repoName, { color: colors.foreground }]}>{repo.fullName}</Text>
          {repo.description && (
            <Text style={[styles.repoDesc, { color: colors.mutedForeground }]} numberOfLines={1}>{repo.description}</Text>
          )}
        </View>
        <TouchableOpacity
          style={[styles.deployRepoBtn, { backgroundColor: canDeploy ? `${colors.primary}15` : `${colors.mutedForeground}10`, borderColor: canDeploy ? `${colors.primary}30` : `${colors.mutedForeground}30` }]}
          onPress={onDeploy}
          disabled={!canDeploy}
        >
          <Feather name="upload-cloud" size={14} color={canDeploy ? colors.primary : colors.mutedForeground} />
          <Text style={[styles.deployRepoBtnText, { color: canDeploy ? colors.primary : colors.mutedForeground }]}>Deploy</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.repoMeta}>
        {repo.language && <Text style={[styles.repoBadge, { color: colors.mutedForeground }]}>{repo.language}</Text>}
        <Feather name="git-branch" size={12} color={colors.mutedForeground} />
        <Text style={[styles.repoBadge, { color: colors.mutedForeground }]}>{repo.defaultBranch}</Text>
        {repo.stars > 0 && (
          <>
            <Feather name="star" size={12} color={colors.amber} />
            <Text style={[styles.repoBadge, { color: colors.mutedForeground }]}>{repo.stars}</Text>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  scroll: { padding: 16, gap: 12 },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 14 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ghIcon: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  cardBody: { flex: 1 },
  cardTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  cardSub: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 2 },
  statusDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  statusDotInner: { width: 8, height: 8, borderRadius: 4 },
  connectBtns: { gap: 8 },
  connectBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, paddingVertical: 12 },
  connectBtnText: { fontFamily: 'Inter_700Bold', fontSize: 15 },
  patBtn: { borderRadius: 12, borderWidth: 1, paddingVertical: 10, alignItems: 'center' },
  patBtnText: { fontFamily: 'Inter_500Medium', fontSize: 14 },
  disconnectBtn: { borderRadius: 10, borderWidth: 1, paddingVertical: 8, alignItems: 'center' },
  disconnectText: { fontFamily: 'Inter_500Medium', fontSize: 14 },
  sectionLabel: { fontFamily: 'Inter_500Medium', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, marginTop: 4, paddingHorizontal: 4 },
  repoCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  repoTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  repoInfo: { flex: 1 },
  repoName: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  repoDesc: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 2 },
  deployRepoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  deployRepoBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  repoMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  repoBadge: { fontFamily: 'Inter_400Regular', fontSize: 12 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  modalSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 16 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontFamily: 'Inter_700Bold', fontSize: 20, flex: 1 },
  modalSubtitle: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20 },
  field: { gap: 8 },
  fieldLabel: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  fieldInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Inter_400Regular', fontSize: 15 },
  branchRow: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  branchBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  branchText: { fontFamily: 'Inter_400Regular', fontSize: 13 },
  noServerWarn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, borderWidth: 1, padding: 10 },
  noServerWarnText: { fontFamily: 'Inter_400Regular', fontSize: 13 },
  saveBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { fontFamily: 'Inter_700Bold', fontSize: 16, color: '#000' },
  deployBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 14 },
  deployBtnText: { fontFamily: 'Inter_700Bold', fontSize: 16, color: '#000' },
  modalError: { fontFamily: 'Inter_400Regular', fontSize: 13, textAlign: 'center' },
  fieldError: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: -4 },
  loadMoreBtn: { borderRadius: 12, borderWidth: 1, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  loadMoreText: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  searchInput: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14, padding: 0 },
  emptySearch: { borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', paddingVertical: 32, alignItems: 'center', gap: 10 },
  emptySearchText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
});
