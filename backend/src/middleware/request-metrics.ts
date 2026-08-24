import type { NextFunction, Request, Response } from "express";
import { requestMetrics } from "../observability/request-metrics.js";

export function recordRequestMetrics(req: Request, res: Response, next: NextFunction): void {
  const started = Date.now();
  res.on("finish", () => {
    if (req.path === "/metrics") {
      return;
    }
    requestMetrics.record(res.statusCode, Date.now() - started);
  });
  next();
}
