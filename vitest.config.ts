import { defineConfig } from "vite";

/** Isolated from vite.config.ts so tests do not load @crxjs/vite-plugin. */
export default defineConfig({
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "harness/**/*.test.ts"],
    pool: "threads",
  },
});
