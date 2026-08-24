import type { Request, Response } from "express";
import { projectService } from "../services/project-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";
import type { CreateProjectBody } from "../validation/project-schemas.js";
import type { PageQuery } from "../utils/pagination.js";

export const projectController = {
  async create(req: Request, res: Response): Promise<void> {
    const project = await projectService.create(req.user!.id, req.body as CreateProjectBody);
    sendSuccess(res, 201, { project });
  },

  async list(req: Request, res: Response): Promise<void> {
    const result = await projectService.list(
      req.user!.id,
      req.validatedQuery as PageQuery & { organizationId?: string },
    );
    sendSuccess(res, 200, result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const project = await projectService.getById(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { project });
  },
};
