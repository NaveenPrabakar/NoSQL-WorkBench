import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nosql-studio-tests-"));
const tests = ["cassandra-contracts", "cassandra-profiles", "cassandra-adapter", "cassandra-browser", "redis-contracts", "redis-profiles", "redis-adapter", "redis-values", "redis-edit", "redis-ttl", "redis-streams", "redis-transfer", "redis-browser", "mongo-catalog", "mongo-find", "mongo-documents", "mongo-aggregation", "mongo-indexes", "mongo-transfer", "modeling", "query-safety", "schema", "transfer", "oplog", "vector-search", "embeddings", "server-config", "auth-rate-limit", "web-session-lock", "web-upload", "connection-profiles"];
let failed = false;

try {
  for (const name of tests) {
    const outfile = path.join(tempDir, `${name}.mjs`);
    await build({
      entryPoints: [path.join(root, "tests", `${name}.test.ts`)],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile,
      banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
    });

    console.log(`\nRunning ${name}.test.ts`);
    const result = spawnSync(process.execPath, [outfile], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) failed = true;
  }
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

if (failed) process.exitCode = 1;
