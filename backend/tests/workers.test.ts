import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { WorkerProcess } from "../src/workers/worker-process.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

async function waitForJob(id: string, status: string, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await prisma.job.findUnique({ where: { id } });
    if (row?.status === status) {
      return row;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const row = await prisma.job.findUnique({ where: { id } });
  throw new Error(`Timed out waiting for ${status}; last status=${row?.status}`);
}

function uniqueEmail(): string {
  const email = `phase6.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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

async function createProject(token: string) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Worker Org", slug: `worg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Worker Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({ projectId: project.body.data.project.id, name: "inbox" });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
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

describe("worker process", () => {
  it("registers, claims a queued job, heartbeats, and goes offline on shutdown", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);

    await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: { message: "wait" } });

    const worker = new WorkerProcess({
      projectId,
      name: `test-worker-${Date.now()}`,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });

    await worker.start();
    expect(worker.id).toBeTruthy();
    expect(worker.claimedJobIds).toHaveLength(1);

    const created = await prisma.job.findFirst({ where: { queueId } });
    expect(created).toBeTruthy();
    const job = await waitForJob(created!.id, "COMPLETED");
    expect(job.workerId).toBe(worker.id);
    expect(job.attempts).toBe(1);
    expect(job.startedAt).toBeTruthy();
    expect(job.completedAt).toBeTruthy();

    const claimedAgain = await worker.pollOnce();
    expect(claimedAgain).toBe(0);
    expect(worker.polls).toBeGreaterThanOrEqual(2);

    const row = await prisma.worker.findUnique({ where: { id: worker.id! } });
    expect(row?.status).toBe("ACTIVE");
    expect(row?.activeJobCount).toBe(0);
    expect(row?.processedJobCount).toBe(1);
    expect(row?.lastHeartbeatAt).toBeTruthy();

    const beats = await prisma.workerHeartbeat.count({ where: { workerId: worker.id! } });
    expect(beats).toBeGreaterThanOrEqual(1);

    const listed = await request(app)
      .get(`/api/v1/workers?projectId=${projectId}`)
      .set(auth(token));
    expect(listed.status).toBe(200);
    expect(listed.body.data.items.some((item: { id: string }) => item.id === worker.id)).toBe(true);

    await worker.shutdown();
    const stopped = await prisma.worker.findUnique({ where: { id: worker.id! } });
    expect(stopped?.status).toBe("OFFLINE");
    expect(stopped?.stoppedAt).toBeTruthy();
  });

  it("reuses the same worker name on restart", async () => {
    const { token } = await register();
    const { projectId } = await createProject(token);
    const name = `stable-worker-${Date.now()}`;

    const first = new WorkerProcess({
      projectId,
      name,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });
    await first.start();
    const firstId = first.id;
    await first.shutdown();

    const second = new WorkerProcess({
      projectId,
      name,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });
    await second.start();
    expect(second.id).toBe(firstId);
    await second.shutdown();
  });

  it("counts paused-queue jobs as not eligible", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });
    await request(app).post(`/api/v1/queues/${queueId}/pause`).set(auth(token));

    const worker = new WorkerProcess({
      projectId,
      name: `paused-${Date.now()}`,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
    });
    await worker.start();
    expect(await worker.pollOnce()).toBe(0);
    await worker.shutdown();
  });
});
