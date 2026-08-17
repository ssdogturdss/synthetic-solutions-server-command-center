import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import serversRouter from "./servers";
import vmsRouter from "./vms";
import applicationsRouter from "./applications";
import domainsRouter from "./domains";
import jobsRouter from "./jobs";
import auditRouter from "./audit";
import backupsRouter from "./backups";
import credentialsRouter from "./credentials";
import dockerRouter from "./docker";
import systemRouter from "./system";
import filesRouter from "./files";
import logsRouter from "./logs";
import nginxProxyRouter from "./nginx";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(serversRouter);
router.use(vmsRouter);
router.use(applicationsRouter);
router.use(domainsRouter);
router.use(jobsRouter);
router.use(auditRouter);
router.use(backupsRouter);
router.use(credentialsRouter);
router.use(dockerRouter);
router.use(systemRouter);
router.use(filesRouter);
router.use(logsRouter);
router.use(nginxProxyRouter);

export default router;
