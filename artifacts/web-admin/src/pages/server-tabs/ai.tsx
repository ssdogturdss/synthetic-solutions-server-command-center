import { useState, useRef, useEffect, useCallback } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Send, Loader2, Bot, User, Play, AlertTriangle, Check, X, ChevronDown, ChevronUp,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ── Types ──────────────────────────────────────────────────────────────────────

interface AiOperation {
  id: string;
  type: string;
  description: string;
  destructive: boolean;
  resourceName: string | null;
  endpoint: string;
  method: string;
  payload?: Record<string, unknown>;
}

interface AiPlan {
  intent: string;
  operations: AiOperation[];
  summary: string;
  requiresConfirmation: boolean;
  clarifyQuestion: string | null;
}

type OperationStatus = 'pending' | 'running' | 'success' | 'error';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  plan?: AiPlan;
  operationStatuses?: Record<string, OperationStatus>;
  operationErrors?: Record<string, string>;
}

type HistoryEntry = { role: 'user' | 'assistant'; content: string };

const API_BASE = '';

function authHeaders(token: string) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function ServerAI({ serverId }: { serverId: number }) {
  const { token } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: 'I\'m your server AI assistant. Describe what you want to do in plain English and I\'ll build an execution plan for you to review before anything runs.',
    },
  ]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Build history array for the AI (exclude welcome message)
  const buildHistory = useCallback((): HistoryEntry[] => {
    return messages
      .filter(m => m.id !== 'welcome')
      .map(m => ({ role: m.role, content: m.content }));
  }, [messages]);

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || isSending || !token) return;

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setIsSending(true);

    try {
      const history = buildHistory();
      const res = await fetch(`${API_BASE}/api/servers/${serverId}/ai/plan`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ message: text, history }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' })) as { error?: string };
        const errMsg: ChatMessage = {
          id: crypto.randomUUID(), role: 'assistant',
          content: `Error: ${err.error ?? res.statusText}`,
        };
        setMessages(prev => [...prev, errMsg]);
        return;
      }

      const data = await res.json() as { plan: AiPlan };
      const plan = data.plan;

      const clarify = plan.clarifyQuestion;
      if (clarify) {
        setMessages(prev => [...prev, {
          id: crypto.randomUUID(), role: 'assistant', content: clarify,
        }]);
        return;
      }

      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: plan.summary,
        plan,
        operationStatuses: Object.fromEntries(plan.operations.map(op => [op.id, 'pending' as OperationStatus])),
        operationErrors: {},
      };
      setMessages(prev => [...prev, assistantMsg]);
    } catch (err) {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(), role: 'assistant',
        content: `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`,
      }]);
    } finally {
      setIsSending(false);
      textareaRef.current?.focus();
    }
  }, [input, isSending, token, serverId, buildHistory]);

  const executeOperation = useCallback(async (
    msgId: string, operation: AiOperation, confirmed: boolean,
  ) => {
    if (!token) return;

    // Mark as running
    setMessages(prev => prev.map(m => m.id !== msgId ? m : {
      ...m,
      operationStatuses: { ...m.operationStatuses, [operation.id]: 'running' },
    }));

    try {
      const res = await fetch(`${API_BASE}/api/servers/${serverId}/ai/execute`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ operation, confirmed }),
      });

      const status: OperationStatus = res.ok ? 'success' : 'error';
      const body = res.status !== 204 ? await res.json().catch(() => null) : null;
      const errorText = !res.ok
        ? ((body as { error?: string } | null)?.error ?? res.statusText)
        : undefined;

      setMessages(prev => prev.map(m => m.id !== msgId ? m : {
        ...m,
        operationStatuses: { ...m.operationStatuses, [operation.id]: status },
        operationErrors: errorText
          ? { ...m.operationErrors, [operation.id]: errorText }
          : m.operationErrors,
      }));
    } catch (err) {
      setMessages(prev => prev.map(m => m.id !== msgId ? m : {
        ...m,
        operationStatuses: { ...m.operationStatuses, [operation.id]: 'error' },
        operationErrors: {
          ...m.operationErrors,
          [operation.id]: err instanceof Error ? err.message : 'Network error',
        },
      }));
    }
  }, [token, serverId]);

  const executeAll = useCallback(async (msg: ChatMessage) => {
    if (!msg.plan) return;
    for (const op of msg.plan.operations) {
      const status = msg.operationStatuses?.[op.id];
      if (status !== 'pending') continue;
      await executeOperation(msg.id, op, true);
    }
  }, [executeOperation]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  return (
    <div className="flex flex-col h-full absolute inset-0">
      {/* Message thread */}
      <ScrollArea className="flex-1 px-4 py-4">
        <div className="space-y-4 max-w-3xl mx-auto">
          {messages.map(msg => (
            <MessageBubble
              key={msg.id}
              msg={msg}
              onExecuteOp={executeOperation}
              onExecuteAll={executeAll}
            />
          ))}
          {isSending && (
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <Bot className="w-4 h-4" />
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Thinking…</span>
            </div>
          )}
          <div ref={scrollRef} />
        </div>
      </ScrollArea>

      {/* Input */}
      <div className="shrink-0 border-t border-border px-4 py-3 bg-card">
        <div className="max-w-3xl mx-auto flex gap-2 items-end">
          <Textarea
            ref={textareaRef}
            placeholder="Describe what you want to do… (Enter to send, Shift+Enter for newline)"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            className="resize-none flex-1 bg-background text-sm"
          />
          <Button
            onClick={() => void sendMessage()}
            disabled={!input.trim() || isSending}
            size="icon"
            className="h-[4.5rem] w-10 shrink-0"
          >
            {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground text-center mt-2 max-w-3xl mx-auto">
          AI plans are shown for review before execution. Destructive actions require explicit confirmation.
        </p>
      </div>
    </div>
  );
}

// ── MessageBubble ─────────────────────────────────────────────────────────────

function MessageBubble({
  msg, onExecuteOp, onExecuteAll,
}: {
  msg: ChatMessage;
  onExecuteOp: (msgId: string, op: AiOperation, confirmed: boolean) => void;
  onExecuteAll: (msg: ChatMessage) => void;
}) {
  const isUser = msg.role === 'user';

  return (
    <div className={cn('flex gap-3', isUser && 'flex-row-reverse')}>
      {/* Avatar */}
      <div className={cn(
        'w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5',
        isUser ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground',
      )}>
        {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
      </div>

      {/* Content */}
      <div className={cn('flex flex-col gap-2 max-w-[85%]', isUser && 'items-end')}>
        <div className={cn(
          'rounded-xl px-4 py-2.5 text-sm leading-relaxed',
          isUser
            ? 'bg-primary text-primary-foreground rounded-tr-sm'
            : 'bg-muted text-foreground rounded-tl-sm',
        )}>
          {msg.content}
        </div>

        {/* Plan card */}
        {msg.plan && (
          <PlanCard
            msg={msg}
            onExecuteOp={onExecuteOp}
            onExecuteAll={onExecuteAll}
          />
        )}
      </div>
    </div>
  );
}

// ── PlanCard ──────────────────────────────────────────────────────────────────

function PlanCard({
  msg, onExecuteOp, onExecuteAll,
}: {
  msg: ChatMessage;
  onExecuteOp: (msgId: string, op: AiOperation, confirmed: boolean) => void;
  onExecuteAll: (msg: ChatMessage) => void;
}) {
  const plan = msg.plan!;
  const [expanded, setExpanded] = useState(true);
  const [confirming, setConfirming] = useState<string | null>(null);

  const allDone = plan.operations.every(
    op => msg.operationStatuses?.[op.id] === 'success' || msg.operationStatuses?.[op.id] === 'error',
  );
  const anyPending = plan.operations.some(op => msg.operationStatuses?.[op.id] === 'pending');
  const hasDestructive = plan.operations.some(op => op.destructive);

  const handleExecuteOp = (op: AiOperation) => {
    if (op.destructive) {
      setConfirming(op.id);
    } else {
      onExecuteOp(msg.id, op, false);
    }
  };

  const handleConfirmed = (op: AiOperation) => {
    setConfirming(null);
    onExecuteOp(msg.id, op, true);
  };

  return (
    <Card className="w-full border border-border/60 bg-background/50 overflow-hidden">
      {/* Plan header */}
      <div
        className="flex items-center justify-between px-4 py-3 border-b border-border/60 cursor-pointer hover:bg-muted/50 transition-colors"
        onClick={() => setExpanded(e => !e)}
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Execution Plan</span>
          <Badge variant="outline" className="text-xs">{plan.operations.length} op{plan.operations.length !== 1 ? 's' : ''}</Badge>
          {plan.requiresConfirmation || hasDestructive
            ? <Badge variant="destructive" className="text-xs gap-1"><AlertTriangle className="w-3 h-3" />Destructive</Badge>
            : null}
        </div>
        <div className="flex items-center gap-2">
          {anyPending && !allDone && (
            <Button
              size="sm"
              variant="default"
              className="h-7 text-xs gap-1"
              onClick={e => { e.stopPropagation(); onExecuteAll(msg); }}
            >
              <Play className="w-3 h-3" /> Execute All
            </Button>
          )}
          {expanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
        </div>
      </div>

      {/* Operations list */}
      {expanded && (
        <CardContent className="p-0">
          {plan.operations.length === 0 ? (
            <p className="text-xs text-muted-foreground px-4 py-3">No operations to execute.</p>
          ) : (
            <div className="divide-y divide-border/40">
              {plan.operations.map(op => {
                const status = msg.operationStatuses?.[op.id] ?? 'pending';
                const errText = msg.operationErrors?.[op.id];
                const isConfirmingThis = confirming === op.id;

                return (
                  <div key={op.id} className="px-4 py-3 flex items-start gap-3">
                    {/* Status icon */}
                    <div className="mt-0.5 shrink-0">
                      {status === 'pending' && <div className="w-4 h-4 rounded-full border-2 border-muted-foreground/40" />}
                      {status === 'running' && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
                      {status === 'success' && <Check className="w-4 h-4 text-primary" />}
                      {status === 'error' && <X className="w-4 h-4 text-destructive" />}
                    </div>

                    {/* Op description */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <code className="text-xs bg-muted px-1.5 py-0.5 rounded font-mono">{op.type}</code>
                        {op.destructive && (
                          <Badge variant="destructive" className="text-xs py-0 gap-1">
                            <AlertTriangle className="w-2.5 h-2.5" /> destructive
                          </Badge>
                        )}
                        {op.resourceName && (
                          <span className="text-xs text-muted-foreground font-mono">{op.resourceName}</span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">{op.description}</p>
                      {errText && (
                        <p className="text-xs text-destructive mt-1">{errText}</p>
                      )}

                      {/* Confirm destructive dialog (inline) */}
                      {isConfirmingThis && (
                        <div className="mt-2 p-2 bg-destructive/10 border border-destructive/30 rounded-md space-y-2">
                          <p className="text-xs text-destructive font-medium">
                            ⚠️ This operation is destructive
                            {op.resourceName ? ` and will affect "${op.resourceName}"` : ''}. Are you sure?
                          </p>
                          <div className="flex gap-2">
                            <Button size="sm" variant="destructive" className="h-6 text-xs"
                              onClick={() => handleConfirmed(op)}>
                              Yes, execute
                            </Button>
                            <Button size="sm" variant="outline" className="h-6 text-xs"
                              onClick={() => setConfirming(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Execute button */}
                    {status === 'pending' && !isConfirmingThis && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs shrink-0 gap-1"
                        onClick={() => handleExecuteOp(op)}
                      >
                        <Play className="w-3 h-3" /> Run
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
