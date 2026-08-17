import express, { type Express } from "express";
import cors from "cors";
import pinoHttp_ from "pino-http";
// pino-http exports a function but older @types ship it as a namespace; unwrap.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pinoHttp = (pinoHttp_ as any).default ?? pinoHttp_;
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import router from "./routes/index.js";
import { agentAuthMiddleware } from "./lib/auth.js";
import { logger } from "./lib/logger.js";

const app: Express = express();

app.use(helmet());
app.use(cors({ origin: false })); // Agent only accepts connections from the API server

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    message: { error: "Too many requests" },
  }),
);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req: { id: string; method: string; url?: string }) {
        return { id: req.id, method: req.method, url: req.url?.split("?")[0] };
      },
      res(res: { statusCode: number }) {
        return { statusCode: res.statusCode };
      },
    },
  }),
);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true }));

// Health check is public
app.get("/healthz", (_req, res) => {
  res.json({ status: "ok", agent: "synthetic-agent" });
});

// All other routes require agent token auth
app.use(agentAuthMiddleware);
app.use("/", router);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

export default app;
