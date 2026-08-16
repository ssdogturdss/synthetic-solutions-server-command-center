import { Router, type IRouter } from "express";
import { runCommand } from "../lib/runner.js";
import { logger } from "../lib/logger.js";
import { z } from "zod";

const router: IRouter = Router();

function validateVmName(name: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(name) && name.length <= 64;
}

// GET /kvm/vms
router.get("/kvm/vms", async (_req, res): Promise<void> => {
  const listResult = await runCommand("virsh list --all");
  if (listResult.exitCode !== 0) {
    res.status(500).json({ error: listResult.stderr || "virsh list failed" });
    return;
  }

  const lines = listResult.stdout.split("\n").slice(2).filter((l) => l.trim());
  const vms = lines.map((line) => {
    const parts = line.trim().split(/\s+/);
    return {
      id: parts[0] === "-" ? null : parseInt(parts[0] ?? "-1", 10),
      name: parts[1] ?? "",
      state: parts.slice(2).join(" "),
    };
  }).filter((v) => v.name);

  res.json(vms);
});

// GET /kvm/vms/:name
router.get("/kvm/vms/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  const [info, stats] = await Promise.all([
    runCommand(`virsh dominfo ${name}`),
    runCommand(`virsh domstats ${name}`),
  ]);

  if (info.exitCode !== 0) {
    res.status(404).json({ error: info.stderr || "VM not found" });
    return;
  }

  const parseKV = (output: string): Record<string, string> => {
    const result: Record<string, string> = {};
    output.split("\n").forEach((line) => {
      const [key, ...valueParts] = line.split(":");
      if (key && valueParts.length) result[key.trim()] = valueParts.join(":").trim();
    });
    return result;
  };

  res.json({ info: parseKV(info.stdout), stats: parseKV(stats.stdout) });
});

// POST /kvm/vms/:name/:action
router.post("/kvm/vms/:name/:action", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  const action = Array.isArray(req.params.action) ? req.params.action[0] : req.params.action;

  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  const actionMap: Record<string, string> = {
    start: `virsh start ${name}`,
    stop: `virsh shutdown ${name}`,
    destroy: `virsh destroy ${name}`,
    restart: `virsh reboot ${name}`,
    suspend: `virsh suspend ${name}`,
    resume: `virsh resume ${name}`,
  };

  if (!actionMap[action]) {
    res.status(400).json({ error: "Invalid action" }); return;
  }

  const result = await runCommand(actionMap[action]!);
  logger.info({ vm: name, action, exitCode: result.exitCode }, "KVM action executed");

  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr || "Command failed", raw: result.stdout });
    return;
  }
  res.json({ ok: true, vm: name, action });
});

// POST /kvm/vms — create a new VM
router.post("/kvm/vms", async (req, res): Promise<void> => {
  const Schema = z.object({
    name: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
    os: z.string().default("ubuntu"),
    osVariant: z.string().default("ubuntu20.04"),
    cpus: z.number().int().min(1).max(64).default(2),
    ramMb: z.number().int().min(256).max(131072).default(2048),
    diskGb: z.number().int().min(5).max(10000).default(40),
    network: z.string().default("default"),
    isoPath: z.string().optional(),
  });

  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { name, cpus, ramMb, diskGb, network, osVariant, isoPath } = parsed.data;
  const diskPath = `/var/lib/libvirt/images/${name}.qcow2`;

  // Create disk image first
  const diskResult = await runCommand(`qemu-img create -f qcow2 ${diskPath} ${diskGb}G`);
  if (diskResult.exitCode !== 0) {
    res.status(500).json({ error: `Failed to create disk: ${diskResult.stderr}` });
    return;
  }

  const isoArg = isoPath ? `--cdrom ${isoPath}` : "--pxe";
  const command = [
    "virt-install",
    `--name ${name}`,
    `--vcpus ${cpus}`,
    `--memory ${ramMb}`,
    `--disk path=${diskPath},format=qcow2`,
    `--os-variant ${osVariant}`,
    `--network network=${network}`,
    isoArg,
    "--graphics none",
    "--noautoconsole",
  ].join(" ");

  const result = await runCommand(command);
  logger.info({ vm: name, exitCode: result.exitCode }, "VM creation executed");

  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr || "VM creation failed", raw: result.stdout });
    return;
  }
  res.json({ ok: true, vm: name, diskPath });
});

// POST /kvm/vms/:name/snapshot
router.post("/kvm/vms/:name/snapshot", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  const snapshotName = (req.body as { snapshotName?: string }).snapshotName;
  if (!snapshotName || !/^[a-zA-Z0-9_-]+$/.test(snapshotName)) {
    res.status(400).json({ error: "Invalid snapshot name" }); return;
  }

  const result = await runCommand(`virsh snapshot-create-as ${name} ${snapshotName}`);
  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr }); return;
  }
  res.json({ ok: true, vm: name, snapshot: snapshotName });
});

// DELETE /kvm/vms/:name
router.delete("/kvm/vms/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  // Destroy running VM first, then undefine
  await runCommand(`virsh destroy ${name}`);
  const result = await runCommand(`virsh undefine ${name} --remove-all-storage`);
  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr }); return;
  }
  res.json({ ok: true, vm: name });
});

export default router;
