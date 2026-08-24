import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/errors.js";
import { sendError } from "../utils/http.js";
import { logger } from "../utils/logger.js";

function requestLog(req: Request) {
  return {
    requestId: req.requestId,
    method: req.method,
    path: req.path,
  };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    logger.warn(
      { ...requestLog(req), code: err.code, statusCode: err.statusCode },
      err.message,
    );
    sendError(res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    const issues = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logger.warn(
      { ...requestLog(req), code: "VALIDATION_ERROR", statusCode: 400, issues },
      "Request validation failed",
    );
    sendError(res, 400, "VALIDATION_ERROR", "Request validation failed", { issues });
    return;
  }

  logger.error({ ...requestLog(req), err }, "Unhandled error");
  sendError(res, 500, "INTERNAL_ERROR", "An unexpected error occurred");
}

export function notFoundHandler(req: Request, res: Response): void {
  logger.warn(
    { ...requestLog(req), code: "NOT_FOUND", statusCode: 404 },
    `Route ${req.method} ${req.path} was not found`,
  );
  sendError(res, 404, "NOT_FOUND", `Route ${req.method} ${req.path} was not found`);
}
