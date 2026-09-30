import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const cwd = fs.realpathSync.native(process.cwd());
// Vitest 4 loads test files through the native drive letter (C:). Git Bash
// starts Node with a lowercase path (c:), and Node treats those as two module
// URLs, so describe() runs against a runner that was never initialized.
// The entry path must use the same native casing as the test files.
const vitestEntry = fs.realpathSync.native(
  path.join(path.dirname(require.resolve("vitest/package.json")), "vitest.mjs"),
);
const result = spawnSync(process.execPath, [vitestEntry, ...process.argv.slice(2)], {
  cwd,
  stdio: "inherit",
  env: process.env,
});

if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
