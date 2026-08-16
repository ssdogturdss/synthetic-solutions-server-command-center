import { Router, type IRouter } from "express";
import Docker from "dockerode";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();
const docker = new Docker({ socketPath: "/var/run/docker.sock" });

// GET /docker/containers
router.get("/docker/containers", async (req, res): Promise<void> => {
  const all = req.query.all === "true";
  const containers = await docker.listContainers({ all });
  res.json(containers.map((c) => ({
    id: c.Id,
    names: c.Names,
    image: c.Image,
    status: c.Status,
    state: c.State,
    ports: c.Ports,
    created: c.Created,
  })));
});

// POST /docker/containers/:id/:action
router.post("/docker/containers/:id/:action", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const action = Array.isArray(req.params.action) ? req.params.action[0] : req.params.action;

  const allowedActions = ["start", "stop", "restart", "remove", "pause", "unpause"];
  if (!allowedActions.includes(action)) {
    res.status(400).json({ error: `Invalid action` }); return;
  }

  try {
    const container = docker.getContainer(id);
    if (action === "start") await container.start();
    else if (action === "stop") await container.stop();
    else if (action === "restart") await container.restart();
    else if (action === "remove") await container.remove({ force: true });
    else if (action === "pause") await container.pause();
    else if (action === "unpause") await container.unpause();
    res.json({ ok: true, id, action });
  } catch (err) {
    logger.error({ err, id, action }, "Docker container action failed");
    res.status(500).json({ error: String(err) });
  }
});

// GET /docker/containers/:id/logs
router.get("/docker/containers/:id/logs", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const tail = Math.min(parseInt(req.query.tail as string || "200", 10), 2000);

  try {
    const container = docker.getContainer(id);
    const logs = await container.logs({ stdout: true, stderr: true, tail });
    res.json({ logs: logs.toString() });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /docker/containers/:id/stats
router.get("/docker/containers/:id/stats", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  try {
    const container = docker.getContainer(id);
    const stats = await container.stats({ stream: false });
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /docker/images
router.get("/docker/images", async (_req, res): Promise<void> => {
  const images = await docker.listImages();
  res.json(images.map((i) => ({
    id: i.Id,
    repoTags: i.RepoTags,
    size: i.Size,
    created: i.Created,
  })));
});

// POST /docker/images/pull
router.post("/docker/images/pull", async (req, res): Promise<void> => {
  const { image } = req.body as { image?: string };
  if (!image || typeof image !== "string" || !/^[a-zA-Z0-9/._:-]+$/.test(image)) {
    res.status(400).json({ error: "Invalid image name" }); return;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      docker.pull(image, (err: Error | null, stream: NodeJS.ReadableStream) => {
        if (err) { reject(err); return; }
        docker.modem.followProgress(stream, (err: Error | null) => {
          if (err) reject(err); else resolve();
        });
      });
    });
    res.json({ ok: true, image });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /docker/images/:id
router.delete("/docker/images/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  try {
    const image = docker.getImage(id);
    await image.remove();
    res.json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /docker/volumes
router.get("/docker/volumes", async (_req, res): Promise<void> => {
  const { Volumes } = await docker.listVolumes();
  res.json(Volumes);
});

// GET /docker/networks
router.get("/docker/networks", async (_req, res): Promise<void> => {
  const networks = await docker.listNetworks();
  res.json(networks.map((n) => ({ id: n.Id, name: n.Name, driver: n.Driver, scope: n.Scope })));
});

export default router;
