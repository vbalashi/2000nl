import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    globals: true,
    setupFiles: "./vitest.setup.ts",
    // Preserve the single worker used for DB tests.
    pool: "threads",
    maxWorkers: 1,
    isolate: false,
    projects: [
      {
        extends: true,
        test: {
          name: "ui",
          isolate: true,
          environment: "jsdom",
          include: ["tests/**/*.{test,spec}.{ts,tsx}"],
          exclude: ["tests/fsrs/**", "playwright/**", "node_modules/**"],
        },
      },
      {
        extends: true,
        test: {
          name: "fsrs",
          environment: "node",
          include: ["tests/fsrs/**/*.{test,spec}.{ts,tsx}"],
        },
      },
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
      "server-only": path.resolve(__dirname, "tests/server-only.ts")
    }
  }
});
