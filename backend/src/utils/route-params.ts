import type { Request } from "express";
import { validationError } from "./errors.js";

export function routeParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || value.length === 0) {
    throw validationError(`Missing route parameter ${name}`);
  }
  return value;
}
