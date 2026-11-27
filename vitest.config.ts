import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["{tests,src}/**/*.{test,spec}.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reportOnFailure: true,
      include: [
        "src/lib/itinerary-engine.ts",
        "worker/plans.ts",
        "worker/agreement.ts",
        "src/services/chat-assistance.ts",
        "src/services/language-input.ts",
      ],
      reporter: ["text", "json-summary", "json"],
    },
    exclude: ["tests/e2e/**"],
  },
});
