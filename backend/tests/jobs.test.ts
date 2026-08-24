import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { assertTransition, canTransition } from "../src/jobs/state-machine.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase5.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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
  return { token: response.body.data.token as string };
}

async function createQueue(token: string) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Jobs Org", slug: `jobs-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Jobs Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({ projectId: project.body.data.project.id, name: "default", concurrency: 2 });
  return { queueId: queue.body.data.queue.id as string };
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

describe("job state machine", () => {
  it("allows QUEUED to CLAIMED and rejects COMPLETED to RUNNING", () => {
    expect(canTransition("QUEUED", "CLAIMED")).toBe(true);
    expect(canTransition("CLAIMED", "QUEUED")).toBe(true);
    expect(canTransition("FAILED", "RETRYING")).toBe(true);
    expect(canTransition("RETRYING", "QUEUED")).toBe(true);
    expect(canTransition("FAILED", "DEAD_LETTER")).toBe(true);
    expect(canTransition("DEAD_LETTER", "QUEUED")).toBe(true);
    expect(canTransition("FAILED", "QUEUED")).toBe(false);
    expect(canTransition("COMPLETED", "RUNNING")).toBe(false);
    expect(() => assertTransition("COMPLETED", "RUNNING")).toThrow(/INVALID_STATE_TRANSITION|Cannot transition/);
  });
});

describe("job creation", () => {
  it("creates an immediate job as QUEUED", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);

    const response = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: { message: "hello" } });

    expect(response.status).toBe(201);
    expect(response.body.data.job.status).toBe("QUEUED");
    expect(response.body.data.job.kind).toBe("IMMEDIATE");
    expect(response.body.data.replayed).toBe(false);
  });

  it("rejects an unknown handler", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);

    const response = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "rm-rf", payload: {} });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("creates a delayed job as SCHEDULED", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);

    const response = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ kind: "DELAYED", handler: "sleep", payload: { durationMs: 10 }, delayMs: 60_000 });

    expect(response.status).toBe(201);
    expect(response.body.data.job.status).toBe("SCHEDULED");
    expect(new Date(response.body.data.job.availableAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("creates a recurring definition without a job row", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);

    const response = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({
        kind: "RECURRING",
        handler: "echo",
        name: "every-minute",
        cronExpression: "*/5 * * * *",
        payload: { message: "tick" },
      });

    expect(response.status).toBe(201);
    expect(response.body.data.scheduledJob.cronExpression).toBe("*/5 * * * *");
    expect(response.body.data.scheduledJob.nextRunAt).toBeTruthy();
    expect(response.body.data.job).toBeUndefined();

    const count = await prisma.job.count({
      where: { scheduledJobId: response.body.data.scheduledJob.id },
    });
    expect(count).toBe(0);
  });

  it("creates a batch with progress counters", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);

    const response = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({
        kind: "BATCH",
        name: "import",
        jobs: [
          { handler: "echo", payload: { n: 1 } },
          { handler: "echo", payload: { n: 2 } },
        ],
      });

    expect(response.status).toBe(201);
    expect(response.body.data.batch.total).toBe(2);
    expect(response.body.data.batch.queued).toBe(2);
    expect(response.body.data.batch.jobs).toHaveLength(2);
  });

  it("returns the original job for a repeated idempotency key", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);
    const payload = {
      handler: "echo",
      payload: { message: "once" },
      idempotencyKey: `pay-${Date.now()}`,
    };

    const first = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send(payload);
    const second = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send(payload);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.data.replayed).toBe(true);
    expect(second.body.data.job.id).toBe(first.body.data.job.id);

    const count = await prisma.job.count({
      where: { queueId, idempotencyKey: payload.idempotencyKey },
    });
    expect(count).toBe(1);
  });

  it("cancels a queued job and rejects an invalid transition", async () => {
    const { token } = await register();
    const { queueId } = await createQueue(token);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });

    const cancelled = await request(app)
      .post(`/api/v1/jobs/${created.body.data.job.id}/cancel`)
      .set(auth(token));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.job.status).toBe("CANCELLED");

    const again = await request(app)
      .post(`/api/v1/jobs/${created.body.data.job.id}/cancel`)
      .set(auth(token));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("rejects anonymous job creation", async () => {
    const response = await request(app)
      .post("/api/v1/queues/00000000-0000-0000-0000-000000000000/jobs")
      .send({ handler: "echo" });
    expect(response.status).toBe(401);
  });
});
