import type { Response } from "express";

export function sendSuccess<T>(res: Response, statusCode: number, data: T): void {
  res.status(statusCode).json({
    success: true,
    data,
    requestId: res.req.requestId,
  });
}

export function sendError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): void {
  res.status(statusCode).json({
    success: false,
    error: { code, message, details },
    requestId: res.req.requestId,
  });
}
