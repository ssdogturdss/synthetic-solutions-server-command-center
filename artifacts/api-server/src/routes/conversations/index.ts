import { Router, type IRouter } from "express";
import { db, conversations, messages } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";

const router: IRouter = Router();

function param(p: string | string[]): string {
  return Array.isArray(p) ? p[0] : p;
}

// GET /api/conversations/recent — returns the caller's most recent conversation with messages
// Optional query param: ?limit=N (default 20, max 20) — caps how many messages are returned
router.get(
  "/conversations/recent",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;

    const LimitSchema = z.coerce.number().int().min(1).max(20).default(20);
    const limitResult = LimitSchema.safeParse(req.query["limit"]);
    const msgLimit = limitResult.success ? limitResult.data : 20;

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, user.sub))
      .orderBy(desc(conversations.createdAt))
      .limit(1);

    if (!conv) {
      res.json(null);
      return;
    }

    // Fetch the most recent `msgLimit` messages by selecting in descending order
    // then reversing so the client receives them in chronological order.
    const recentMsgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(desc(messages.createdAt))
      .limit(msgLimit);

    recentMsgs.reverse();

    res.json({ ...conv, messages: recentMsgs });
  },
);

// POST /api/conversations — create a new conversation owned by the caller
router.post(
  "/conversations",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;

    const Schema = z.object({
      title: z.string().min(1).max(200),
    });
    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [conv] = await db
      .insert(conversations)
      .values({ userId: user.sub, title: parsed.data.title })
      .returning();

    res.status(201).json(conv);
  },
);

// GET /api/conversations/:id/messages — list messages (ownership enforced)
router.get(
  "/conversations/:id/messages",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const id = parseInt(param(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid conversation id" });
      return;
    }

    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.userId, user.sub)))
      .limit(1);

    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const msgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(messages.createdAt);

    res.json(msgs);
  },
);

// DELETE /api/conversations/:id — delete a conversation and all its messages (ownership enforced)
router.delete(
  "/conversations/:id",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const id = parseInt(param(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid conversation id" });
      return;
    }

    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.userId, user.sub)))
      .limit(1);

    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    // Messages are cascade-deleted by the DB schema
    await db.delete(conversations).where(eq(conversations.id, id));
    res.status(204).end();
  },
);

// POST /api/conversations/:id/messages — append a message (ownership enforced)
router.post(
  "/conversations/:id/messages",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const id = parseInt(param(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid conversation id" });
      return;
    }

    const Schema = z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string().min(1),
    });
    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.userId, user.sub)))
      .limit(1);

    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const [msg] = await db
      .insert(messages)
      .values({
        conversationId: id,
        role: parsed.data.role,
        content: parsed.data.content,
      })
      .returning();

    res.status(201).json(msg);
  },
);

export default router;
