import { Router, type IRouter } from "express";
import { db, credentialsStoreTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, type AuthenticatedRequest } from "../../middlewares/auth";
import { encryptSecret, decryptSecret } from "../../lib/crypto";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

function param(p: string | string[]): string {
  return Array.isArray(p) ? p[0] : p;
}

const SAFE_COLS = {
  id: credentialsStoreTable.id,
  name: credentialsStoreTable.name,
  service: credentialsStoreTable.service,
  serverId: credentialsStoreTable.serverId,
  createdAt: credentialsStoreTable.createdAt,
  updatedAt: credentialsStoreTable.updatedAt,
} as const;

// GET /api/credentials
router.get("/credentials", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const creds = await db.select(SAFE_COLS)
    .from(credentialsStoreTable)
    .where(eq(credentialsStoreTable.userId, user.sub));
  res.json(creds);
});

// POST /api/credentials
router.post("/credentials", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const Schema = z.object({
    name: z.string().min(1).max(100),
    service: z.string().min(1).max(80),
    value: z.string().min(1).max(8000),
    serverId: z.number().int().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { encrypted, iv } = encryptSecret(parsed.data.value);
  const [cred] = await db.insert(credentialsStoreTable).values({
    name: parsed.data.name,
    service: parsed.data.service,
    encryptedValue: encrypted,
    iv,
    serverId: parsed.data.serverId,
    userId: user.sub,
  }).returning({
    id: credentialsStoreTable.id,
    name: credentialsStoreTable.name,
    service: credentialsStoreTable.service,
    serverId: credentialsStoreTable.serverId,
    createdAt: credentialsStoreTable.createdAt,
    updatedAt: credentialsStoreTable.updatedAt,
  });

  await logAuditEvent({ userId: user.sub, action: "credential.create", targetType: "credential", targetId: String(cred.id), result: "SUCCESS", req });
  res.status(201).json(cred);
});

// GET /api/credentials/:id — masked value peek
router.get("/credentials/:id", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [cred] = await db.select().from(credentialsStoreTable)
    .where(and(eq(credentialsStoreTable.id, id), eq(credentialsStoreTable.userId, user.sub)))
    .limit(1);
  if (!cred) { res.status(404).json({ error: "Credential not found" }); return; }

  const raw = decryptSecret(cred.encryptedValue, cred.iv);
  const masked = raw.length > 4 ? raw.slice(0, 4) + "•".repeat(Math.min(raw.length - 4, 20)) : "••••";

  res.json({
    id: cred.id,
    name: cred.name,
    service: cred.service,
    serverId: cred.serverId,
    maskedValue: masked,
    createdAt: cred.createdAt,
    updatedAt: cred.updatedAt,
  });
});

// POST /api/credentials/:id/rotate
router.post("/credentials/:id/rotate", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const Schema = z.object({ value: z.string().min(1).max(8000) });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [existing] = await db.select({ id: credentialsStoreTable.id })
    .from(credentialsStoreTable)
    .where(and(eq(credentialsStoreTable.id, id), eq(credentialsStoreTable.userId, user.sub)))
    .limit(1);
  if (!existing) { res.status(404).json({ error: "Credential not found" }); return; }

  const { encrypted, iv } = encryptSecret(parsed.data.value);
  await db.update(credentialsStoreTable)
    .set({ encryptedValue: encrypted, iv, updatedAt: new Date() })
    .where(eq(credentialsStoreTable.id, id));

  await logAuditEvent({ userId: user.sub, action: "credential.rotate", targetType: "credential", targetId: String(id), result: "SUCCESS", req });
  res.json({ ok: true });
});

// DELETE /api/credentials/:id
router.delete("/credentials/:id", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const id = parseInt(param(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [existing] = await db.select({ id: credentialsStoreTable.id })
    .from(credentialsStoreTable)
    .where(and(eq(credentialsStoreTable.id, id), eq(credentialsStoreTable.userId, user.sub)))
    .limit(1);
  if (!existing) { res.status(404).json({ error: "Credential not found" }); return; }

  await db.delete(credentialsStoreTable).where(eq(credentialsStoreTable.id, id));
  await logAuditEvent({ userId: user.sub, action: "credential.delete", targetType: "credential", targetId: String(id), result: "SUCCESS", req });
  res.status(204).send();
});

export default router;
