import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { computeBackoffMs } from "../src/jobs/backoff.js";
import { assertTransition } from "../src/jobs/state-machine.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { jobExecutionService } from "../src/services/job-execution-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";
import { WorkerProcess } from "../src/workers/worker-process.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase16.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  return email;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function register() {
  const email = uniqueEmail();
  const response = await request(app).post("/api/v1/auth/register").send({
    email,
    password: "password12",
    name: "Nagesh",
  });
  expect(response.status).toBe(201);
  return { token: response.body.data.token as string, email };
}

async function createProject(token: string, maxAttempts = 3, concurrency = 2) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Mandatory Org", slug: `mand-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Mandatory Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      concurrency,
      retryPolicy: {
        strategy: "FIXED",
        maxAttempts,
        baseDelayMs: 10,
        maxDelayMs: 10,
        jitterEnabled: false,
      },
    });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
}

async function failOnce(projectId: string, jobId: string) {
  const worker = await workerRuntimeService.register({
    projectId,
    name: `mand-fail-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  await workerRuntimeService.markActive(worker.id);
  const claimed = await jobClaimService.claimNext(projectId, worker.id);
  expect(claimed?.id).toBe(jobId);
  await jobExecutionService.run(claimed!);
}

afterEach(async () => {
  if (createdSlugs.length > 0) {
    await organizationRepository.deleteBySlugs([...createdSlugs]);
    createdSlugs.length = 0;
  }
  if (createdEmails.length > 0) {
    await userRepository.deleteByEmails([...createdEmails]);
    createdEmails.length = 0;
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("mandatory cases", () => {
  it("1. Authentication — register returns a JWT and anonymous /me is 401", async () => {
    const { token } = await register();
    const me = await request(app).get("/api/v1/auth/me").set(auth(token));
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toEqual(expect.any(String));

    const anonymous = await request(app).get("/api/v1/auth/me");
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe("UNAUTHORIZED");
    expect(anonymous.body.requestId).toEqual(expect.any(String));
  });

  it("2. Job creation — immediate ingest is QUEUED", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: { message: "hi" } });
    expect(created.status).toBe(201);
    expect(created.body.data.job.status).toBe("QUEUED");
    expect(created.body.data.job.handler).toBe("echo");
    const row = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(row?.status).toBe("QUEUED");
  });

  it("3. Invalid job validation — unknown handler is 400", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const response = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "not-a-handler", payload: {} });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("4. Atomic job claiming — one winner among concurrent claimNext calls", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 3, 8);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });
    const workers = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        workerRuntimeService
          .register({ projectId, name: `mand-claim-${index}-${Date.now()}` })
          .then(async (worker) => {
            await workerRuntimeService.markActive(worker.id);
            return worker;
          }),
      ),
    );
    const results = await Promise.all(workers.map((worker) => jobClaimService.claimNext(projectId, worker.id)));
    const winners = results.filter((job) => job !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.id).toBe(created.body.data.job.id);
    expect(await prisma.job.count({ where: { id: created.body.data.job.id, status: "CLAIMED" } })).toBe(1);
  });

  it("5. Concurrent workers — two processes cannot own the same job", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 3, 2);
    await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });

    const first = new WorkerProcess({
      projectId,
      name: `mand-w1-${Date.now()}`,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });
    const second = new WorkerProcess({
      projectId,
      name: `mand-w2-${Date.now()}`,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });
    try {
      await Promise.all([first.start(), second.start()]);
      const claimed = [...first.claimedJobIds, ...second.claimedJobIds];
      expect(claimed).toHaveLength(1);
      expect(new Set(claimed).size).toBe(1);
    } finally {
      await first.shutdown();
      await second.shutdown();
    }
  });

  it("6. Retry calculation — FIXED / LINEAR / EXPONENTIAL and full jitter", () => {
    const base = { baseDelayMs: 1000, maxDelayMs: 8000, jitterEnabled: false };
    expect(computeBackoffMs({ ...base, strategy: "FIXED" }, 4)).toBe(1000);
    expect(computeBackoffMs({ ...base, strategy: "LINEAR" }, 3)).toBe(3000);
    expect(computeBackoffMs({ ...base, strategy: "EXPONENTIAL" }, 1)).toBe(1000);
    expect(computeBackoffMs({ ...base, strategy: "EXPONENTIAL" }, 4)).toBe(8000);
    expect(computeBackoffMs({ ...base, strategy: "FIXED", jitterEnabled: true }, 1, () => 0.5)).toBe(500);
  });

  it("7. Maximum retry handling — first fail re-queues, second fail is terminal", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 2);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "fail", payload: {} });
    await failOnce(projectId, created.body.data.job.id);
    const waiting = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(waiting?.status).toBe("QUEUED");
    expect(waiting?.attempts).toBe(1);
    await prisma.job.update({
      where: { id: created.body.data.job.id },
      data: { availableAt: new Date() },
    });
    await failOnce(projectId, created.body.data.job.id);
    const terminal = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(terminal?.status).toBe("DEAD_LETTER");
    expect(terminal?.attempts).toBe(2);
  });

  it("8. DLQ transition — maxAttempts=1 fail writes an OPEN dead_letter_jobs row", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "fail", payload: {} });
    await failOnce(projectId, created.body.data.job.id);
    const job = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(job?.status).toBe("DEAD_LETTER");
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId: job!.id } });
    expect(dead?.status).toBe("OPEN");
    const listed = await request(app).get("/api/v1/dead-letter-jobs").set(auth(token));
    expect(listed.body.data.items.some((row: { jobId: string }) => row.jobId === job!.id)).toBe(true);
  });

  it("9. Queue pause — paused queues are not claimable", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });
    const paused = await request(app).post(`/api/v1/queues/${queueId}/pause`).set(auth(token));
    expect(paused.status).toBe(200);
    expect((await prisma.queue.findUnique({ where: { id: queueId } }))?.status).toBe("PAUSED");
    const worker = await workerRuntimeService.register({ projectId, name: `mand-pause-${Date.now()}` });
    await workerRuntimeService.markActive(worker.id);
    expect(await jobClaimService.claimNext(projectId, worker.id)).toBeNull();
    expect((await prisma.job.findFirst({ where: { queueId } }))?.status).toBe("QUEUED");
  });

  it("10. Worker heartbeat — start writes lastHeartbeatAt and a heartbeat row", async () => {
    const { token } = await register();
    const { projectId } = await createProject(token);
    const worker = new WorkerProcess({
      projectId,
      name: `mand-beat-${Date.now()}`,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });
    try {
      await worker.start();
      const row = await prisma.worker.findUnique({ where: { id: worker.id! } });
      expect(row?.lastHeartbeatAt).toBeTruthy();
      expect(await prisma.workerHeartbeat.count({ where: { workerId: worker.id! } })).toBeGreaterThanOrEqual(1);
    } finally {
      await worker.shutdown();
    }
  });

  it("11. Invalid state transition — cancel of COMPLETED is 409", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });
    const worker = await workerRuntimeService.register({ projectId, name: `mand-done-${Date.now()}` });
    await workerRuntimeService.markActive(worker.id);
    const claimed = await jobClaimService.claimNext(projectId, worker.id);
    await jobExecutionService.run(claimed!);
    expect((await prisma.job.findUnique({ where: { id: created.body.data.job.id } }))?.status).toBe("COMPLETED");
    const cancel = await request(app)
      .post(`/api/v1/jobs/${created.body.data.job.id}/cancel`)
      .set(auth(token));
    expect(cancel.status).toBe(409);
    expect(cancel.body.error.code).toBe("INVALID_STATE_TRANSITION");
    expect(() => assertTransition("COMPLETED", "CANCELLED")).toThrow(/INVALID_STATE_TRANSITION|Cannot transition/);
  });

  it("12. Idempotency — the same queue+key returns the original job", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const body = { handler: "echo", payload: { n: 1 }, idempotencyKey: `mand-${Date.now()}` };
    const first = await request(app).post(`/api/v1/queues/${queueId}/jobs`).set(auth(token)).send(body);
    const second = await request(app).post(`/api/v1/queues/${queueId}/jobs`).set(auth(token)).send(body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.data.replayed).toBe(true);
    expect(second.body.data.job.id).toBe(first.body.data.job.id);
    expect(await prisma.job.count({ where: { queueId } })).toBe(1);
  });
});
