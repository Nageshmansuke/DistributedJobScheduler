import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { jobExecutionService } from "../src/services/job-execution-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase10.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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
  return { token: response.body.data.token as string, email };
}

async function createProject(token: string) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "DLQ Org", slug: `dorg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "DLQ Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      concurrency: 2,
      retryPolicy: {
        strategy: "FIXED",
        maxAttempts: 1,
        baseDelayMs: 10,
        maxDelayMs: 10,
        jitterEnabled: false,
      },
    });
  return {
    organizationId: org.body.data.organization.id as string,
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
}

async function runWorkerOnce(projectId: string) {
  const worker = await workerRuntimeService.register({
    projectId,
    name: `dlq-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  await workerRuntimeService.markActive(worker.id);
  const claimed = await jobClaimService.claimNext(projectId, worker.id);
  expect(claimed).toBeTruthy();
  await jobExecutionService.run(claimed!);
  return worker.id;
}

async function failJob(token: string, projectId: string, queueId: string) {
  const created = await request(app)
    .post(`/api/v1/queues/${queueId}/jobs`)
    .set(auth(token))
    .send({ handler: "fail", payload: { reason: "dlq" } });
  expect(created.status).toBe(201);
  expect(created.body.data.job.maxAttempts).toBe(1);
  await runWorkerOnce(projectId);
  const job = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
  expect(job?.status).toBe("DEAD_LETTER");
  return created.body.data.job.id as string;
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

describe("dead-letter queue", () => {
  it("lists OPEN dead-letter jobs and includes them on GET job", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const jobId = await failJob(token, projectId, queueId);

    const listed = await request(app)
      .get(`/api/v1/dead-letter-jobs?queueId=${queueId}&status=OPEN`)
      .set(auth(token));
    expect(listed.status).toBe(200);
    expect(listed.body.data.items).toHaveLength(1);
    expect(listed.body.data.items[0].jobId).toBe(jobId);
    expect(listed.body.data.items[0].status).toBe("OPEN");
    expect(listed.body.data.items[0].attemptCount).toBe(1);

    const detail = await request(app).get(`/api/v1/jobs/${jobId}`).set(auth(token));
    expect(detail.status).toBe(200);
    expect(detail.body.data.job.status).toBe("DEAD_LETTER");
    expect(detail.body.data.job.deadLetter.status).toBe("OPEN");
    expect(detail.body.data.job.logs.map((log: { event: string }) => log.event)).toContain("dead_lettered");
    expect(detail.body.data.diagnostic.source).toBe("rules");
    expect(detail.body.data.diagnostic.whatFailed).toContain("DEAD_LETTER");
  });

  it("replays an OPEN item back to QUEUED and can dead-letter again", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const jobId = await failJob(token, projectId, queueId);
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId } });

    const replayed = await request(app)
      .post(`/api/v1/dead-letter-jobs/${dead!.id}/replay`)
      .set(auth(token));
    expect(replayed.status).toBe(200);
    expect(replayed.body.data.deadLetter.status).toBe("REPLAYED");
    expect(replayed.body.data.job.status).toBe("QUEUED");
    expect(replayed.body.data.job.attempts).toBe(0);

    await runWorkerOnce(projectId);
    const afterReplay = await prisma.job.findUnique({ where: { id: jobId } });
    expect(afterReplay?.status).toBe("DEAD_LETTER");

    const again = await prisma.deadLetterJob.findUnique({ where: { jobId } });
    expect(again?.id).toBe(dead?.id);
    expect(again?.status).toBe("OPEN");
    expect(again?.attemptCount).toBe(1);
    const executions = await prisma.jobExecution.findMany({
      where: { jobId },
      orderBy: { attempt: "asc" },
    });
    expect(executions.map((row) => row.attempt)).toEqual([1, 2]);
  });

  it("discards an OPEN item and rejects a second discard or replay", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const jobId = await failJob(token, projectId, queueId);
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId } });

    const discarded = await request(app)
      .post(`/api/v1/dead-letter-jobs/${dead!.id}/discard`)
      .set(auth(token));
    expect(discarded.status).toBe(200);
    expect(discarded.body.data.deadLetter.status).toBe("DISCARDED");
    expect((await prisma.job.findUnique({ where: { id: jobId } }))?.status).toBe("DEAD_LETTER");

    const again = await request(app)
      .post(`/api/v1/dead-letter-jobs/${dead!.id}/discard`)
      .set(auth(token));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("DEAD_LETTER_NOT_OPEN");

    const replay = await request(app)
      .post(`/api/v1/dead-letter-jobs/${dead!.id}/replay`)
      .set(auth(token));
    expect(replay.status).toBe(409);
  });

  it("forbids MEMBER replay and hides foreign IDs", async () => {
    const { token } = await register();
    const { organizationId, projectId, queueId } = await createProject(token);
    const jobId = await failJob(token, projectId, queueId);
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId } });

    const member = await register();
    await request(app)
      .post(`/api/v1/organizations/${organizationId}/members`)
      .set(auth(token))
      .send({ email: member.email, role: "MEMBER" });

    const forbidden = await request(app)
      .post(`/api/v1/dead-letter-jobs/${dead!.id}/replay`)
      .set(auth(member.token));
    expect(forbidden.status).toBe(403);

    const outsider = await register();
    const hidden = await request(app)
      .get(`/api/v1/dead-letter-jobs/${dead!.id}`)
      .set(auth(outsider.token));
    expect(hidden.status).toBe(404);
  });
});
