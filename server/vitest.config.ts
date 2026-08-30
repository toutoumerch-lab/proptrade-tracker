import { defineConfig } from "vitest/config";

export default defineConfig({
  // The client at the repository root has its own PostCSS/Tailwind setup.
  // Without this, Vite walks up and tries to load it for the server tests.
  css: { postcss: { plugins: [] } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
