import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
    // never read or write the real desktop keyring from tests
    env: { NT_NO_KEYRING: "1" },
  },
});
