import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
    env: {
      // never read or write the real desktop keyring from tests
      NT_NO_KEYRING: "1",
      // never touch the real ~/.config/nt (settings, caches, credentials)
      XDG_CONFIG_HOME: path.join(os.tmpdir(), `nt-vitest-${process.pid}`),
    },
  },
});
