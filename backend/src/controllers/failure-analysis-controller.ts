import type { Request, Response } from "express";
import { failureAnalysisService } from "../services/failure-analysis-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";

export const failureAnalysisController = {
  async get(req: Request, res: Response): Promise<void> {
    const result = await failureAnalysisService.get(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, result);
  },

  async create(req: Request, res: Response): Promise<void> {
    const result = await failureAnalysisService.analyze(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, result);
  },
};
