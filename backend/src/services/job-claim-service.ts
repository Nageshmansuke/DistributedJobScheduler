import { randomUUID } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { DEPENDENCY_ELIGIBLE_SQL } from "../jobs/eligibility.js";
import { assertTransition } from "../jobs/state-machine.js";

export type ClaimedJob = {
  id: string;
  queueId: string;
  workerId: string;
  attempts: number;
  executionAttempt: number;
  leaseToken: string;
};

type QueueRow = { id: string; concurrency: number };
type CountRow = { count: bigint };
type JobRow = { id: string; status: string };
type UpdatedJobRow = { id: string; queue_id: string; attempts: number };

async function claimInQueue(projectId: string, workerId: string, queueId: string): Promise<ClaimedJob | null> {
  return prisma.$transaction(
    async (tx) => {
    const locked = await tx.$queryRaw<QueueRow[]>`
      SELECT id::text AS id, concurrency
      FROM queues
      WHERE id = ${queueId}::uuid
        AND project_id = ${projectId}::uuid
        AND status = 'ACTIVE'::"QueueStatus"
      FOR UPDATE
    `;
    const queue = locked[0];
    if (!queue) {
      return null;
    }

    const active = await tx.$queryRaw<CountRow[]>`
      SELECT COUNT(*)::bigint AS count
      FROM jobs
      WHERE queue_id = ${queueId}::uuid
        AND status IN ('CLAIMED'::"JobStatus", 'RUNNING'::"JobStatus")
    `;
    if (Number(active[0]?.count ?? 0) >= queue.concurrency) {
      return null;
    }

    const selected = await tx.$queryRaw<JobRow[]>`
      SELECT id::text AS id, status::text AS status
      FROM jobs j
      WHERE j.queue_id = ${queueId}::uuid
        AND j.status = 'QUEUED'::"JobStatus"
        AND j.available_at <= NOW()
        AND ${DEPENDENCY_ELIGIBLE_SQL}
      ORDER BY j.priority DESC, j.available_at ASC, j.created_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;
    const job = selected[0];
    if (!job) {
      return null;
    }

    assertTransition("QUEUED", "CLAIMED");
    const leaseToken = randomUUID();

    const updated = await tx.$queryRaw<UpdatedJobRow[]>`
      UPDATE jobs
      SET
        status = 'CLAIMED'::"JobStatus",
        worker_id = ${workerId}::uuid,
        claimed_at = NOW(),
        attempts = attempts + 1,
        lease_token = ${leaseToken}::uuid,
        updated_at = NOW()
      WHERE id = ${job.id}::uuid
      RETURNING id::text AS id, queue_id::text AS queue_id, attempts
    `;
    const claimed = updated[0];
    if (!claimed) {
      return null;
    }

    const lastExecution = await tx.jobExecution.aggregate({
      where: { jobId: claimed.id },
      _max: { attempt: true },
    });
    const executionAttempt = (lastExecution._max.attempt ?? 0) + 1;

    await tx.jobExecution.create({
      data: {
        jobId: claimed.id,
        workerId,
        attempt: executionAttempt,
        status: "STARTED",
        startedAt: new Date(),
      },
    });

    await tx.worker.update({
      where: { id: workerId },
      data: {
        activeJobCount: { increment: 1 },
        status: "BUSY",
      },
    });

    return {
      id: claimed.id,
      queueId: claimed.queue_id,
      workerId,
      attempts: claimed.attempts,
      executionAttempt,
      leaseToken,
    };
  },
    { timeout: 15_000, maxWait: 10_000 },
  );
}

export const jobClaimService = {
  async claimNext(projectId: string, workerId: string): Promise<ClaimedJob | null> {
    const queues = await prisma.$queryRaw<QueueRow[]>`
      SELECT q.id::text AS id, q.concurrency
      FROM queues q
      WHERE q.project_id = ${projectId}::uuid
        AND q.status = 'ACTIVE'::"QueueStatus"
        AND EXISTS (
          SELECT 1
          FROM jobs j
          WHERE j.queue_id = q.id
            AND j.status = 'QUEUED'::"JobStatus"
            AND j.available_at <= NOW()
            AND ${DEPENDENCY_ELIGIBLE_SQL}
        )
      ORDER BY q.id
    `;

    for (const queue of queues) {
      const claimed = await claimInQueue(projectId, workerId, queue.id);
      if (claimed) {
        return claimed;
      }
    }

    return null;
  },
};
