import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase4.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  return email;
}

async function register(name = "Nagesh") {
  const email = uniqueEmail();
  const response = await request(app).post("/api/v1/auth/register").send({
    email,
    password: "password12",
    name,
  });
  return {
    email,
    token: response.body.data.token as string,
    id: response.body.data.user.id as string,
  };
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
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

describe("organizations, projects, and queues", () => {
  it("rejects anonymous organization creation", async () => {
    const response = await request(app).post("/api/v1/organizations").send({ name: "Acme" });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("creates an organization and makes the creator ADMIN", async () => {
    const admin = await register();
    const response = await request(app)
      .post("/api/v1/organizations")
      .set(auth(admin.token))
      .send({ name: "Acme Reliability", slug: `acme-${Date.now()}` });

    createdSlugs.push(response.body.data.organization.slug);
    expect(response.status).toBe(201);
    expect(response.body.data.organization.name).toBe("Acme Reliability");

    const me = await request(app)
      .get(`/api/v1/organizations/${response.body.data.organization.id}`)
      .set(auth(admin.token));
    expect(me.status).toBe(200);
    expect(me.body.data.organization.role).toBe("ADMIN");
  });

  it("lets an admin create a project and queue, then persist pause/resume", async () => {
    const admin = await register();
    const org = await request(app)
      .post("/api/v1/organizations")
      .set(auth(admin.token))
      .send({ name: "Ops", slug: `ops-${Date.now()}` });
    createdSlugs.push(org.body.data.organization.slug);

    const project = await request(app)
      .post("/api/v1/projects")
      .set(auth(admin.token))
      .send({
        organizationId: org.body.data.organization.id,
        name: "Payments",
        slug: "payments",
      });
    expect(project.status).toBe(201);

    const queue = await request(app)
      .post("/api/v1/queues")
      .set(auth(admin.token))
      .send({
        projectId: project.body.data.project.id,
        name: "settlements",
        concurrency: 2,
        defaultPriority: "HIGH",
        retryPolicy: { strategy: "LINEAR", maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 8000 },
      });
    expect(queue.status).toBe(201);
    expect(queue.body.data.queue.concurrency).toBe(2);
    expect(queue.body.data.queue.status).toBe("ACTIVE");
    expect(queue.body.data.queue.retryPolicy.strategy).toBe("LINEAR");
    expect(queue.body.data.queue.stats.depth).toBe(0);

    const paused = await request(app)
      .post(`/api/v1/queues/${queue.body.data.queue.id}/pause`)
      .set(auth(admin.token));
    expect(paused.status).toBe(200);
    expect(paused.body.data.queue.status).toBe("PAUSED");

    const persisted = await prisma.queue.findUnique({
      where: { id: queue.body.data.queue.id },
    });
    expect(persisted?.status).toBe("PAUSED");

    const resumed = await request(app)
      .post(`/api/v1/queues/${queue.body.data.queue.id}/resume`)
      .set(auth(admin.token));
    expect(resumed.status).toBe(200);
    expect(resumed.body.data.queue.status).toBe("ACTIVE");
  });

  it("enforces RBAC: members can read, managers can pause, members cannot", async () => {
    const admin = await register("Admin");
    const manager = await register("Manager");
    const member = await register("Member");
    const outsider = await register("Outsider");

    const org = await request(app)
      .post("/api/v1/organizations")
      .set(auth(admin.token))
      .send({ name: "RBAC Org", slug: `rbac-${Date.now()}` });
    createdSlugs.push(org.body.data.organization.slug);
    const organizationId = org.body.data.organization.id as string;

    await request(app)
      .post(`/api/v1/organizations/${organizationId}/members`)
      .set(auth(admin.token))
      .send({ email: manager.email, role: "MANAGER" });
    await request(app)
      .post(`/api/v1/organizations/${organizationId}/members`)
      .set(auth(admin.token))
      .send({ email: member.email, role: "MEMBER" });

    const projectByMember = await request(app)
      .post("/api/v1/projects")
      .set(auth(member.token))
      .send({ organizationId, name: "Should Fail" });
    expect(projectByMember.status).toBe(403);

    const project = await request(app)
      .post("/api/v1/projects")
      .set(auth(admin.token))
      .send({ organizationId, name: "Core", slug: "core" });
    expect(project.status).toBe(201);

    const queueByMember = await request(app)
      .post("/api/v1/queues")
      .set(auth(member.token))
      .send({ projectId: project.body.data.project.id, name: "denied" });
    expect(queueByMember.status).toBe(403);

    const queue = await request(app)
      .post("/api/v1/queues")
      .set(auth(manager.token))
      .send({ projectId: project.body.data.project.id, name: "ingest", concurrency: 3 });
    expect(queue.status).toBe(201);

    const memberPause = await request(app)
      .post(`/api/v1/queues/${queue.body.data.queue.id}/pause`)
      .set(auth(member.token));
    expect(memberPause.status).toBe(403);

    const managerPause = await request(app)
      .post(`/api/v1/queues/${queue.body.data.queue.id}/pause`)
      .set(auth(manager.token));
    expect(managerPause.status).toBe(200);
    expect(managerPause.body.data.queue.status).toBe("PAUSED");

    const outsiderRead = await request(app)
      .get(`/api/v1/organizations/${organizationId}`)
      .set(auth(outsider.token));
    expect(outsiderRead.status).toBe(404);
  });

  it("rejects invalid queue configuration", async () => {
    const admin = await register();
    const org = await request(app)
      .post("/api/v1/organizations")
      .set(auth(admin.token))
      .send({ name: "Invalid", slug: `invalid-${Date.now()}` });
    createdSlugs.push(org.body.data.organization.slug);

    const project = await request(app)
      .post("/api/v1/projects")
      .set(auth(admin.token))
      .send({ organizationId: org.body.data.organization.id, name: "Core" });

    const response = await request(app)
      .post("/api/v1/queues")
      .set(auth(admin.token))
      .send({
        projectId: project.body.data.project.id,
        name: "bad",
        concurrency: 0,
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });
});
