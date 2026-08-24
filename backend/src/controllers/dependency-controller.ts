import type { Request, Response } from "express";
import { dependencyService } from "../services/dependency-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";
import type { CreateDependencyBody } from "../validation/dependency-schemas.js";

export const dependencyController = {
  async create(req: Request, res: Response): Promise<void> {
    const dependency = await dependencyService.create(
      req.user!.id,
      routeParam(req, "id"),
      req.body as CreateDependencyBody,
    );
    sendSuccess(res, 201, { dependency });
  },

  async list(req: Request, res: Response): Promise<void> {
    const result = await dependencyService.list(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, result);
  },

  async remove(req: Request, res: Response): Promise<void> {
    const result = await dependencyService.remove(
      req.user!.id,
      routeParam(req, "id"),
      routeParam(req, "dependencyId"),
    );
    sendSuccess(res, 200, result);
  },

  async workflow(req: Request, res: Response): Promise<void> {
    const workflow = await dependencyService.workflow(req.user!.id, routeParam(req, "jobId"));
    sendSuccess(res, 200, { workflow });
  },
};
