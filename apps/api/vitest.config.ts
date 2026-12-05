import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Database tests need Docker + a seeded database; run them with `pnpm test:integration`.
    exclude: ["**/node_modules/**", "**/dist/**", "**/*.int.test.ts"],
  },
});
