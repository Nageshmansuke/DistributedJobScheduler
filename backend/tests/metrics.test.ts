import type { Request, Response } from "express";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import { requestMetrics } from "../src/observability/request-metrics.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase13.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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
    .send({ name: "Metrics Org", slug: `morg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Metrics Project" });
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

describe("requestMetrics", () => {
  it("buckets status codes and computes averages", () => {
    requestMetrics.reset();
    requestMetrics.record(200, 10);
    requestMetrics.record(404, 20);
    requestMetrics.record(500, 30);
    const snap = requestMetrics.snapshot();
    expect(snap.requests).toMatchObject({
      total: 3,
      success: 1,
      clientError: 1,
      serverError: 1,
      avgDurationMs: 20,
      maxDurationMs: 30,
    });
  });
});

describe("requestId on API errors", () => {
  it("returns the client requestId on validation, auth, and unknown-route errors", async () => {
    const validation = await request(app)
      .post("/api/v1/auth/register")
      .set("x-request-id", "req-validate")
      .send({ email: "not-an-email", password: "short", name: "" });
    expect(validation.status).toBe(400);
    expect(validation.body.error.code).toBe("VALIDATION_ERROR");
    expect(validation.body.requestId).toBe("req-validate");
    expect(validation.headers["x-request-id"]).toBe("req-validate");
    expect(validation.body.error.details.issues).toEqual(expect.any(Array));

    const unauthorized = await request(app)
      .get("/api/v1/auth/me")
      .set("x-request-id", "req-unauth");
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.body.error.code).toBe("UNAUTHORIZED");
    expect(unauthorized.body.requestId).toBe("req-unauth");

    const missing = await request(app).get("/api/v1/does-not-exist").set("x-request-id", "req-missing");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");
    expect(missing.body.requestId).toBe("req-missing");
  });

  it("returns requestId on unhandled 500 without a stack trace", () => {
    const req = { requestId: "req-boom", method: "GET", path: "/boom" } as Request;
    const res = {
      req,
      statusCode: 0,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
    };
    errorHandler(new Error("secret boom"), req, res as unknown as Response, () => undefined);
    expect(res.statusCode).toBe(500);
    const body = res.body as {
      requestId: string;
      error: { code: string; message: string; details: Record<string, unknown> };
    };
    expect(body.requestId).toBe("req-boom");
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(body)).not.toMatch(/secret boom/);
    expect(JSON.stringify(body)).not.toMatch(/stack/i);
  });
});

describe("metrics API", () => {
  it("exposes process request counters", async () => {
    requestMetrics.reset();
    await request(app).get("/health").set("x-request-id", "req-health");
    await request(app).get("/api/v1/does-not-exist").set("x-request-id", "req-404");

    const response = await request(app).get("/metrics").set("x-request-id", "req-metrics");
    expect(response.status).toBe(200);
    expect(response.body.requestId).toBe("req-metrics");
    expect(response.body.data.service).toBe("api");
    expect(response.body.data.requests.total).toBe(2);
    expect(response.body.data.requests.success).toBe(1);
    expect(response.body.data.requests.clientError).toBe(1);
  });

  it("returns project job, queue, worker, and DLQ counts", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });
    await workerRuntimeService.register({ projectId, name: `metrics-${Date.now()}` });
    await workerRuntimeService.markActive(
      (await prisma.worker.findFirstOrThrow({ where: { projectId } })).id,
    );

    const response = await request(app)
      .get(`/api/v1/projects/${projectId}/metrics`)
      .set(auth(token))
      .set("x-request-id", "req-project-metrics");
    expect(response.status).toBe(200);
    expect(response.body.requestId).toBe("req-project-metrics");
    const metrics = response.body.data.metrics;
    expect(metrics.projectId).toBe(projectId);
    expect(metrics.jobs.QUEUED).toBe(1);
    expect(metrics.jobs.COMPLETED).toBe(0);
    expect(metrics.queues.ACTIVE).toBe(1);
    expect(metrics.workers.byStatus.ACTIVE).toBe(1);
    expect(metrics.workers.byHealth.HEALTHY).toBe(1);
    expect(metrics.deadLetter.OPEN).toBe(0);
    expect(metrics.thresholds.timeoutMs).toEqual(expect.any(Number));
    expect(metrics.scores.successRate).toBeNull();
    expect(metrics.scores.workerHealthScore).toBe(100);
    expect(metrics.scores.queueReliability).toBe(100);
    expect(metrics.formulas.successRate).toMatch(/completed/);
    expect(metrics.queueScores).toHaveLength(1);
    expect(metrics.queueScores[0].name).toBe("inbox");
  });

  it("hides project metrics from outsiders and anonymous callers", async () => {
    const { token } = await register();
    const { projectId } = await createProject(token);
    const outsider = await register();

    const hidden = await request(app)
      .get(`/api/v1/projects/${projectId}/metrics`)
      .set(auth(outsider.token))
      .set("x-request-id", "req-hidden-metrics");
    expect(hidden.status).toBe(404);
    expect(hidden.body.requestId).toBe("req-hidden-metrics");

    const anonymous = await request(app)
      .get(`/api/v1/projects/${projectId}/metrics`)
      .set("x-request-id", "req-anon-metrics");
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.requestId).toBe("req-anon-metrics");
  });
});
