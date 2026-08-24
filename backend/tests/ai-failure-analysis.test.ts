import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { sanitizeRecord, sanitizeText } from "../src/ai/sanitize.js";
import { parseAnalysisResponse } from "../src/ai/validate-response.js";
import { AnalysisProviderError, type FailureAnalysisInput, type FailureAnalysisProvider, type FailureAnalysisResult } from "../src/ai/provider.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { failureAnalysisService } from "../src/services/failure-analysis-service.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { jobExecutionService } from "../src/services/job-execution-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `ai.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  return email;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

class MockProvider implements FailureAnalysisProvider {
  readonly name = "mock";
  readonly model = "mock-model";
  constructor(private readonly impl: (input: FailureAnalysisInput) => Promise<FailureAnalysisResult>) {}
  analyze(input: FailureAnalysisInput): Promise<FailureAnalysisResult> {
    return this.impl(input);
  }
}

async function register() {
  const email = uniqueEmail();
  const response = await request(app).post("/api/v1/auth/register").send({
    email,
    password: "password12",
    name: "Nagesh",
  });
  return { token: response.body.data.token as string, userId: response.body.data.user.id as string };
}

async function failedJob(token: string) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "AI Org", slug: `aiorg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "AI Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      retryPolicy: {
        strategy: "FIXED",
        maxAttempts: 1,
        baseDelayMs: 1,
        maxDelayMs: 1,
        jitterEnabled: false,
      },
    });
  const created = await request(app)
    .post(`/api/v1/queues/${queue.body.data.queue.id}/jobs`)
    .set(auth(token))
    .send({ handler: "fail", payload: { message: "Connection refused to payment-service", authorization: "Bearer secret-token" } });
  const worker = await workerRuntimeService.register({
    projectId: project.body.data.project.id,
    name: `ai-${Date.now()}`,
  });
  await workerRuntimeService.markActive(worker.id);
  const claimed = await jobClaimService.claimNext(project.body.data.project.id, worker.id);
  await jobExecutionService.run(claimed!);
  const job = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
  expect(job?.status).toBe("DEAD_LETTER");
  return { jobId: job!.id, token };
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

describe("AI response validation", () => {
  it("accepts a valid structured response", () => {
    const parsed = parseAnalysisResponse({
      category: "NETWORK_ERROR",
      summary: "Payment service was unreachable.",
      probableCause: "Downstream service unavailable.",
      recommendation: "Retry with backoff.",
      confidence: 0.87,
    });
    expect(parsed.category).toBe("NETWORK_ERROR");
    expect(parsed.confidence).toBe(0.87);
  });

  it("rejects invalid JSON shapes and unknown categories", () => {
    expect(() => parseAnalysisResponse("nope")).toThrow(AnalysisProviderError);
    expect(() =>
      parseAnalysisResponse({
        category: "EXPLODE_PROD",
        summary: "x",
        probableCause: "y",
        recommendation: "z",
        confidence: 0.2,
      }),
    ).toThrow(/category/);
    expect(() =>
      parseAnalysisResponse({
        category: "TIMEOUT",
        summary: "x",
        probableCause: "y",
        recommendation: "z",
        confidence: 2,
      }),
    ).toThrow(/confidence/);
  });
});

describe("sensitive data sanitization", () => {
  it("redacts secrets from text and records", () => {
    expect(sanitizeText("Authorization: Bearer abc.def.ghi")).toMatch(/REDACTED/);
    expect(sanitizeText("password=supersecret")).toMatch(/REDACTED/);
    const cleaned = sanitizeRecord({
      authorization: "Bearer abc",
      message: "ok",
      nested: { apiKey: "k-123", note: "fine" },
    }) as Record<string, unknown>;
    expect(cleaned.authorization).toBe("[REDACTED]");
    expect((cleaned.nested as Record<string, unknown>).apiKey).toBe("[REDACTED]");
    expect(cleaned.message).toBe("ok");
  });
});

describe("AI failure analysis service", () => {
  it("stores a valid analysis without changing job state", async () => {
    const { token, userId } = await register();
    const { jobId } = await failedJob(token);
    const before = await prisma.job.findUnique({ where: { id: jobId } });
    const result = await failureAnalysisService.analyze(
      userId,
      jobId,
      new MockProvider(async () => ({
        category: "NETWORK_ERROR",
        summary: "The payment service was unreachable during execution.",
        probableCause: "Downstream service unavailable or network connectivity failure.",
        recommendation: "Retry using exponential backoff and inspect downstream service health.",
        confidence: 0.87,
      })),
    );
    expect(result.analysis?.status).toBe("READY");
    expect(result.analysis?.category).toBe("NETWORK_ERROR");
    const after = await prisma.job.findUnique({ where: { id: jobId } });
    expect(after?.status).toBe(before?.status);
    const get = await request(app).get(`/api/v1/jobs/${jobId}/failure-analysis`).set(auth(token));
    expect(get.status).toBe(200);
    expect(get.body.data.analysis.summary).toMatch(/payment service/i);
    expect(get.body.data.analysis.category).toBe("NETWORK_ERROR");
    expect(get.body.data.analysis.confidence).toBe(0.87);
  });

  it("records invalid, timeout, and unavailable provider errors without mutating the job", async () => {
    const { token, userId } = await register();
    const { jobId } = await failedJob(token);
    const before = await prisma.job.findUnique({ where: { id: jobId } });

    const invalid = await failureAnalysisService.analyze(
      userId,
      jobId,
      new MockProvider(async () => {
        throw new AnalysisProviderError("invalid", "bad json");
      }),
    );
    expect(invalid.analysis?.status).toBe("FAILED");

    const timeout = await failureAnalysisService.analyze(
      userId,
      jobId,
      new MockProvider(async () => {
        throw new AnalysisProviderError("timeout", "AI provider timed out");
      }),
    );
    expect(timeout.analysis?.error).toMatch(/timed out/i);

    const unavailable = await failureAnalysisService.analyze(
      userId,
      jobId,
      new MockProvider(async () => {
        throw new AnalysisProviderError("unavailable", "AI provider is unavailable");
      }),
    );
    expect(unavailable.analysis?.status).toBe("FAILED");
    expect((await prisma.job.findUnique({ where: { id: jobId } }))?.status).toBe(before?.status);
  });

  it("does not send raw secrets in the provider payload", async () => {
    const { token, userId } = await register();
    const { jobId } = await failedJob(token);
    let seen: FailureAnalysisInput | null = null;
    await failureAnalysisService.analyze(
      userId,
      jobId,
      new MockProvider(async (input) => {
        seen = input;
        return {
          category: "APPLICATION_ERROR",
          summary: "Handler failed.",
          probableCause: "Allowlisted fail handler.",
          recommendation: "Inspect logs.",
          confidence: 0.5,
        };
      }),
    );
    expect(JSON.stringify(seen)).not.toMatch(/secret-token/);
    expect(JSON.stringify(seen)).not.toMatch(/Bearer secret/i);
  });

  it("POST /failure-analysis without an API key does not change job state", async () => {
    const { token } = await register();
    const { jobId } = await failedJob(token);
    const before = await prisma.job.findUnique({ where: { id: jobId } });
    const created = await request(app).post(`/api/v1/jobs/${jobId}/failure-analysis`).set(auth(token));
    expect(created.status).toBe(200);
    expect(created.body.data.analysis.status).toBe("UNAVAILABLE");
    expect(created.body.data.enabled).toBe(false);
    expect((await prisma.job.findUnique({ where: { id: jobId } }))?.status).toBe(before?.status);

    const get = await request(app).get(`/api/v1/jobs/${jobId}/failure-analysis`).set(auth(token));
    expect(get.body.data.analysis).toMatchObject({
      jobId,
      status: "UNAVAILABLE",
      category: null,
      summary: null,
      probableCause: null,
      recommendation: null,
      confidence: null,
    });
  });
});
