export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function validationError(message: string, details: Record<string, unknown> = {}): AppError {
  return new AppError(400, "VALIDATION_ERROR", message, details);
}

export function unauthorized(message = "Authentication required"): AppError {
  return new AppError(401, "UNAUTHORIZED", message);
}

export function conflict(code: string, message: string): AppError {
  return new AppError(409, code, message);
}

export function forbidden(message = "You do not have permission to perform this action"): AppError {
  return new AppError(403, "FORBIDDEN", message);
}

export function notFound(code: string, message: string): AppError {
  return new AppError(404, code, message);
}
