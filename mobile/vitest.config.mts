import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for the phone app's pure core (src/core). The UI is checked in the web preview.
export default defineConfig({
  resolve: {
    alias: { "@axis": fileURLToPath(new URL("../src", import.meta.url)) },
    // Shared desktop files import `yaml`; use this app's copy.
    dedupe: ["yaml", "marked", "ts-fsrs", "@formulajs/formulajs"],
  },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
