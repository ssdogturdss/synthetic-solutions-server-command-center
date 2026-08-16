import { Router, type IRouter } from "express";
import { db, credentialsStoreTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { encryptSecret, decryptSecret } from "../../lib/crypto";
import { logAuditEvent } from "../../lib/audit";

const router: IRouter = Router();

// GET /api/credentials
router.get("/credentials", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const creds = await db.select({
    id: credentialsStoreTable.id,
    name: credentialsStoreTable.name,
    service: credentialsStoreTable.service,
    serverId: credentialsStoreTable.serverId,
    createdAt: credentialsStoreTable.createdAt,
    updatedAt: credentialsStoreTable.updatedAt,
  }).from(credentialsStoreTable).where(eq(credentialsStoreTable.userId, user.sub));
  res.json(creds);
});

// POST /api/credentials
router.post("/credentials", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const Schema = z.object({
    name: z.string().min(1),
    service: z.string().min(1),
    value: z.string().min(1),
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
    userId: user.sub,
    serverId: parsed.data.serverId,
  }).returning({
    id: credentialsStoreTable.id,
    name: credentialsStoreTable.name,
    service: credentialsStoreTable.service,
    serverId: credentialsStoreTable.serverId,
    createdAt: credentialsStoreTable.createdAt,
  });

  await logAuditEvent({ userId: user.sub, action: "credential.create", targetType: "credential", targetId: String(cred.id), req });
  res.status(201).json(cred);
});

// DELETE /api/credentials/:id
router.delete("/credentials/:id", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthenticatedRequest).user;
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(raw, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [deleted] = await db.delete(credentialsStoreTable)
    .where(and(eq(credentialsStoreTable.id, id), eq(credentialsStoreTable.userId, user.sub)))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Credential not found" }); return; }

  await logAuditEvent({ userId: user.sub, action: "credential.delete", targetType: "credential", targetId: String(id), req });
  res.sendStatus(204);
});

export default router;
