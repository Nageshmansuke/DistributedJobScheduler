import type { DeadLetterStatus } from "@prisma/client";
import type { Request, Response } from "express";
import { summarizeFailure } from "../reliability/failure-summary.js";
import { deadLetterService } from "../services/dead-letter-service.js";
import { sendSuccess } from "../utils/http.js";
import { routeParam } from "../utils/route-params.js";
import type { PageQuery } from "../utils/pagination.js";

export const deadLetterController = {
  async list(req: Request, res: Response): Promise<void> {
    const result = await deadLetterService.list(
      req.user!.id,
      req.validatedQuery as PageQuery & { queueId?: string; status?: DeadLetterStatus },
    );
    sendSuccess(res, 200, result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const deadLetter = await deadLetterService.getById(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, {
      deadLetter,
      diagnostic: summarizeFailure({
        status: deadLetter.job.status,
        handler: deadLetter.job.handler,
        attempts: deadLetter.job.attempts,
        maxAttempts: deadLetter.job.maxAttempts,
        lastError: deadLetter.lastError,
        failureCategory: deadLetter.failureCategory,
        workerId: deadLetter.workerId,
        deadLetter: { status: deadLetter.status, workerId: deadLetter.workerId },
      }),
    });
  },

  async replay(req: Request, res: Response): Promise<void> {
    const result = await deadLetterService.replay(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, result);
  },

  async discard(req: Request, res: Response): Promise<void> {
    const deadLetter = await deadLetterService.discard(req.user!.id, routeParam(req, "id"));
    sendSuccess(res, 200, { deadLetter });
  },
};
