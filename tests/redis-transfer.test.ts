import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DatabaseAdapter } from "@nosql-studio/database-core";
import type { RedisTransferRecord, RedisValue } from "@nosql-studio/shared-types";
import { parseRedisRecord, readRedisRecords } from "../apps/desktop/core/redis-transfer-formats";
import { cancelJob, exportFile, getJob, previewImport, registerUpload, startExport, startImport } from "../apps/desktop/core/transfer";

const b = (data: string) => ({ encoding: "utf8" as const, data });
const values: RedisValue[] = [
  { type: "string", value: { encoding: "base64", data: "/w==" } },
  { type: "hash", fields: [{ field: b("field"), value: b("value") }] },
  { type: "list", values: [b("one"), b("two")] },
  { type: "set", members: [b("member")] },
  { type: "sorted-set", members: [{ member: b("member"), score: 1.5 }] },
  { type: "stream", entries: [{ id: "1-0", fields: [{ field: b("f"), value: b("v") }] }] },
];
const records: RedisTransferRecord[] = values.map((value, i) => ({
  version: 1, snapshot: { key: b(`key:${i}`), value, expiration: i ? { kind: "persistent" } : { kind: "expires", ttlMs: 5000 } },
}));
async function wait(id: string) {
  for (let i = 0; i < 500; i++) {
    const job = getJob(id);
    if (job.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Job timed out.");
}

test("Redis records validate bytes, types, expiration and ordered stream IDs", () => {
  for (const record of records) assert.ok("record" in parseRedisRecord(record));
  assert.ok("error" in parseRedisRecord({ ...records[0], version: 2 }));
  assert.ok("error" in parseRedisRecord({ ...records[0], snapshot: { ...records[0].snapshot, expiration: { kind: "expires", ttlMs: 0 } } }));
  const stream = records[5];
  if (stream.snapshot.value.type !== "stream") throw new Error("Expected stream.");
  assert.ok("error" in parseRedisRecord({ ...stream, snapshot: { ...stream.snapshot, value: {
    type: "stream", entries: [...stream.snapshot.value.entries, ...stream.snapshot.value.entries],
  } } }));
});

test("JSON and JSONL transfers round-trip all types and report skipped and failed keys", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "redis-transfer-test-"));
  const imported: RedisTransferRecord[] = [];
  const refs = records.map((r) => ({ key: r.snapshot.key, type: r.snapshot.value.type }));
  const lookup = (key: { data: string }) => records.find((r) => r.snapshot.key.data === key.data)!;
  const adapter = {
    engine: "redis",
    redisKeyspace: {
      async transferScope() { return "1"; },
      async assertTransferScope() {},
      async scan() { return { keys: refs, nextCursor: "0" }; },
      async editSnapshot(key: { data: string }) {
        const value = lookup(key).snapshot.value;
        return { type: value.type, version: "a", value: value.type === "stream" ? null : value };
      },
      async describe(key: { data: string }) { return { type: lookup(key).snapshot.value.type, expiration: lookup(key).snapshot.expiration }; },
      async readValue() {
        const value = records[5].snapshot.value;
        return { entries: value.type === "stream" ? value.entries.map((e) => ({ kind: "stream", ...e })) : [], nextCursor: null };
      },
      async importRecord(record: RedisTransferRecord) {
        if (record.snapshot.key.data === "key:1") return "skipped";
        if (record.snapshot.key.data === "key:2") throw new Error("simulated write failure");
        imported.push(record); return "inserted";
      },
    },
  } as unknown as DatabaseAdapter;
  try {
    for (const format of ["json", "jsonl"] as const) {
      const job = await wait(startExport(adapter, { source: { kind: "redis" }, format, name: "keys", maxRows: 10 }).id);
      assert.equal(job.state, "done"); assert.equal(job.rows, 6); assert.equal(job.failed, 0);
      const file = exportFile(job.id).path;
      const actual = [];
      for await (const record of readRedisRecords(file, format)) actual.push(record);
      assert.deepEqual(actual, records.map((record) => ({ record })));
      const local = path.join(dir, `keys.${format}`);
      await fs.copyFile(file, local);
      const upload = registerUpload(`test-${format}`, local, `keys.${format}`, 0, false);
      const preview = await previewImport(upload.uploadId, [], "Redis", false, true);
      assert.equal(preview.checked, 6); assert.equal(preview.invalid, 0);
      const result = await wait(startImport(adapter, "Redis", [], upload.uploadId).id);
      assert.equal(result.rows, 4); assert.equal(result.skipped, 1); assert.equal(result.failed, 1);
    }
    assert.equal(imported.length, 8);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("truncated files and cancelled jobs report partial outcomes", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "redis-transfer-cancel-"));
  try {
    const file = path.join(dir, "broken.json");
    await fs.writeFile(file, `[${JSON.stringify(records[0])},`);
    await assert.rejects(async () => { for await (const _ of readRedisRecords(file, "json")) {} }, /incomplete/);
    const info = await fs.stat(file);
    const upload = registerUpload("truncated-json", file, "broken.json", info.size, false);
    const adapter = { engine: "redis", redisKeyspace: {
      async transferScope() { return "1"; },
      async assertTransferScope() {},
      async scan() { return { keys: [], nextCursor: "0" }; },
      async importRecord() { return "inserted"; },
    } } as unknown as DatabaseAdapter;
    const partial = await wait(startImport(adapter, "Redis", [], upload.uploadId).id);
    assert.equal(partial.state, "error");
    assert.equal(partial.rows, 1);
    assert.equal(partial.failed, 1);
    const job = startExport(adapter, { source: { kind: "redis" }, format: "json", name: "cancel", maxRows: 1 });
    cancelJob(job.id);
    assert.equal((await wait(job.id)).state, "cancelled");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
