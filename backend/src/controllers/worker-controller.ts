import type { WorkerStatus } from "@prisma/client";
import type { Request, Response } from "express";
import { workerQueryService } from "../services/worker-query-service.js";
import { sendSuccess } from "../utils/http.js";
import type { PageQuery } from "../utils/pagination.js";
import { routeParam } from "../utils/route-params.js";
import type { WorkerHealth } from "../workers/health.js";

export const workerController = {
  async list(req: Request, res: Response): Promise<void> {
    const result = await workerQueryService.list(
      req.user!.id,
      req.validatedQuery as PageQuery & { projectId?: string; status?: WorkerStatus; health?: WorkerHealth },
    );
    sendSuccess(res, 200, result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const result = await workerQueryService.getById(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, result);
  },
};
