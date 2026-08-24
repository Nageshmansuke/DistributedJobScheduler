import type { Request, Response } from "express";
import { summarizeFailure } from "../reliability/failure-summary.js";
import { jobService } from "../services/job-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";
import type { CreateJobBody } from "../validation/job-schemas.js";
import type { PageQuery } from "../utils/pagination.js";
import type { JobKind, JobStatus } from "@prisma/client";

export const jobController = {
  async create(req: Request, res: Response): Promise<void> {
    const queueId = routeParam(req, "id");
    const result = await jobService.create(req.user!.id, queueId, req.body as CreateJobBody);
    sendSuccess(res, result.replayed ? 200 : 201, result);
  },

  async list(req: Request, res: Response): Promise<void> {
    const result = await jobService.list(
      req.user!.id,
      req.validatedQuery as PageQuery & {
        queueId?: string;
        status?: JobStatus;
        kind?: JobKind;
        batchId?: string;
      },
    );
    sendSuccess(res, 200, result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const job = await jobService.getById(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { job, diagnostic: summarizeFailure(job) });
  },

  async cancel(req: Request, res: Response): Promise<void> {
    const job = await jobService.cancel(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { job });
  },

  async getBatch(req: Request, res: Response): Promise<void> {
    const batch = await jobService.getBatch(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { batch });
  },

  async getScheduledJob(req: Request, res: Response): Promise<void> {
    const scheduledJob = await jobService.getScheduledJob(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { scheduledJob });
  },
};
