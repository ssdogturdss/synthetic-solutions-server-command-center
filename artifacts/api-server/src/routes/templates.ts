/**
 * GET /api/templates — returns the curated app template list.
 * No server ownership required; templates are global config, not per-server data.
 */
import { Router } from "express";
import { requireAuth } from "../middlewares/auth";
import { listTemplates } from "../lib/templates";
import type { Request, Response } from "express";

const router = Router();

router.get("/templates", requireAuth, (_req: Request, res: Response): void => {
  res.json(listTemplates());
});

export default router;
