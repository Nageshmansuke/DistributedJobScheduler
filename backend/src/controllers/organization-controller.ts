import type { Request, Response } from "express";
import { organizationService } from "../services/organization-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";
import type { AddMemberBody, CreateOrganizationBody } from "../validation/organization-schemas.js";
import type { PageQuery } from "../utils/pagination.js";

export const organizationController = {
  async create(req: Request, res: Response): Promise<void> {
    const organization = await organizationService.create(req.user!.id, req.body as CreateOrganizationBody);
    sendSuccess(res, 201, { organization });
  },

  async list(req: Request, res: Response): Promise<void> {
    const result = await organizationService.list(req.user!.id, req.validatedQuery as PageQuery);
    sendSuccess(res, 200, result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const organization = await organizationService.getById(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { organization });
  },

  async listMembers(req: Request, res: Response): Promise<void> {
    const members = await organizationService.listMembers(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { members });
  },

  async addMember(req: Request, res: Response): Promise<void> {
    const member = await organizationService.addMember(
      req.user!.id,
      routeParam(req, "id"),
      req.body as AddMemberBody,
    );
    sendSuccess(res, 201, { member });
  },
};
