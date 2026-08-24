import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { unauthorized } from "../utils/errors.js";

type AccessTokenPayload = {
  sub: string;
  email: string;
};

function isAccessTokenPayload(value: unknown): value is AccessTokenPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const payload = value as Record<string, unknown>;
  return typeof payload.sub === "string" && typeof payload.email === "string";
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.header("authorization");
  if (!header || !header.startsWith("Bearer ")) {
    next(unauthorized("Missing or invalid authorization header"));
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  if (token.length === 0) {
    next(unauthorized("Missing access token"));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (!isAccessTokenPayload(decoded)) {
      next(unauthorized("Invalid access token"));
      return;
    }
    req.user = { id: decoded.sub, email: decoded.email };
    next();
  } catch {
    next(unauthorized("Invalid or expired access token"));
  }
}
