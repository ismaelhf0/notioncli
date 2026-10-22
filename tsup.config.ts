import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts"],
  format: ["esm"],
  target: "node20",
  platform: "node",
  clean: true,
  // keep deps external; they ship as real deps of the published package
  external: ["react", "ink", "@notionhq/client", "commander", "chalk"],
  banner: {
    js: "#!/usr/bin/env node",
  },
});
