import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    exclude: [".git/**", "**/.git/**", "node_modules/**", "**/node_modules/**", ".opencode/**", "dist/**", "tests/e2e/**", "tests/responsive/**", "tests/prod-e2e/**"]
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
