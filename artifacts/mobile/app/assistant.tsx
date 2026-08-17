import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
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
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api } from '@/lib/api';

type OperationType = 'vm.create' | 'vm.start' | 'vm.stop' | 'vm.delete' | string;

interface Operation {
  id: string;
  type: OperationType;
  description: string;
  destructive: boolean;
  resourceName?: string | null;
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  payload?: Record<string, unknown>;
}

interface Plan {
  intent: string;
  operations: Operation[];
  summary: string;
  requiresConfirmation: boolean;
  clarifyQuestion?: string | null;
}

type MessageRole = 'user' | 'assistant' | 'plan' | 'result' | 'error';

interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  plan?: Plan;
  executionResults?: Array<{ operationId: string; ok: boolean; status: number }>;
  /** Whether this message was loaded from the DB (no plan card for historical messages) */
  historical?: boolean;
}

const WELCOME_MSG: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  content: "Hi! I'm your server AI assistant. Describe what you want to do and I'll create a step-by-step plan for you to review before anything runs.",
};

export default function AssistantScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { activeServer } = useServer();

  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MSG]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingConversation, setLoadingConversation] = useState(true);
  const [executingPlanId, setExecutingPlanId] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  // ─── Load most recent conversation on mount ───────────────────────────────

  useEffect(() => {
    let cancelled = false;
    async function loadRecent() {
      try {
        const conv = await api.conversations.recent();
        if (cancelled) return;
        if (!conv || conv.messages.length === 0) return;

        setConversationId(conv.id);

        // Reconstruct chat messages from DB; display as simple user/assistant bubbles
        const restored: ChatMessage[] = conv.messages.map((m) => ({
          id: `db-${m.id}`,
          role: m.role as 'user' | 'assistant',
          content: m.content,
          historical: true,
        }));
        setMessages([WELCOME_MSG, ...restored]);
      } catch {
        // Non-critical — just start fresh if loading fails
      } finally {
        if (!cancelled) setLoadingConversation(false);
      }
    }
    loadRecent();
    return () => { cancelled = true; };
  }, []);

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /** Max turns of history sent to the AI — matches the server-side max(20) validation */
  const MAX_HISTORY_TURNS = 20;

  /** History array sent to the AI for context continuity, capped at MAX_HISTORY_TURNS */
  const buildHistory = useCallback((): Array<{ role: 'user' | 'assistant'; content: string }> => {
    const all = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'plan')
      .map((m) => ({
        role: (m.role === 'plan' ? 'assistant' : m.role) as 'user' | 'assistant',
        content: m.role === 'plan' ? (m.plan?.summary ?? m.content) : m.content,
      }));
    // Keep only the most recent N turns so we never exceed the server-side limit
    return all.slice(-MAX_HISTORY_TURNS);
  }, [messages]);

  /**
   * Ensures a conversation exists in the DB. Creates one lazily on the first
   * message if none was loaded from the server.
   */
  const ensureConversation = useCallback(async (firstUserMessage: string): Promise<number> => {
    if (conversationId !== null) return conversationId;
    const title = firstUserMessage.length > 60
      ? firstUserMessage.slice(0, 57) + '…'
      : firstUserMessage;
    const conv = await api.conversations.create(title);
    setConversationId(conv.id);
    return conv.id;
  }, [conversationId]);

  // ─── Send message ─────────────────────────────────────────────────────────

  const sendMessage = useCallback(async () => {
    if (!input.trim() || !activeServer || loading) return;
    const text = input.trim();
    setInput('');
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const userMsg: ChatMessage = { id: `user-${Date.now()}`, role: 'user', content: text };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);

    // Persist user message (fire-and-forget after getting/creating conversation)
    let convId: number | null = null;
    try {
      convId = await ensureConversation(text);
      await api.conversations.addMessage(convId, 'user', text);
    } catch {
      // Persistence failure is non-fatal; continue with AI call
    }

    try {
      const history = buildHistory();
      const { plan } = await api.ai.plan(activeServer.id, text, history);

      if (plan.clarifyQuestion) {
        const clarifyContent = plan.clarifyQuestion!;
        setMessages((prev) => [...prev, {
          id: `clarify-${Date.now()}`,
          role: 'assistant',
          content: clarifyContent,
        }]);
        // Persist clarify response
        if (convId !== null) {
          api.conversations.addMessage(convId, 'assistant', clarifyContent).catch(() => {});
        }
      } else {
        setMessages((prev) => [...prev, {
          id: `plan-${Date.now()}`,
          role: 'plan',
          content: plan.summary,
          plan,
        }]);
        // Persist plan as assistant message with the summary for context continuity
        if (convId !== null) {
          api.conversations.addMessage(convId, 'assistant', plan.summary).catch(() => {});
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setMessages((prev) => [...prev, { id: `err-${Date.now()}`, role: 'error', content: msg }]);
    } finally {
      setLoading(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
    }
  }, [input, activeServer, loading, buildHistory, ensureConversation]);

  // ─── Execute plan ─────────────────────────────────────────────────────────

  const executePlan = useCallback(async (msgId: string, plan: Plan) => {
    if (!activeServer) return;
    setExecutingPlanId(msgId);
    const results: Array<{ operationId: string; ok: boolean; status: number }> = [];

    for (const op of plan.operations) {
      if (op.type === 'unsupported' || op.type === 'clarify') continue;
      try {
        const result = await api.ai.execute(activeServer.id, op, op.destructive);
        results.push({ operationId: op.id, ok: result.ok, status: result.status });
      } catch {
        results.push({ operationId: op.id, ok: false, status: 500 });
      }
    }

    const allOk = results.every((r) => r.ok);
    setMessages((prev) => prev.map((m) =>
      m.id === msgId ? { ...m, executionResults: results } : m,
    ));
    setMessages((prev) => [...prev, {
      id: `result-${Date.now()}`,
      role: 'result',
      content: allOk
        ? `✓ All ${results.length} operation${results.length !== 1 ? 's' : ''} completed successfully.`
        : `${results.filter((r) => r.ok).length}/${results.length} operations succeeded. Check details above.`,
    }]);

    setExecutingPlanId(null);
    await Haptics.notificationAsync(
      allOk ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    );
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
  }, [activeServer]);

  const confirmAndExecute = useCallback((msgId: string, plan: Plan) => {
    const destructive = plan.operations.filter((o) => o.destructive);
    if (destructive.length > 0) {
      const names = destructive.map((d) => d.resourceName ?? d.description).join(', ');
      Alert.alert(
        '⚠ Destructive Actions',
        `This plan includes destructive operations that cannot be undone:\n\n${names}\n\nAre you sure?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Execute', style: 'destructive', onPress: () => executePlan(msgId, plan) },
        ],
      );
    } else {
      executePlan(msgId, plan);
    }
  }, [executePlan]);

  // ─── New conversation ─────────────────────────────────────────────────────

  const startNewConversation = useCallback(() => {
    if (conversationId !== null) {
      Alert.alert(
        'New Conversation',
        'Would you like to delete the current conversation and its history, or just start a new one?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Keep History',
            onPress: () => {
              setMessages([WELCOME_MSG]);
              setConversationId(null);
            },
          },
          {
            text: 'Delete History',
            style: 'destructive',
            onPress: () => {
              const idToDelete = conversationId;
              setMessages([WELCOME_MSG]);
              setConversationId(null);
              api.conversations.delete(idToDelete).catch(() => {
                // Non-critical — history already cleared from view
              });
            },
          },
        ],
      );
    } else {
      setMessages([WELCOME_MSG]);
      setConversationId(null);
    }
  }, [conversationId]);

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      {/* Header */}
      <View style={[styles.header, { backgroundColor: colors.background, borderBottomColor: colors.border, paddingTop: topPad + 12 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <View style={[styles.aiDot, { backgroundColor: colors.primary }]} />
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>AI Assistant</Text>
        </View>
        <TouchableOpacity
          onPress={startNewConversation}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Feather name="plus-square" size={20} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>

      {!activeServer ? (
        <View style={styles.noServer}>
          <Feather name="server" size={40} color={colors.mutedForeground} />
          <Text style={[styles.noServerText, { color: colors.mutedForeground }]}>No server selected</Text>
        </View>
      ) : loadingConversation ? (
        <View style={styles.noServer}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.noServerText, { color: colors.mutedForeground }]}>Loading conversation…</Text>
        </View>
      ) : (
        <>
          <ScrollView
            ref={scrollRef}
            style={styles.messages}
            contentContainerStyle={[styles.messagesContent, { paddingBottom: insets.bottom + 80 }]}
            showsVerticalScrollIndicator={false}
          >
            {messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                msg={msg}
                colors={colors}
                isExecuting={executingPlanId === msg.id}
                onApprove={() => msg.plan && confirmAndExecute(msg.id, msg.plan)}
                onDismiss={() => setMessages((prev) => prev.filter((m) => m.id !== msg.id))}
              />
            ))}
            {loading && (
              <View style={styles.typingRow}>
                <View style={[styles.typingBubble, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.typingText, { color: colors.mutedForeground }]}>Thinking…</Text>
                </View>
              </View>
            )}
          </ScrollView>

          {/* Input bar */}
          <View style={[styles.inputBar, { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: insets.bottom + 8 }]}>
            <TextInput
              style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground }]}
              placeholder="Describe what you want to do…"
              placeholderTextColor={colors.mutedForeground}
              value={input}
              onChangeText={setInput}
              multiline
              returnKeyType="send"
              blurOnSubmit={false}
              onSubmitEditing={sendMessage}
            />
            <TouchableOpacity
              style={[styles.sendBtn, { backgroundColor: colors.primary, opacity: !input.trim() || loading ? 0.4 : 1 }]}
              onPress={sendMessage}
              disabled={!input.trim() || loading}
            >
              <Feather name="send" size={18} color="#000" />
            </TouchableOpacity>
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

function MessageBubble({
  msg,
  colors,
  isExecuting,
  onApprove,
  onDismiss,
}: {
  msg: ChatMessage;
  colors: ReturnType<typeof useColors>;
  isExecuting: boolean;
  onApprove: () => void;
  onDismiss: () => void;
}) {
  if (msg.role === 'user') {
    return (
      <View style={styles.userRow}>
        <View style={[styles.userBubble, { backgroundColor: colors.primary }]}>
          <Text style={styles.userText}>{msg.content}</Text>
        </View>
      </View>
    );
  }

  if (msg.role === 'plan' && msg.plan && !msg.historical) {
    const plan = msg.plan;
    const executed = !!msg.executionResults;
    return (
      <View style={[styles.planCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.planHeader}>
          <View style={[styles.planBadge, { backgroundColor: `${colors.primary}20`, borderColor: `${colors.primary}40` }]}>
            <Feather name="zap" size={12} color={colors.primary} />
            <Text style={[styles.planBadgeText, { color: colors.primary }]}>AI Plan</Text>
          </View>
          {!executed && (
            <TouchableOpacity onPress={onDismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Feather name="x" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>
          )}
        </View>
        <Text style={[styles.planIntent, { color: colors.foreground }]}>{plan.intent}</Text>
        <Text style={[styles.planSummary, { color: colors.mutedForeground }]}>{plan.summary}</Text>

        {/* Operation list */}
        <View style={[styles.opList, { borderColor: colors.border }]}>
          {plan.operations.map((op, i) => {
            const result = msg.executionResults?.find((r) => r.operationId === op.id);
            return (
              <View key={op.id} style={[styles.opRow, i < plan.operations.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
                <View style={[styles.opDot, {
                  backgroundColor: result
                    ? result.ok ? `${colors.primary}20` : `${colors.red}20`
                    : `${colors.mutedForeground}20`,
                  borderColor: result
                    ? result.ok ? `${colors.primary}40` : `${colors.red}40`
                    : `${colors.mutedForeground}30`,
                }]}>
                  {result ? (
                    <Feather name={result.ok ? 'check' : 'x'} size={10} color={result.ok ? colors.primary : colors.red} />
                  ) : (
                    <Text style={[styles.opNum, { color: colors.mutedForeground }]}>{i + 1}</Text>
                  )}
                </View>
                <View style={styles.opBody}>
                  <Text style={[styles.opDesc, { color: colors.foreground }]}>{op.description}</Text>
                  <View style={styles.opMeta}>
                    <Text style={[styles.opType, { color: colors.mutedForeground }]}>{op.type}</Text>
                    {op.destructive && (
                      <View style={[styles.destructiveTag, { backgroundColor: `${colors.red}18`, borderColor: `${colors.red}30` }]}>
                        <Text style={[styles.destructiveTagText, { color: colors.red }]}>destructive</Text>
                      </View>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </View>

        {!executed && (
          <View style={styles.planActions}>
            <TouchableOpacity
              style={[styles.approveBtn, { backgroundColor: colors.primary, opacity: isExecuting ? 0.6 : 1 }]}
              onPress={onApprove}
              disabled={isExecuting}
            >
              {isExecuting ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Feather name="check-circle" size={16} color="#000" />
              )}
              <Text style={styles.approveBtnText}>{isExecuting ? 'Executing…' : 'Approve & Run'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelBtn} onPress={onDismiss}>
              <Text style={[styles.cancelBtnText, { color: colors.mutedForeground }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}
        {executed && (
          <Text style={[styles.executedLabel, { color: colors.primary }]}>
            ✓ Executed · {msg.executionResults!.filter((r) => r.ok).length}/{msg.executionResults!.length} succeeded
          </Text>
        )}
      </View>
    );
  }

  if (msg.role === 'result') {
    return (
      <View style={[styles.resultBubble, { backgroundColor: `${colors.primary}12`, borderColor: `${colors.primary}30` }]}>
        <Feather name="check-circle" size={16} color={colors.primary} />
        <Text style={[styles.resultText, { color: colors.primary }]}>{msg.content}</Text>
      </View>
    );
  }

  if (msg.role === 'error') {
    return (
      <View style={[styles.errorBubble, { backgroundColor: `${colors.red}12`, borderColor: `${colors.red}30` }]}>
        <Feather name="alert-circle" size={16} color={colors.red} />
        <Text style={[styles.errorText, { color: colors.red }]}>{msg.content}</Text>
      </View>
    );
  }

  // assistant (including plan summaries restored from DB as text bubbles)
  return (
    <View style={styles.assistantRow}>
      <View style={[styles.assistantBubble, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.assistantText, { color: colors.foreground }]}>{msg.content}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1 },
  headerCenter: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  aiDot: { width: 8, height: 8, borderRadius: 4 },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 18 },
  noServer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  noServerText: { fontFamily: 'Inter_400Regular', fontSize: 15 },
  messages: { flex: 1 },
  messagesContent: { padding: 16, gap: 12 },
  userRow: { alignItems: 'flex-end' },
  userBubble: { maxWidth: '80%', borderRadius: 18, borderBottomRightRadius: 4, padding: 12 },
  userText: { fontFamily: 'Inter_400Regular', fontSize: 15, color: '#000' },
  assistantRow: { alignItems: 'flex-start' },
  assistantBubble: { maxWidth: '85%', borderRadius: 18, borderBottomLeftRadius: 4, padding: 12, borderWidth: 1 },
  assistantText: { fontFamily: 'Inter_400Regular', fontSize: 15, lineHeight: 22 },
  typingRow: { alignItems: 'flex-start' },
  typingBubble: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 18, borderBottomLeftRadius: 4, padding: 12, borderWidth: 1 },
  typingText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
  planCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 10 },
  planHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  planBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 8, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  planBadgeText: { fontFamily: 'Inter_600SemiBold', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },
  planIntent: { fontFamily: 'Inter_700Bold', fontSize: 15 },
  planSummary: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20 },
  opList: { borderRadius: 10, borderWidth: 1, overflow: 'hidden' },
  opRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 },
  opDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  opNum: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  opBody: { flex: 1 },
  opDesc: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  opMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  opType: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  destructiveTag: { borderRadius: 6, borderWidth: 1, paddingHorizontal: 5, paddingVertical: 1 },
  destructiveTagText: { fontFamily: 'Inter_600SemiBold', fontSize: 10, textTransform: 'uppercase' },
  planActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  approveBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  approveBtnText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: '#000' },
  cancelBtn: { padding: 8 },
  cancelBtnText: { fontFamily: 'Inter_500Medium', fontSize: 14 },
  executedLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  resultBubble: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: 1, padding: 12 },
  resultText: { fontFamily: 'Inter_500Medium', fontSize: 14, flex: 1 },
  errorBubble: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: 1, padding: 12 },
  errorText: { fontFamily: 'Inter_500Medium', fontSize: 14, flex: 1 },
  inputBar: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1 },
  input: { flex: 1, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontFamily: 'Inter_400Regular', fontSize: 15, maxHeight: 120 },
  sendBtn: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
});
