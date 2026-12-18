import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    exclude: [".git/**", "**/.git/**", "node_modules/**", "**/node_modules/**", ".opencode/**", "dist/**", "tests/e2e/**", "tests/responsive/**", "tests/prod-e2e/**"],
    // Coverage runs only with --coverage (npm run check:coverage and CI).
    // The thresholds are a floor just under the measured baseline, not a
    // target. See docs/ci.md#test-coverage before changing them.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx,mts}", "desktop/**/*.{mjs,cjs}", "scripts/**/*.mjs"],
      exclude: ["**/*.test.*", "**/*.d.ts", "**/*.d.mts", "src/app/**/opengraph-image*/**"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-12-18: statements 6.57%, branches 4.89%, functions 5.39%, lines 7.33%.
      thresholds: { statements: 6.4, branches: 4.7, functions: 5.2, lines: 7.1 },
    },
  },
  resolve: {
    alias: [
      { find: "@/messages/", replacement: new URL("./messages/", import.meta.url).pathname },
      { find: "@/messages", replacement: new URL("./messages", import.meta.url).pathname },
      { find: "@", replacement: new URL("./src", import.meta.url).pathname }
    ]
  },
  esbuild: {
    jsx: "automatic"
  }
});
