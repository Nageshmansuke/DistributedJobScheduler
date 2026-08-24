import pino from "pino";
import { env } from "../config/env.js";

const redact = {
  paths: [
    "req.headers.authorization",
    "req.headers.cookie",
    "*.password",
    "*.passwordHash",
  ],
  remove: true,
};

export function createLogger(service: string, extra: Record<string, unknown> = {}) {
  return pino({
    level: env.LOG_LEVEL,
    base: { service, ...extra },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact,
  });
}

export const logger = createLogger("api");
