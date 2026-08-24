import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { schedulerService } from "../src/services/scheduler-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";
import { classifyWorkerHealth, workerHealthThresholds } from "../src/workers/health.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];
const thresholds = { healthyMs: 10_000, timeoutMs: 15_000 };

function uniqueEmail(): string {
  const email = `phase12.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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
    .send({ name: "Health Org", slug: `horg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Health Project" });
  return { projectId: project.body.data.project.id as string };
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

describe("classifyWorkerHealth", () => {
  const now = new Date("2026-08-23T12:00:00.000Z");

  it("is HEALTHY when the last heartbeat is within two intervals", () => {
    const lastHeartbeatAt = new Date(now.getTime() - 10_000);
    expect(classifyWorkerHealth({ status: "ACTIVE", lastHeartbeatAt }, now, thresholds)).toEqual({
      health: "HEALTHY",
      heartbeatAgeMs: 10_000,
    });
  });

  it("is DEGRADED between the healthy band and the lease timeout", () => {
    const lastHeartbeatAt = new Date(now.getTime() - 12_000);
    expect(classifyWorkerHealth({ status: "BUSY", lastHeartbeatAt }, now, thresholds).health).toBe("DEGRADED");
  });

  it("is UNHEALTHY when the heartbeat is older than the lease", () => {
    const lastHeartbeatAt = new Date(now.getTime() - 15_001);
    expect(classifyWorkerHealth({ status: "ACTIVE", lastHeartbeatAt }, now, thresholds).health).toBe("UNHEALTHY");
  });

  it("is UNHEALTHY for OFFLINE and FAILED even with a fresh heartbeat", () => {
    const lastHeartbeatAt = new Date(now.getTime() - 100);
    expect(classifyWorkerHealth({ status: "OFFLINE", lastHeartbeatAt }, now, thresholds).health).toBe("UNHEALTHY");
    expect(classifyWorkerHealth({ status: "FAILED", lastHeartbeatAt }, now, thresholds).health).toBe("UNHEALTHY");
  });

  it("is UNHEALTHY when no heartbeat has been recorded", () => {
    expect(classifyWorkerHealth({ status: "STARTING", lastHeartbeatAt: null }, now, thresholds)).toEqual({
      health: "UNHEALTHY",
      heartbeatAgeMs: null,
    });
  });
});

describe("worker health API", () => {
  it("returns HEALTHY for a live worker and includes heartbeat history", async () => {
    const { token } = await register();
    const { projectId } = await createProject(token);
    const worker = await workerRuntimeService.register({ projectId, name: `live-${Date.now()}` });
    await workerRuntimeService.heartbeat(worker.id, "ACTIVE");

    const listed = await request(app)
      .get(`/api/v1/workers?projectId=${projectId}`)
      .set(auth(token));
    expect(listed.status).toBe(200);
    expect(listed.body.data.thresholds).toEqual(workerHealthThresholds());
    const item = listed.body.data.items.find((row: { id: string }) => row.id === worker.id);
    expect(item.health).toBe("HEALTHY");
    expect(item.heartbeatAgeMs).toBeGreaterThanOrEqual(0);

    const detail = await request(app).get(`/api/v1/workers/${worker.id}`).set(auth(token));
    expect(detail.status).toBe(200);
    expect(detail.body.data.worker.health).toBe("HEALTHY");
    expect(detail.body.data.worker.heartbeats.length).toBeGreaterThanOrEqual(1);
    expect(detail.body.data.thresholds.timeoutMs).toBe(workerHealthThresholds().timeoutMs);
  });

  it("classifies missed heartbeats as DEGRADED then UNHEALTHY, and the scheduler marks them OFFLINE", async () => {
    const { token } = await register();
    const { projectId } = await createProject(token);
    const live = workerHealthThresholds();
    const worker = await workerRuntimeService.register({ projectId, name: `stale-${Date.now()}` });
    await workerRuntimeService.markActive(worker.id);

    await prisma.worker.update({
      where: { id: worker.id },
      data: { lastHeartbeatAt: new Date(Date.now() - live.healthyMs - 1_000) },
    });
    const degraded = await request(app).get(`/api/v1/workers/${worker.id}`).set(auth(token));
    expect(degraded.body.data.worker.health).toBe("DEGRADED");
    expect(degraded.body.data.worker.status).toBe("ACTIVE");

    const filtered = await request(app)
      .get(`/api/v1/workers?projectId=${projectId}&health=DEGRADED`)
      .set(auth(token));
    expect(filtered.body.data.items.map((row: { id: string }) => row.id)).toEqual([worker.id]);

    await prisma.worker.update({
      where: { id: worker.id },
      data: { lastHeartbeatAt: new Date(Date.now() - live.timeoutMs - 5_000) },
    });
    const unhealthy = await request(app).get(`/api/v1/workers/${worker.id}`).set(auth(token));
    expect(unhealthy.body.data.worker.health).toBe("UNHEALTHY");
    expect(unhealthy.body.data.worker.status).toBe("ACTIVE");

    await schedulerService.tick();
    const stopped = await request(app).get(`/api/v1/workers/${worker.id}`).set(auth(token));
    expect(stopped.body.data.worker.status).toBe("OFFLINE");
    expect(stopped.body.data.worker.health).toBe("UNHEALTHY");
    expect(stopped.body.data.worker.stoppedAt).toBeTruthy();
  });

  it("hides workers from outsiders", async () => {
    const { token } = await register();
    const { projectId } = await createProject(token);
    const worker = await workerRuntimeService.register({ projectId, name: `hidden-${Date.now()}` });
    await workerRuntimeService.markActive(worker.id);
    const outsider = await register();

    const hidden = await request(app).get(`/api/v1/workers/${worker.id}`).set(auth(outsider.token));
    expect(hidden.status).toBe(404);
  });
});
