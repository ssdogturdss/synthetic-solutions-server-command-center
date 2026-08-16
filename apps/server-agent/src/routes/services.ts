import { Router, type IRouter } from "express";
import { runCommand } from "../lib/runner.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();

const WATCHED_SERVICES = [
  "nginx",
  "docker",
  "postgresql",
  "redis-server",
  "ssh",
  "ufw",
  "libvirtd",
];

// GET /services
router.get("/services", async (_req, res): Promise<void> => {
  const results = await Promise.all(
    WATCHED_SERVICES.map(async (svc) => {
      const result = await runCommand(`systemctl is-active ${svc}`);
      return {
        name: svc,
        status: result.stdout.trim() === "active" ? "running" : "stopped",
        raw: result.stdout.trim(),
      };
    }),
  );
  res.json(results);
});

// POST /services/:name/:action
router.post("/services/:name/:action", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  const action = Array.isArray(req.params.action) ? req.params.action[0] : req.params.action;

  const allowedActions = ["start", "stop", "restart", "enable", "disable"];
  if (!allowedActions.includes(action)) {
    res.status(400).json({ error: `Action must be one of: ${allowedActions.join(", ")}` });
    return;
  }

  // Validate service name — alphanumeric, hyphens, dots only
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid service name" });
    return;
  }

  const result = await runCommand(`systemctl ${action} ${name}`);
  logger.info({ service: name, action, exitCode: result.exitCode }, "Service action executed");

  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr || "Command failed", exitCode: result.exitCode });
    return;
  }
  res.json({ ok: true, service: name, action });
});

// GET /services/logs/:name
router.get("/services/logs/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: "Invalid service name" });
    return;
  }

  const lines = parseInt(req.query.lines as string || "100", 10);
  const result = await runCommand(`journalctl -u ${name} -n ${Math.min(lines, 1000)} --no-pager`);
  res.json({ service: name, log: result.stdout, error: result.stderr });
});

export default router;
