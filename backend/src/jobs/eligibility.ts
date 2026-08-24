import { Prisma } from "@prisma/client";

/**
 * Extra claim predicate. Jobs with no dependency rows always match.
 * A dependency is satisfied when the upstream job is COMPLETED, or when
 * the edge policy is CONTINUE and the upstream job is a terminal failure.
 * BLOCKED is not a stored status — unsatisfied BLOCK edges keep the job QUEUED.
 */
export const DEPENDENCY_ELIGIBLE_SQL = Prisma.sql`
  NOT EXISTS (
    SELECT 1
    FROM job_dependencies d
    INNER JOIN jobs dep ON dep.id = d.depends_on_job_id
    WHERE d.job_id = j.id
      AND NOT (
        dep.status = 'COMPLETED'::"JobStatus"
        OR (
          d.failure_policy = 'CONTINUE'::"DependencyFailurePolicy"
          AND dep.status IN (
            'DEAD_LETTER'::"JobStatus",
            'SKIPPED'::"JobStatus",
            'CANCELLED'::"JobStatus"
          )
        )
      )
  )
`;

export const TERMINAL_UNSUCCESSFUL = ["DEAD_LETTER", "SKIPPED", "CANCELLED"] as const;
export const IN_PROGRESS_STATUSES = [
  "QUEUED",
  "SCHEDULED",
  "CLAIMED",
  "RUNNING",
  "RETRYING",
  "FAILED",
] as const;
