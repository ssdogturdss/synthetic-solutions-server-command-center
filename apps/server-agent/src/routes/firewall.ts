import { Router, type IRouter } from "express";
import { runCommand } from "../lib/runner.js";
import { z } from "zod";

const router: IRouter = Router();

// GET /firewall/status
router.get("/firewall/status", async (_req, res): Promise<void> => {
  const result = await runCommand("ufw status verbose");
  res.json({ raw: result.stdout, enabled: !result.stdout.includes("Status: inactive") });
});

// POST /firewall/rule
router.post("/firewall/rule", async (req, res): Promise<void> => {
  const Schema = z.object({
    action: z.enum(["allow", "deny"]),
    port: z.number().int().min(1).max(65535),
    protocol: z.enum(["tcp", "udp", "any"]).default("tcp"),
    from: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { action, port, protocol, from } = parsed.data;
  const fromPart = from ? ` from ${from}` : "";
  const protoPart = protocol !== "any" ? `/${protocol}` : "";
  const command = `ufw ${action}${fromPart} ${port}${protoPart}`;

  const result = await runCommand(command);
  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr }); return;
  }
  res.json({ ok: true, rule: command });
});

export default router;
