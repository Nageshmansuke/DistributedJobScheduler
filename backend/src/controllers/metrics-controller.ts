import type { Request, Response } from "express";
import { requestMetrics } from "../observability/request-metrics.js";
import { metricsService } from "../services/metrics-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";

export const metricsController = {
  process(_req: Request, res: Response): void {
    sendSuccess(res, 200, {
      service: "api",
      ...requestMetrics.snapshot(),
    });
  },

  async project(req: Request, res: Response): Promise<void> {
    const metrics = await metricsService.getProject(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { metrics });
  },
};
