import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";

const app = createApp();

afterAll(async () => {
  await prisma.$disconnect();
});

describe("health", () => {
  it("returns a structured ok payload", async () => {
    const response = await request(app).get("/health").set("x-request-id", "health-check-1");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe("ok");
    expect(response.body.requestId).toBe("health-check-1");
    expect(response.headers["x-request-id"]).toBe("health-check-1");
  });
});
