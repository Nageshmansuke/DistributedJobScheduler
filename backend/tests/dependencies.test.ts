import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { wouldCreateCycle } from "../src/jobs/dependency-graph.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { jobExecutionService } from "../src/services/job-execution-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `deps.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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

async function createProject(token: string, maxAttempts = 3) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Dep Org", slug: `dorg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Dep Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      concurrency: 4,
      retryPolicy: {
        strategy: "FIXED",
        maxAttempts,
        baseDelayMs: 1,
        maxDelayMs: 1,
        jitterEnabled: false,
      },
    });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
}

async function createJob(token: string, queueId: string, handler = "echo") {
  const response = await request(app)
    .post(`/api/v1/queues/${queueId}/jobs`)
    .set(auth(token))
    .send({ handler, payload: handler === "fail" ? { message: "boom" } : {} });
  expect(response.status).toBe(201);
  return response.body.data.job as { id: string; status: string };
}

async function worker(projectId: string) {
  const row = await workerRuntimeService.register({
    projectId,
    name: `dep-w-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  await workerRuntimeService.markActive(row.id);
  return row;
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

describe("dependency graph", () => {
  it("detects a cycle and a self-edge", () => {
    expect(wouldCreateCycle([], "a", "a")).toBe(true);
    expect(wouldCreateCycle([{ jobId: "b", dependsOnJobId: "a" }], "a", "b")).toBe(true);
    expect(
      wouldCreateCycle(
        [
          { jobId: "b", dependsOnJobId: "a" },
          { jobId: "c", dependsOnJobId: "b" },
        ],
        "a",
        "c",
      ),
    ).toBe(true);
    expect(wouldCreateCycle([{ jobId: "b", dependsOnJobId: "a" }], "c", "b")).toBe(false);
  });
});

describe("job dependencies", () => {
  it("lets a job with no dependencies execute normally", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const job = await createJob(token, queueId);
    const w = await worker(projectId);
    const claimed = await jobClaimService.claimNext(projectId, w.id);
    expect(claimed?.id).toBe(job.id);
    await jobExecutionService.run(claimed!);
    const row = await prisma.job.findUnique({ where: { id: job.id } });
    expect(row?.status).toBe("COMPLETED");
  });

  it("keeps a dependent job unclaimable until the dependency completes", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const a = await createJob(token, queueId);
    const b = await createJob(token, queueId);
    const added = await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id, failurePolicy: "BLOCK" });
    expect(added.status).toBe(201);

    const w = await worker(projectId);
    const first = await jobClaimService.claimNext(projectId, w.id);
    expect(first?.id).toBe(a.id);
    const second = await jobClaimService.claimNext(projectId, w.id);
    expect(second).toBeNull();

    await jobExecutionService.run(first!);
    const eligible = await jobClaimService.claimNext(projectId, w.id);
    expect(eligible?.id).toBe(b.id);
  });

  it("blocks the dependent job when a BLOCK dependency is dead-lettered", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const a = await createJob(token, queueId, "fail");
    const b = await createJob(token, queueId);
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id, failurePolicy: "BLOCK" });
    const w = await worker(projectId);
    const claimed = await jobClaimService.claimNext(projectId, w.id);
    expect(claimed?.id).toBe(a.id);
    await jobExecutionService.run(claimed!);
    expect((await prisma.job.findUnique({ where: { id: a.id } }))?.status).toBe("DEAD_LETTER");
    expect(await jobClaimService.claimNext(projectId, w.id)).toBeNull();
    expect((await prisma.job.findUnique({ where: { id: b.id } }))?.status).toBe("QUEUED");
    const workflow = await request(app).get(`/api/v1/workflows/${b.id}`).set(auth(token));
    expect(workflow.status).toBe(200);
    const node = workflow.body.data.workflow.nodes.find((item: { id: string }) => item.id === b.id);
    expect(node.displayStatus).toBe("BLOCKED");
  });

  it("skips the dependent job when a SKIP dependency fails", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const a = await createJob(token, queueId, "fail");
    const b = await createJob(token, queueId);
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id, failurePolicy: "SKIP" });
    const w = await worker(projectId);
    await jobExecutionService.run((await jobClaimService.claimNext(projectId, w.id))!);
    expect((await prisma.job.findUnique({ where: { id: b.id } }))?.status).toBe("SKIPPED");
    expect(await jobClaimService.claimNext(projectId, w.id)).toBeNull();
  });

  it("rejects a self-dependency and a cycle", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const a = await createJob(token, queueId);
    const b = await createJob(token, queueId);
    const self = await request(app)
      .post(`/api/v1/jobs/${a.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id });
    expect(self.status).toBe(400);
    expect(self.body.error.code).toBe("DEPENDENCY_SELF");

    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id });
    const cycle = await request(app)
      .post(`/api/v1/jobs/${a.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: b.id });
    expect(cycle.status).toBe(409);
    expect(cycle.body.error.code).toBe("DEPENDENCY_CYCLE");
    expect(cycle.body.success).toBe(false);
  });

  it("waits until every required dependency has completed", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const a = await createJob(token, queueId);
    const c = await createJob(token, queueId);
    const b = await createJob(token, queueId);
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id });
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: c.id });
    const w = await worker(projectId);
    const first = await jobClaimService.claimNext(projectId, w.id);
    await jobExecutionService.run(first!);
    const second = await jobClaimService.claimNext(projectId, w.id);
    expect(second?.id).not.toBe(b.id);
    await jobExecutionService.run(second!);
    const third = await jobClaimService.claimNext(projectId, w.id);
    expect(third?.id).toBe(b.id);
  });

  it("keeps atomic claiming: one winner for one eligible job", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const a = await createJob(token, queueId);
    const b = await createJob(token, queueId);
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id });
    const workers = await Promise.all(
      Array.from({ length: 6 }, (_, index) => worker(projectId).then((row) => ({ ...row, index }))),
    );
    const results = await Promise.all(workers.map((row) => jobClaimService.claimNext(projectId, row.id)));
    const claimed = results.filter((row) => row !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.id).toBe(a.id);
    expect(await prisma.job.count({ where: { id: a.id, status: "CLAIMED" } })).toBe(1);
  });

  it("allows CONTINUE dependents to run after the upstream job is dead-lettered", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const a = await createJob(token, queueId, "fail");
    const b = await createJob(token, queueId);
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id, failurePolicy: "CONTINUE" });
    const w = await worker(projectId);
    await jobExecutionService.run((await jobClaimService.claimNext(projectId, w.id))!);
    const claimed = await jobClaimService.claimNext(projectId, w.id);
    expect(claimed?.id).toBe(b.id);
  });

  it("rejects a three-job circular workflow", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const a = await createJob(token, queueId);
    const b = await createJob(token, queueId);
    const c = await createJob(token, queueId);
    expect(
      (await request(app).post(`/api/v1/jobs/${b.id}/dependencies`).set(auth(token)).send({ dependsOnJobId: a.id }))
        .status,
    ).toBe(201);
    expect(
      (await request(app).post(`/api/v1/jobs/${c.id}/dependencies`).set(auth(token)).send({ dependsOnJobId: b.id }))
        .status,
    ).toBe(201);
    const cycle = await request(app)
      .post(`/api/v1/jobs/${a.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: c.id });
    expect(cycle.status).toBe(409);
    expect(cycle.body.success).toBe(false);
    expect(cycle.body.error.code).toBe("DEPENDENCY_CYCLE");
    expect(cycle.body.error.message).toMatch(/circular/i);
  });

  it("lists and deletes a dependency so the job becomes claimable", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const a = await createJob(token, queueId);
    const b = await createJob(token, queueId);
    const added = await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id });
    const listed = await request(app).get(`/api/v1/jobs/${b.id}/dependencies`).set(auth(token));
    expect(listed.status).toBe(200);
    expect(listed.body.data.dependencies).toHaveLength(1);
    const deleted = await request(app)
      .delete(`/api/v1/jobs/${b.id}/dependencies/${added.body.data.dependency.id}`)
      .set(auth(token));
    expect(deleted.status).toBe(200);
    const w = await worker(projectId);
    const claimed = await Promise.all([
      jobClaimService.claimNext(projectId, w.id),
      jobClaimService.claimNext(projectId, w.id),
    ]);
    expect(claimed.map((row) => row?.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("does not change retry/DLQ for an independent failing job", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const a = await createJob(token, queueId, "fail");
    const b = await createJob(token, queueId);
    await request(app)
      .post(`/api/v1/jobs/${b.id}/dependencies`)
      .set(auth(token))
      .send({ dependsOnJobId: a.id });
    const w = await worker(projectId);
    await jobExecutionService.run((await jobClaimService.claimNext(projectId, w.id))!);
    const failed = await prisma.job.findUnique({ where: { id: a.id }, include: { deadLetter: true } });
    expect(failed?.status).toBe("DEAD_LETTER");
    expect(failed?.deadLetter?.status).toBe("OPEN");
  });
});
