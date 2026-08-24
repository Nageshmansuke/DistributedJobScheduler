import type { JobStatus } from "@prisma/client";
import { AppError } from "../utils/errors.js";

const ALLOWED: Record<JobStatus, readonly JobStatus[]> = {
  SCHEDULED: ["QUEUED", "CANCELLED", "SKIPPED"],
  QUEUED: ["CLAIMED", "CANCELLED", "SKIPPED"],
  CLAIMED: ["RUNNING", "QUEUED"],
  RUNNING: ["COMPLETED", "FAILED"],
  FAILED: ["RETRYING", "DEAD_LETTER"],
  RETRYING: ["QUEUED"],
  COMPLETED: [],
  DEAD_LETTER: ["QUEUED"],
  CANCELLED: [],
  SKIPPED: [],
};

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!ALLOWED[from].includes(to)) {
    throw new AppError(409, "INVALID_STATE_TRANSITION", `Cannot transition job from ${from} to ${to}`, {
      from,
      to,
    });
  }
}

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return ALLOWED[from].includes(to);
}
