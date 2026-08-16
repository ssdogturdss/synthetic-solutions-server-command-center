import { Router, type IRouter } from "express";
import si from "systeminformation";

const router: IRouter = Router();

// GET /metrics — full system snapshot
router.get("/metrics", async (_req, res): Promise<void> => {
  const [cpu, mem, disk, network, temp, load, osInfo, time] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.networkStats(),
    si.cpuTemperature().catch(() => ({ main: null, cores: [], max: null })),
    si.currentLoad(),
    si.osInfo(),
    si.time(),
  ]);

  res.json({
    cpu: {
      currentLoad: cpu.currentLoad,
      cores: cpu.cpus.map((c) => ({ load: c.load })),
      loadAverage: [load.avgLoad],
    },
    memory: {
      total: mem.total,
      used: mem.used,
      free: mem.free,
      available: mem.available,
      swapTotal: mem.swaptotal,
      swapUsed: mem.swapused,
    },
    disk: disk.map((d) => ({
      mount: d.mount,
      type: d.type,
      size: d.size,
      used: d.used,
      available: d.available,
      use: d.use,
    })),
    network: network.map((n) => ({
      iface: n.iface,
      rxSec: n.rx_sec,
      txSec: n.tx_sec,
      rxBytes: n.rx_bytes,
      txBytes: n.tx_bytes,
    })),
    temperature: {
      main: temp.main,
      max: temp.max,
    },
    os: {
      platform: osInfo.platform,
      distro: osInfo.distro,
      release: osInfo.release,
      kernel: osInfo.kernel,
      hostname: osInfo.hostname,
      arch: osInfo.arch,
      uptime: time.uptime,
    },
  });
});

// GET /metrics/processes
router.get("/metrics/processes", async (_req, res): Promise<void> => {
  const procs = await si.processes();
  const top = procs.list
    .sort((a, b) => b.cpu - a.cpu)
    .slice(0, 50)
    .map((p) => ({
      pid: p.pid,
      name: p.name,
      cpu: p.cpu,
      mem: p.mem,
      memRss: p.mem_rss,
      user: p.user,
      command: p.command,
      started: p.started,
    }));
  res.json({ total: procs.all, running: procs.running, list: top });
});

// GET /metrics/network-interfaces
router.get("/metrics/network-interfaces", async (_req, res): Promise<void> => {
  const ifaces = await si.networkInterfaces();
  const arr = Array.isArray(ifaces) ? ifaces : [ifaces];
  res.json(
    arr.map((i) => ({
      iface: i.iface,
      ip4: i.ip4,
      ip6: i.ip6,
      mac: i.mac,
      type: i.type,
      speed: i.speed,
      operstate: i.operstate,
      internal: i.internal,
    })),
  );
});

export default router;
