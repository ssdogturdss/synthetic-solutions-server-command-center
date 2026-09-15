/**
 * Terminal screen — WebSocket-based interactive shell.
 *
 * Architecture:
 *   Mobile → API server (/api/ws/terminal) → Agent (/terminal) → bash process
 *
 * Auth flow:
 *   1. Connect WS (no token in URL — avoids proxy log leakage)
 *   2. Send {type:"auth", token, serverId} on open
 *   3. Wait for {type:"auth_ok"} or {type:"auth_error"}
 *   4. After auth_ok, send {type:"input", data} / receive {type:"output", data}
 *
 * Features: command history (up/down), clear, copy, session timer, reconnect.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Clipboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as SecureStore from '@/lib/secureStorage';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';

// ── ANSI escape code stripper ─────────────────────────────────────────────────
const ANSI_RE = /\x1B\[[0-?]*[ -/]*[@-~]|\x1B[()][A-Z]|\x1B[^[\]()#;?]*/g;
function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, '');
}

// ── Types ─────────────────────────────────────────────────────────────────────
type ConnState = 'idle' | 'connecting' | 'authenticating' | 'connected' | 'error' | 'disconnected';

interface OutputLine {
  id: number;
  text: string;
  ts: number;
}

let lineId = 0;
function newLine(text: string): OutputLine {
  return { id: lineId++, text, ts: Date.now() };
}

const MAX_LINES = 1000;

export default function TerminalScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();

  // ── State ──────────────────────────────────────────────────────────────────
  const setConnState = (s: ConnState) => {
    connStateRef.current = s;
    _setConnState(s);
  };
  const [connState, _setConnState] = useState<ConnState>('idle');
  const [output, setOutput] = useState<OutputLine[]>([]);
  const [inputText, setInputText] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [sessionExpiry, setSessionExpiry] = useState<Date | null>(null);
  const [timeLeft, setTimeLeft] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const connStateRef = useRef<ConnState>('idle');
  const scrollRef = useRef<ScrollView>(null);
  const inputRef = useRef<TextInput>(null);

  // ── Helpers ────────────────────────────────────────────────────────────────
  const appendLines = useCallback((text: string) => {
    const stripped = stripAnsi(text);
    // Split on \r\n, \r, \n — handle carriage returns from bash prompts
    const parts = stripped.split(/\r\n|\r|\n/);
    setOutput((prev) => {
      const next = [...prev, ...parts.filter(Boolean).map(newLine)];
      return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next;
    });
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 50);
  }, []);

  const appendInfo = useCallback((msg: string) => {
    setOutput((prev) => [...prev, { id: lineId++, text: `[${msg}]`, ts: Date.now() }]);
  }, []);

  // ── Session timer ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!sessionExpiry) return;
    const tick = () => {
      const diff = sessionExpiry.getTime() - Date.now();
      if (diff <= 0) { setTimeLeft('Expired'); return; }
      const m = Math.floor(diff / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setTimeLeft(`${m}:${s.toString().padStart(2, '0')}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sessionExpiry]);

  // ── Connect ────────────────────────────────────────────────────────────────
  const connect = useCallback(async () => {
    if (!activeServer) return;
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }

    setConnState('connecting');
    setOutput([]);
    setErrorMsg('');

    try {
      const token = await SecureStore.getItemAsync('ss_access_token');
      if (!token) {
        setConnState('error');
        setErrorMsg('Not authenticated');
        return;
      }

      // Build WS URL using the same domain env-var the rest of the app uses.
      // Do NOT put the token in the URL — avoids proxy/access-log leakage.
      const domain = process.env.EXPO_PUBLIC_DOMAIN ?? 'localhost';
      const proto = domain.startsWith('localhost') ? 'ws' : 'wss';
      const ws = new WebSocket(`${proto}://${domain}/api/ws/terminal`);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnState('authenticating');
        ws.send(JSON.stringify({ type: 'auth', token, serverId: activeServer.id }));
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data as string) as Record<string, unknown>;
          switch (msg['type']) {
            case 'connected':
              break;
            case 'auth_ok': {
              setConnState('connected');
              if (msg['expiresAt']) {
                setSessionExpiry(new Date(msg['expiresAt'] as string));
              }
              appendInfo(`Connected to ${activeServer.name} · bash session started`);
              break;
            }
            case 'auth_error':
              setConnState('error');
              setErrorMsg((msg['message'] as string) || 'Authentication failed');
              ws.close();
              break;
            case 'ready':
              // Agent says bash is ready (after auth_ok from API server)
              break;
            case 'output':
              if (typeof msg['data'] === 'string') {
                appendLines(msg['data']);
              }
              break;
            case 'exit':
              appendInfo(`Shell exited (code ${msg['code'] ?? 0})`);
              setConnState('disconnected');
              break;
            case 'expired':
              appendInfo('Session expired due to inactivity');
              setConnState('disconnected');
              break;
            case 'error':
              appendInfo(`Error: ${msg['message'] ?? 'Unknown'}`);
              break;
            case 'pong':
              break;
            default:
              break;
          }
        } catch {}
      };

      ws.onclose = () => {
        // Use ref so this closure always reads current state, not the
        // stale value captured when the effect ran.
        if (connStateRef.current === 'connected' || connStateRef.current === 'authenticating') {
          setConnState('disconnected');
        }
      };

      ws.onerror = () => {
        setConnState('error');
        setErrorMsg('WebSocket error — check connection');
      };

    } catch (err) {
      setConnState('error');
      setErrorMsg(String(err));
    }
  }, [activeServer, appendLines, appendInfo, connState]);

  // Auto-connect on mount
  useEffect(() => {
    if (activeServer) { connect(); }
    return () => {
      wsRef.current?.close();
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeServer?.id]);

  // ── Input handling ─────────────────────────────────────────────────────────
  const sendInput = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || connState !== 'connected') return;
    const cmd = inputText;
    ws.send(JSON.stringify({ type: 'input', data: cmd + '\n' }));
    if (cmd.trim()) {
      setHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    }
    setHistIdx(-1);
    setInputText('');
  }, [inputText, connState]);

  const navigateHistory = useCallback((dir: 'up' | 'down') => {
    setHistIdx((idx) => {
      const next = dir === 'up' ? idx + 1 : idx - 1;
      const clamped = Math.max(-1, Math.min(history.length - 1, next));
      setInputText(clamped === -1 ? '' : (history[clamped] ?? ''));
      return clamped;
    });
  }, [history]);

  const handleClear = useCallback(() => {
    setOutput([]);
  }, []);

  const handleCopy = useCallback(() => {
    const text = output.map((l) => l.text).join('\n');
    Clipboard.setString(text);
    Alert.alert('Copied', 'Terminal output copied to clipboard');
  }, [output]);

  const handleDisconnect = useCallback(() => {
    wsRef.current?.close();
    setConnState('disconnected');
  }, []);

  // ── Status bar ─────────────────────────────────────────────────────────────
  const statusColor = {
    idle: colors.mutedForeground,
    connecting: colors.amber,
    authenticating: colors.amber,
    connected: colors.green,
    error: colors.red,
    disconnected: colors.mutedForeground,
  }[connState];

  const statusLabel = {
    idle: 'Not connected',
    connecting: 'Connecting…',
    authenticating: 'Authenticating…',
    connected: `Connected${sessionExpiry ? ` · ${timeLeft}` : ''}`,
    error: errorMsg || 'Error',
    disconnected: 'Disconnected',
  }[connState];

  const isConnected = connState === 'connected';

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: '#0A0E17' }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>Terminal</Text>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
            <Text style={[styles.statusText, { color: statusColor }]} numberOfLines={1}>
              {statusLabel}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          {isConnected && (
            <>
              <TouchableOpacity onPress={handleCopy} style={styles.headerBtn}>
                <Feather name="copy" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
              <TouchableOpacity onPress={handleClear} style={styles.headerBtn}>
                <Feather name="trash-2" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
              <TouchableOpacity onPress={handleDisconnect} style={styles.headerBtn}>
                <Feather name="x-circle" size={18} color={colors.red} />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Not connected state */}
      {(connState === 'idle' || connState === 'error' || connState === 'disconnected') && (
        <View style={styles.reconnectBanner}>
          {connState === 'error' && (
            <Text style={[styles.errorText, { color: colors.red }]}>{errorMsg}</Text>
          )}
          <TouchableOpacity
            style={[styles.connectBtn, { backgroundColor: colors.primary }]}
            onPress={connect}
          >
            <Feather name="terminal" size={16} color="#000" />
            <Text style={styles.connectBtnText}>
              {connState === 'disconnected' ? 'Reconnect' : 'Connect to Terminal'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Output area */}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          ref={scrollRef}
          style={styles.outputScroll}
          contentContainerStyle={styles.outputContent}
          showsVerticalScrollIndicator={true}
        >
          {output.map((line) => (
            <Text key={line.id} style={styles.outputLine} selectable>
              {line.text}
            </Text>
          ))}
          {(connState === 'connecting' || connState === 'authenticating') && (
            <Text style={[styles.outputLine, { color: colors.amber }]}>
              {connState === 'connecting' ? 'Connecting to server…' : 'Authenticating…'}
            </Text>
          )}
        </ScrollView>

        {/* Input toolbar */}
        {isConnected && (
          <View style={[styles.inputBar, { backgroundColor: '#111827', borderTopColor: colors.border }]}>
            {/* History nav */}
            <TouchableOpacity
              style={styles.histBtn}
              onPress={() => navigateHistory('up')}
              disabled={histIdx >= history.length - 1}
            >
              <Feather
                name="chevron-up"
                size={18}
                color={histIdx >= history.length - 1 ? colors.border : colors.mutedForeground}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.histBtn}
              onPress={() => navigateHistory('down')}
              disabled={histIdx <= -1}
            >
              <Feather
                name="chevron-down"
                size={18}
                color={histIdx <= -1 ? colors.border : colors.mutedForeground}
              />
            </TouchableOpacity>

            {/* Command input */}
            <TextInput
              ref={inputRef}
              style={[styles.input, { color: colors.green }]}
              value={inputText}
              onChangeText={setInputText}
              onSubmitEditing={sendInput}
              returnKeyType="send"
              placeholder="$ command"
              placeholderTextColor={colors.mutedForeground}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              blurOnSubmit={false}
            />

            {/* Send button */}
            <TouchableOpacity
              style={[styles.sendBtn, { backgroundColor: colors.primary }]}
              onPress={sendInput}
              disabled={!inputText.trim()}
            >
              <Feather name="send" size={16} color="#000" />
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn: { padding: 4 },
  headerCenter: { flex: 1 },
  headerTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  headerActions: { flexDirection: 'row', gap: 4 },
  headerBtn: { padding: 6 },
  reconnectBanner: { padding: 20, alignItems: 'center', gap: 12 },
  errorText: { fontFamily: 'Inter_400Regular', fontSize: 13, textAlign: 'center' },
  connectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  connectBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: '#000' },
  outputScroll: { flex: 1 },
  outputContent: {
    padding: 12,
    paddingBottom: 8,
  },
  outputLine: {
    fontFamily: Platform.OS === 'ios' ? 'Courier New' : 'monospace',
    fontSize: 12,
    color: '#22C55E',
    lineHeight: 18,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    gap: 6,
  },
  histBtn: { padding: 4 },
  input: {
    flex: 1,
    fontFamily: Platform.OS === 'ios' ? 'Courier New' : 'monospace',
    fontSize: 13,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
