import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nosql-cassandra-tests-"));
try {
  const outfile = path.join(dir, "integration.mjs");
  await build({
    entryPoints: [path.join(root, "tests", "cassandra.integration.ts")],
    bundle: true, platform: "node", format: "esm", outfile,
    banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
  });
  const result = spawnSync(process.execPath, [outfile], { stdio: "inherit", env: process.env, timeout: 120_000 }); // a leaked connection would keep it alive
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
