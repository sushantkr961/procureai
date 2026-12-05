import { describe, expect, it } from "vitest";
import { loadEnv } from "../config/env";
import { runEvaluation } from "./run";

// Every evaluation scenario must pass with the mock provider (runs in CI).
describe("AI evaluation suite (mock provider)", () => {
  it("passes all scenarios", async () => {
    const env = loadEnv({
      JWT_SECRET: "eval-secret-at-least-16",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      S3_ENDPOINT: "http://localhost:8333",
      S3_ACCESS_KEY: "k",
      S3_SECRET_KEY: "s",
      S3_BUCKET: "b",
      AI_PROVIDER: "mock",
    });
    const result = await runEvaluation(env);
    expect(result.rows.length).toBeGreaterThanOrEqual(15);
    const failed = result.rows.filter((r) => !r.pass).map((r) => `${r.id}: ${r.error ?? r.actual}`);
    expect(failed).toEqual([]);
  });
});
