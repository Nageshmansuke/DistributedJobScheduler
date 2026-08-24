import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { userRepository } from "../src/repositories/user-repository.js";

const app = createApp();
const createdEmails: string[] = [];

function uniqueEmail(): string {
  const email = `phase3.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  return email;
}

afterEach(async () => {
  if (createdEmails.length === 0) {
    return;
  }
  await userRepository.deleteByEmails([...createdEmails]);
  createdEmails.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("authentication", () => {
  it("registers a user and returns a JWT", async () => {
    const email = uniqueEmail();
    const response = await request(app).post("/api/v1/auth/register").send({
      email,
      password: "password12",
      name: "Nagesh",
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.user.email).toBe(email);
    expect(response.body.data.user.passwordHash).toBeUndefined();
    expect(response.body.data.token).toEqual(expect.any(String));
    expect(response.body.requestId).toEqual(expect.any(String));
  });

  it("rejects invalid registration payloads", async () => {
    const response = await request(app).post("/api/v1/auth/register").send({
      email: "not-an-email",
      password: "short",
      name: "",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a duplicate email", async () => {
    const email = uniqueEmail();
    const payload = { email, password: "password12", name: "Nagesh" };

    await request(app).post("/api/v1/auth/register").send(payload);
    const response = await request(app).post("/api/v1/auth/register").send(payload);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("EMAIL_ALREADY_EXISTS");
  });

  it("logs in with valid credentials", async () => {
    const email = uniqueEmail();
    await request(app).post("/api/v1/auth/register").send({
      email,
      password: "password12",
      name: "Nagesh",
    });

    const response = await request(app).post("/api/v1/auth/login").send({
      email,
      password: "password12",
    });

    expect(response.status).toBe(200);
    expect(response.body.data.user.email).toBe(email);
    expect(response.body.data.token).toEqual(expect.any(String));
  });

  it("rejects invalid credentials", async () => {
    const email = uniqueEmail();
    await request(app).post("/api/v1/auth/register").send({
      email,
      password: "password12",
      name: "Nagesh",
    });

    const response = await request(app).post("/api/v1/auth/login").send({
      email,
      password: "wrong-password",
    });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects anonymous access to /me", async () => {
    const response = await request(app).get("/api/v1/auth/me");

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
    expect(response.body.requestId).toEqual(expect.any(String));
  });

  it("returns the current user with a valid token", async () => {
    const email = uniqueEmail();
    const registered = await request(app).post("/api/v1/auth/register").send({
      email,
      password: "password12",
      name: "Nagesh",
    });

    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${registered.body.data.token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.user.email).toBe(email);
    expect(response.body.data.user.name).toBe("Nagesh");
  });

  it("rejects a malformed bearer token", async () => {
    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer not-a-jwt");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });
});
