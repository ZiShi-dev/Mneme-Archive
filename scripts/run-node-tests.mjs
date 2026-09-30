import { spawnSync } from "node:child_process";

const result = spawnSync(process.execPath, [
  "--test",
  "--test-timeout=30000",
  "server/tests/*.test.js",
  "src/tests/*.test.js",
], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "test" },
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
