import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { metricsController } from "./controllers/metrics-controller.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { recordRequestMetrics } from "./middleware/request-metrics.js";
import { requestId } from "./middleware/request-id.js";
import { apiRouter } from "./routes/index.js";
import { sendSuccess } from "./utils/http.js";
import { logger } from "./utils/logger.js";
import "./types/http.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(requestId);
  app.use(recordRequestMetrics);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== "test",
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) {
          return "error";
        }
        if (res.statusCode >= 400) {
          return "warn";
        }
        return "info";
      },
      customProps: (req: express.Request) => ({
        requestId: req.requestId,
        userId: req.user?.id,
      }),
      serializers: {
        req(incoming) {
          return {
            method: incoming.method,
            url: incoming.url,
          };
        },
      },
    }),
  );

  app.get("/health", (_req, res) => {
    sendSuccess(res, 200, { status: "ok", service: "api" });
  });
  app.get("/metrics", metricsController.process);

  app.use("/api/v1", apiRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
