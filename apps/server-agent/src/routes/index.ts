import { Router, type IRouter } from "express";
import metricsRouter from "./metrics.js";
import servicesRouter from "./services.js";
import dockerRouter from "./docker.js";
import kvmRouter from "./kvm.js";
import nginxRouter from "./nginx.js";
import filesRouter from "./files.js";
import logsRouter from "./logs.js";
import firewallRouter from "./firewall.js";
import sshRouter from "./ssh.js";
import deployRouter from "./deploy.js";
import sslRouter from "./ssl.js";
import backupRouter from "./backup.js";

const router: IRouter = Router();

router.use(metricsRouter);
router.use(servicesRouter);
router.use(dockerRouter);
router.use(kvmRouter);
router.use(nginxRouter);
router.use(filesRouter);
router.use(logsRouter);
router.use(firewallRouter);
router.use(sshRouter);
router.use(deployRouter);
router.use(sslRouter);
router.use(backupRouter);

export default router;
