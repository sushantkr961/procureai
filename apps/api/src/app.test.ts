import { describe, expect, it } from "vitest";
import request from "supertest";
import { loadEnv } from "./config/env";
import { testApp } from "./test/helpers";

const app = testApp([]);

describe("api skeleton", () => {
  it("GET /health returns ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("unknown routes return a JSON 404", async () => {
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("malformed JSON returns 400, not 500", async () => {
    const res = await request(app).post("/auth/login").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(400);
  });
});

describe("env validation", () => {
  const base = {
    JWT_SECRET: "a-very-long-test-secret",
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    S3_ENDPOINT: "http://localhost:9000",
    S3_ACCESS_KEY: "k",
    S3_SECRET_KEY: "s",
    S3_BUCKET: "b",
  };

  it("accepts a valid mock-AI config", () => {
    expect(loadEnv({ ...base, AI_PROVIDER: "mock" }).AI_PROVIDER).toBe("mock");
  });

  it("refuses gemini without an API key", () => {
    expect(() => loadEnv({ ...base, AI_PROVIDER: "gemini" })).toThrow(/GEMINI_API_KEY/);
  });

  it("refuses a short JWT secret", () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
  });
});
