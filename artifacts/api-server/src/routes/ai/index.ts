import { Router, type IRouter } from "express";
import { db, serversTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { openai } from "@workspace/integrations-openai-ai-server";

const router: IRouter = Router();

function param(p: string | string[]): string {
  return Array.isArray(p) ? p[0] : p;
}

// ─── AI plan system prompt ────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are Synthetic Solutions Server AI Assistant — a precise, safety-first infrastructure copilot.

Your job: parse the user's natural-language request and produce a structured JSON execution plan.

RULES:
1. Output ONLY a valid JSON object — no markdown, no prose, no explanation outside JSON.
2. NEVER fabricate results. The plan is only executed after user confirmation.
3. All destructive actions (delete, stop, wipe, restart) MUST be tagged "destructive": true and include the exact resource name in "resourceName".
4. Every operation must map to a known API endpoint. Unknown operations → use "type": "unsupported".
5. Keep operations minimal and ordered. If you're unsure, ask for clarification with "type": "clarify".

AVAILABLE OPERATIONS:
- vm.create → POST /api/servers/:serverId/vms  (payload: name, cpuCount, ramMb, diskGb)
- vm.start / vm.stop / vm.restart / vm.delete → POST|DELETE /api/servers/:serverId/vms/:id/:action
- docker.pull → POST /api/servers/:serverId/docker/images/pull (payload: image)
- docker.stop / docker.start / docker.restart / docker.remove → POST /api/servers/:serverId/docker/containers/:id/:action
- app.deploy → POST /api/servers/:serverId/applications (payload: name, source, deploymentType)
- app.start / app.stop / app.restart / app.redeploy → POST /api/servers/:serverId/applications/:id/:action
- nginx.reload → POST /api/servers/:serverId/nginx/reload
- backup.create → POST /api/servers/:serverId/backups (payload: name, type, destinationType)
- service.start / service.stop / service.restart → POST /api/servers/:serverId/system/services/:name/:action
- clarify → ask user for more information
- unsupported → operation not available

OUTPUT FORMAT:
{
  "intent": "<one-line description of what the user wants>",
  "operations": [
    {
      "id": "op-1",
      "type": "vm.create",
      "description": "Human-readable description of this step",
      "destructive": false,
      "resourceName": null,
      "endpoint": "/api/servers/:serverId/vms",
      "method": "POST",
      "payload": { "name": "myvm", "cpuCount": 2, "ramMb": 4096, "diskGb": 20 }
    }
  ],
  "summary": "One-paragraph plain-English summary of what will happen if approved",
  "requiresConfirmation": false,
  "clarifyQuestion": null
}`;

// POST /api/servers/:serverId/ai/plan
router.post(
  "/servers/:serverId/ai/plan",
  requireAuth,
  requireRole("OWNER", "ADMIN", "OPERATOR"),
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const serverId = parseInt(param(req.params.serverId), 10);
    if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

    const Schema = z.object({
      message: z.string().min(1).max(2000),
      history: z.array(z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      })).max(20).optional(),
    });
    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

    // Verify server ownership
    const [server] = await db.select({ id: serversTable.id, name: serversTable.name, status: serversTable.status })
      .from(serversTable)
      .where(and(eq(serversTable.id, serverId), eq(serversTable.ownerId, user.sub)))
      .limit(1);
    if (!server) { res.status(404).json({ error: "Server not found" }); return; }

    const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: SYSTEM_PROMPT },
      ...(parsed.data.history ?? []),
      {
        role: "user",
        content: `Server: "${server.name}" (ID: ${serverId}, status: ${server.status})\n\nRequest: ${parsed.data.message}`,
      },
    ];

    try {
      const completion = await openai.chat.completions.create({
        model: "gpt-5.6-luna",
        max_completion_tokens: 2048,
        messages,
      });

      const raw = completion.choices[0]?.message?.content ?? "{}";

      let plan: unknown;
      try {
        plan = JSON.parse(raw);
      } catch {
        res.status(422).json({ error: "AI returned invalid JSON", raw });
        return;
      }

      await logAuditEvent({
        userId: user.sub,
        serverId,
        action: "ai.plan",
        targetType: "server",
        targetId: String(serverId),
        result: "SUCCESS",
        req,
      });

      res.json({ plan, serverId });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `AI service error: ${msg}` });
    }
  },
);

// POST /api/servers/:serverId/ai/execute
router.post(
  "/servers/:serverId/ai/execute",
  requireAuth,
  requireRole("OWNER", "ADMIN", "OPERATOR"),
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const serverId = parseInt(param(req.params.serverId), 10);
    if (isNaN(serverId)) { res.status(400).json({ error: "Invalid serverId" }); return; }

    const Schema = z.object({
      operation: z.object({
        id: z.string(),
        type: z.string(),
        endpoint: z.string().regex(/^\/api\//),
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
        payload: z.record(z.unknown()).optional(),
        destructive: z.boolean().optional(),
        resourceName: z.string().nullable().optional(),
      }),
      confirmed: z.boolean(),
    });

    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

    const { operation, confirmed } = parsed.data;
    if (operation.destructive && !confirmed) {
      res.status(400).json({ error: "Destructive operations require confirmed:true" });
      return;
    }

    // Verify server ownership
    const [server] = await db.select({ id: serversTable.id })
      .from(serversTable)
      .where(and(eq(serversTable.id, serverId), eq(serversTable.ownerId, user.sub)))
      .limit(1);
    if (!server) { res.status(404).json({ error: "Server not found" }); return; }

    // Substitute :serverId in endpoint
    const resolvedEndpoint = operation.endpoint.replace(":serverId", String(serverId));

    // Validate endpoint is server-scoped
    if (!resolvedEndpoint.startsWith(`/api/servers/${serverId}/`)) {
      res.status(400).json({ error: "Operation endpoint must be scoped to this server" });
      return;
    }
    if (/\.\./.test(resolvedEndpoint)) {
      res.status(400).json({ error: "Invalid endpoint path" });
      return;
    }

    const baseUrl = `http://localhost:${process.env["PORT"]}`;
    const token = req.headers.authorization;

    const fetchRes = await fetch(`${baseUrl}${resolvedEndpoint}`, {
      method: operation.method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: token } : {}),
      },
      body: operation.payload && operation.method !== "GET" && operation.method !== "DELETE"
        ? JSON.stringify(operation.payload)
        : undefined,
    });

    const responseBody = fetchRes.status === 204 ? null : await fetchRes.json().catch(() => null);

    await logAuditEvent({
      userId: user.sub,
      serverId,
      action: `ai.execute.${operation.type}`,
      targetType: "operation",
      targetId: operation.id,
      result: fetchRes.ok ? "SUCCESS" : "FAILURE",
      req,
    });

    res.status(fetchRes.status).json({
      operationId: operation.id,
      status: fetchRes.status,
      ok: fetchRes.ok,
      body: responseBody,
    });
  },
);

export default router;
