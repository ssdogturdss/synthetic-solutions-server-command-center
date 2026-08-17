/**
 * File Manager screen — browse, view, edit, and manage server files.
 *
 * Features:
 * - Breadcrumb navigation with tap-to-navigate
 * - File/folder list with icons, size, and permissions
 * - Tap folder → navigate; tap text file → open inline viewer/editor
 * - Long-press → action menu (rename, delete, copy, download info)
 * - Toolbar: new folder, search, refresh
 * - Confirmation dialogs for destructive operations and protected paths
 * - Text file editor with save/discard
 */

import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Alert,
  TextInput,
  Modal,
  ScrollView,
  Platform,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api, ApiError } from '@/lib/api';
import type { FileEntry, FileListResult } from '@/lib/api';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${units[i]}`;
}

function formatMode(mode: number | null): string {
  if (mode == null) return '------';
  const perms = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'];
  const u = (mode >> 6) & 7;
  const g = (mode >> 3) & 7;
  const o = mode & 7;
  return `${perms[u]}${perms[g]}${perms[o]}`;
}

function fileIcon(entry: FileEntry): { name: string; color: string } {
  if (entry.isDirectory) return { name: 'folder', color: '#F59E0B' };
  const mime = entry.mime ?? '';
  if (mime.startsWith('text/') || mime === 'application/json') return { name: 'file-text', color: '#60A5FA' };
  if (mime.startsWith('image/')) return { name: 'image', color: '#A78BFA' };
  return { name: 'file', color: '#9CA3AF' };
}

function buildBreadcrumbs(path: string): { label: string; path: string }[] {
  if (!path || path === '/') return [{ label: '/', path: '/' }];
  const parts = path.split('/').filter(Boolean);
  const crumbs: { label: string; path: string }[] = [{ label: '/', path: '/' }];
  let acc = '';
  for (const part of parts) {
    acc = `${acc}/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function FilesScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();

  const [currentPath, setCurrentPath] = useState('/home');
  const [listing, setListing] = useState<FileListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Search
  const [searching, setSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<string[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // New folder dialog
  const [newFolderVisible, setNewFolderVisible] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Text viewer/editor
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorPath, setEditorPath] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [editorOriginal, setEditorOriginal] = useState('');
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorProtected, setEditorProtected] = useState(false);

  // Rename dialog
  const [renameVisible, setRenameVisible] = useState(false);
  const [renamePath, setRenamePath] = useState('');
  const [renameValue, setRenameValue] = useState('');

  const sid = activeServer?.id ?? 0;

  // ── Data loading ────────────────────────────────────────────────────────────

  const loadDirectory = useCallback(async (path: string, isRefresh = false) => {
    if (!activeServer) return;
    isRefresh ? setRefreshing(true) : setLoading(true);
    setError(null);
    setSearchResults(null);
    setSearchQuery('');
    setSearching(false);
    try {
      const data = await api.files.list(sid, path);
      setListing(data);
      setCurrentPath(path);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load directory');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeServer, sid]);

  useEffect(() => {
    if (activeServer) { loadDirectory('/home'); }
  }, [activeServer?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Search ──────────────────────────────────────────────────────────────────

  const runSearch = useCallback(async () => {
    if (!searchQuery.trim() || searchQuery.length < 2) return;
    setSearchLoading(true);
    try {
      const data = await api.files.search(sid, currentPath, searchQuery);
      setSearchResults(data.results);
    } catch (err) {
      Alert.alert('Search failed', err instanceof ApiError ? err.message : 'Unknown error');
    } finally {
      setSearchLoading(false);
    }
  }, [searchQuery, currentPath, sid]);

  // ── File actions ────────────────────────────────────────────────────────────

  const openEntry = useCallback(async (entry: FileEntry) => {
    if (entry.isDirectory) {
      loadDirectory(entry.path);
      return;
    }
    if (!entry.isText) {
      Alert.alert(
        entry.name,
        `Binary file · ${formatBytes(entry.size ?? 0)}\nMIME: ${entry.mime ?? 'unknown'}`,
        [{ text: 'OK' }],
      );
      return;
    }
    // Open text file in viewer/editor
    setEditorPath(entry.path);
    setEditorContent('');
    setEditorOriginal('');
    setEditorProtected(entry.isProtected ?? false);
    setEditorVisible(true);
    setEditorLoading(true);
    try {
      const data = await api.files.read(sid, entry.path);
      setEditorContent(data.content);
      setEditorOriginal(data.content);
    } catch (err) {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Cannot read file');
      setEditorVisible(false);
    } finally {
      setEditorLoading(false);
    }
  }, [loadDirectory, sid]);

  const openFromSearch = useCallback((path: string) => {
    const isDir = !path.match(/\.[a-zA-Z0-9]+$/);
    if (isDir) { loadDirectory(path); return; }
    openEntry({ name: path.split('/').pop() ?? '', path, isDirectory: false, isFile: true, isText: true, isProtected: false, size: 0, mode: null, mime: null, mtime: null, isSymlink: false });
  }, [loadDirectory, openEntry]);

  const saveFile = useCallback(async (confirmed = false) => {
    setEditorSaving(true);
    try {
      await api.files.write(sid, editorPath, editorContent, confirmed);
      setEditorOriginal(editorContent);
      Alert.alert('Saved', 'File saved successfully');
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        Alert.alert(
          'Protected path',
          'This file is in a protected system directory. Are you sure you want to save?',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Save anyway', style: 'destructive', onPress: () => { void saveFile(true); } },
          ],
        );
      } else {
        Alert.alert('Error', err instanceof ApiError ? err.message : 'Save failed');
      }
    } finally {
      setEditorSaving(false);
    }
  }, [sid, editorPath, editorContent]);

  const confirmDelete = useCallback((entry: FileEntry) => {
    const msg = entry.isProtected
      ? `⚠️ "${entry.name}" is in a protected system directory. Deleting it can break your system.`
      : `Delete "${entry.name}"? This cannot be undone.`;
    Alert.alert('Delete', msg, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.files.delete(sid, entry.path, entry.isProtected);
            loadDirectory(currentPath);
          } catch (err) {
            Alert.alert('Error', err instanceof ApiError ? err.message : 'Delete failed');
          }
        },
      },
    ]);
  }, [sid, currentPath, loadDirectory]);

  const showActions = useCallback((entry: FileEntry) => {
    Alert.alert(
      entry.name,
      entry.isDirectory ? 'Folder' : `${formatBytes(entry.size ?? 0)} · ${entry.mime ?? 'file'}`,
      [
        {
          text: 'Rename',
          onPress: () => {
            setRenamePath(entry.path);
            setRenameValue(entry.name);
            setRenameVisible(true);
          },
        },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => confirmDelete(entry),
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }, [confirmDelete]);

  const createFolder = useCallback(async () => {
    if (!newFolderName.trim()) return;
    const newPath = `${currentPath}/${newFolderName.trim()}`;
    try {
      await api.files.mkdir(sid, newPath);
      setNewFolderVisible(false);
      setNewFolderName('');
      loadDirectory(currentPath);
    } catch (err) {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Failed to create folder');
    }
  }, [sid, currentPath, newFolderName, loadDirectory]);

  const renameEntry = useCallback(async () => {
    const dir = renamePath.slice(0, renamePath.lastIndexOf('/'));
    const newPath = `${dir}/${renameValue.trim()}`;
    try {
      await api.files.rename(sid, renamePath, newPath);
      setRenameVisible(false);
      loadDirectory(currentPath);
    } catch (err) {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Rename failed');
    }
  }, [sid, renamePath, renameValue, currentPath, loadDirectory]);

  // ── Render helpers ──────────────────────────────────────────────────────────

  const renderBreadcrumbs = () => {
    const crumbs = buildBreadcrumbs(currentPath);
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.breadcrumbScroll}>
        <View style={styles.breadcrumbs}>
          {crumbs.map((crumb, i) => (
            <React.Fragment key={crumb.path}>
              <TouchableOpacity onPress={() => loadDirectory(crumb.path)}>
                <Text style={[styles.crumb, { color: i === crumbs.length - 1 ? colors.foreground : colors.primary }]}>
                  {crumb.label}
                </Text>
              </TouchableOpacity>
              {i < crumbs.length - 1 && (
                <Feather name="chevron-right" size={13} color={colors.mutedForeground} />
              )}
            </React.Fragment>
          ))}
        </View>
      </ScrollView>
    );
  };

  const renderEntry = ({ item }: { item: FileEntry }) => {
    const icon = fileIcon(item);
    return (
      <TouchableOpacity
        style={[styles.entry, { borderBottomColor: colors.border }]}
        onPress={() => openEntry(item)}
        onLongPress={() => showActions(item)}
        activeOpacity={0.7}
      >
        <View style={[styles.entryIcon, { backgroundColor: `${icon.color}18` }]}>
          <Feather name={icon.name as any} size={18} color={icon.color} />
        </View>
        <View style={styles.entryBody}>
          <View style={styles.entryTitleRow}>
            <Text style={[styles.entryName, { color: colors.foreground }]} numberOfLines={1}>
              {item.name}
            </Text>
            {item.isProtected && (
              <Feather name="shield" size={11} color={colors.amber} />
            )}
          </View>
          <Text style={[styles.entryMeta, { color: colors.mutedForeground }]}>
            {item.isDirectory
              ? 'Folder'
              : `${formatBytes(item.size ?? 0)} · ${formatMode(item.mode)}`}
          </Text>
        </View>
        {item.isDirectory && (
          <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
        )}
      </TouchableOpacity>
    );
  };

  const displayItems = searchResults
    ? searchResults.map((p) => ({
        name: p.split('/').pop() ?? p,
        path: p,
        isDirectory: false,
        isFile: true,
        isText: true,
        isProtected: false,
        size: 0,
        mode: null,
        mime: null,
        mtime: null,
        isSymlink: false,
      } as FileEntry))
    : (listing?.items ?? []);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>File Manager</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity onPress={() => setSearching((s) => !s)} style={styles.headerBtn}>
            <Feather name="search" size={18} color={searching ? colors.primary : colors.mutedForeground} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setNewFolderVisible(true)} style={styles.headerBtn}>
            <Feather name="folder-plus" size={18} color={colors.mutedForeground} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => loadDirectory(currentPath, true)} style={styles.headerBtn}>
            <Feather name="refresh-cw" size={17} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Breadcrumbs */}
      {renderBreadcrumbs()}

      {/* Search bar */}
      {searching && (
        <View style={[styles.searchBar, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Feather name="search" size={15} color={colors.mutedForeground} />
          <TextInput
            style={[styles.searchInput, { color: colors.foreground }]}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search files…"
            placeholderTextColor={colors.mutedForeground}
            autoFocus
            returnKeyType="search"
            onSubmitEditing={runSearch}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {searchLoading && <ActivityIndicator size="small" color={colors.primary} />}
          {!searchLoading && searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => { setSearchQuery(''); setSearchResults(null); }}>
              <Feather name="x" size={15} color={colors.mutedForeground} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Body */}
      {loading && (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
      {!loading && error && (
        <View style={styles.centered}>
          <Feather name="alert-circle" size={40} color={colors.red} />
          <Text style={[styles.errorText, { color: colors.red }]}>{error}</Text>
          <TouchableOpacity onPress={() => loadDirectory(currentPath)} style={[styles.retryBtn, { borderColor: colors.border }]}>
            <Text style={{ color: colors.foreground }}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}
      {!loading && !error && (
        <FlatList
          data={displayItems}
          keyExtractor={(item) => item.path}
          renderItem={renderEntry}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadDirectory(currentPath, true)}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <Feather name="inbox" size={36} color={colors.mutedForeground} />
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                {searchResults !== null ? 'No results found' : 'Empty directory'}
              </Text>
            </View>
          }
        />
      )}

      {/* New folder modal */}
      <Modal visible={newFolderVisible} transparent animationType="slide">
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setNewFolderVisible(false)} />
        <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.modalTitle, { color: colors.foreground }]}>New Folder</Text>
          <TextInput
            style={[styles.modalInput, { color: colors.foreground, borderColor: colors.border }]}
            value={newFolderName}
            onChangeText={setNewFolderName}
            placeholder="Folder name"
            placeholderTextColor={colors.mutedForeground}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={styles.modalActions}>
            <TouchableOpacity style={[styles.modalBtn, { borderColor: colors.border }]} onPress={() => setNewFolderVisible(false)}>
              <Text style={{ color: colors.foreground }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.primary }]} onPress={createFolder}>
              <Text style={{ color: '#000', fontFamily: 'Inter_600SemiBold' }}>Create</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Rename modal */}
      <Modal visible={renameVisible} transparent animationType="slide">
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setRenameVisible(false)} />
        <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.modalTitle, { color: colors.foreground }]}>Rename</Text>
          <TextInput
            style={[styles.modalInput, { color: colors.foreground, borderColor: colors.border }]}
            value={renameValue}
            onChangeText={setRenameValue}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={styles.modalActions}>
            <TouchableOpacity style={[styles.modalBtn, { borderColor: colors.border }]} onPress={() => setRenameVisible(false)}>
              <Text style={{ color: colors.foreground }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.primary }]} onPress={renameEntry}>
              <Text style={{ color: '#000', fontFamily: 'Inter_600SemiBold' }}>Rename</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Text file editor modal */}
      <Modal visible={editorVisible} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={[styles.editorContainer, { backgroundColor: colors.background }]} edges={['top']}>
          <View style={[styles.editorHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity
              onPress={() => {
                if (editorContent !== editorOriginal) {
                  Alert.alert('Discard changes?', 'Your changes will be lost.', [
                    { text: 'Keep editing', style: 'cancel' },
                    { text: 'Discard', style: 'destructive', onPress: () => setEditorVisible(false) },
                  ]);
                } else {
                  setEditorVisible(false);
                }
              }}
            >
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
            <Text style={[styles.editorTitle, { color: colors.foreground }]} numberOfLines={1}>
              {editorPath.split('/').pop()}
            </Text>
            <TouchableOpacity
              onPress={() => saveFile(false)}
              disabled={editorSaving || editorContent === editorOriginal}
            >
              {editorSaving
                ? <ActivityIndicator size="small" color={colors.primary} />
                : (
                  <Text style={[styles.saveBtn, {
                    color: editorContent !== editorOriginal ? colors.primary : colors.mutedForeground,
                  }]}>
                    Save
                  </Text>
                )}
            </TouchableOpacity>
          </View>
          {editorLoading
            ? <View style={styles.centered}><ActivityIndicator size="large" color={colors.primary} /></View>
            : (
              <ScrollView style={styles.flex}>
                <TextInput
                  style={[styles.editorInput, { color: colors.foreground }]}
                  value={editorContent}
                  onChangeText={setEditorContent}
                  multiline
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  autoComplete="off"
                  textAlignVertical="top"
                />
              </ScrollView>
            )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 12,
  },
  backBtn: { padding: 2 },
  headerTitle: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  headerActions: { flexDirection: 'row', gap: 4 },
  headerBtn: { padding: 6 },
  breadcrumbScroll: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: 'transparent' },
  breadcrumbs: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 4,
  },
  crumb: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginVertical: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
  },
  searchInput: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center' },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  retryBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, borderWidth: 1 },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  entryIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryBody: { flex: 1 },
  entryTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  entryName: { fontFamily: 'Inter_500Medium', fontSize: 14, flex: 1 },
  entryMeta: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },
  // Modals
  modalOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  modalCard: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    padding: 24,
    gap: 16,
  },
  modalTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 17, textAlign: 'center' },
  modalInput: {
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modalActions: { flexDirection: 'row', gap: 12 },
  modalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  // Editor
  editorContainer: { flex: 1 },
  editorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 12,
  },
  editorTitle: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 15 },
  saveBtn: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  editorInput: {
    fontFamily: Platform.OS === 'ios' ? 'Courier New' : 'monospace',
    fontSize: 12,
    lineHeight: 18,
    padding: 16,
    minHeight: 400,
  },
});
