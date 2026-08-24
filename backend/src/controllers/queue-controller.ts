import type { Request, Response } from "express";
import { queueService } from "../services/queue-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";
import type { CreateQueueBody, UpdateQueueBody } from "../validation/queue-schemas.js";
import type { PageQuery } from "../utils/pagination.js";

export const queueController = {
  async create(req: Request, res: Response): Promise<void> {
    const queue = await queueService.create(req.user!.id, req.body as CreateQueueBody);
    sendSuccess(res, 201, { queue });
  },

  async list(req: Request, res: Response): Promise<void> {
    const result = await queueService.list(
      req.user!.id,
      req.validatedQuery as PageQuery & { projectId?: string; status?: "ACTIVE" | "PAUSED" },
    );
    sendSuccess(res, 200, result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const queue = await queueService.getById(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { queue });
  },

  async update(req: Request, res: Response): Promise<void> {
    const queue = await queueService.update(req.user!.id, routeParam(req, "id"), req.body as UpdateQueueBody);
    sendSuccess(res, 200, { queue });
  },

  async pause(req: Request, res: Response): Promise<void> {
    const queue = await queueService.pause(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { queue });
  },

  async resume(req: Request, res: Response): Promise<void> {
    const queue = await queueService.resume(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { queue });
  },
};
