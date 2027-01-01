import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ConnectionConfig, RedisBytes, RedisEditableValue, RedisKeyRef, RedisTransferRecord } from "@nosql-studio/shared-types";
import { RedisDbAdapter } from "../packages/redis-adapter/src/index";
import { exportFile, getJob, registerUpload, startExport, startImport } from "../apps/desktop/core/transfer";
import { readRedisRecords } from "../apps/desktop/core/redis-transfer-formats";

const uri = process.env.REDIS_TEST_URI ?? "redis://127.0.0.1:6380";
const parsedUri = new URL(uri);
if (parsedUri.protocol !== "redis:" || !["127.0.0.1", "localhost", "[::1]"].includes(parsedUri.hostname)) {
  throw new Error("REDIS_TEST_URI must point to a local Redis instance.");
}
const prefix = `nosql-studio-test:${randomUUID()}`;
const adapter = new RedisDbAdapter();
const keyspace = adapter.redisKeyspace;
if (!keyspace) throw new Error("Redis keyspace operations are unavailable.");
const trackedKeys: RedisBytes[] = [];
let connected = false;
let temp = "";
const config: ConnectionConfig = {
  id: "redis-integration", name: "Redis integration", engine: "redis", auth: "uri", region: "local",
  connectionString: uri, redis: { database: 0, topology: "standalone" },
};
const bytes = (data: string): RedisBytes => ({ encoding: "utf8", data });

before(async () => {
  await adapter.connect(config);
  connected = true;
  temp = await fs.mkdtemp(path.join(os.tmpdir(), "studio-redis-integration-"));
});

after(async () => {
  try {
    if (connected) {
      for (const key of trackedKeys) {
        const snapshot = await keyspace.editSnapshot(key);
        if (snapshot) await keyspace.changeKey({ kind: "delete", key, version: snapshot.version });
      }
    }
  } finally {
    try { await adapter.disconnect(); }
    finally { if (temp) await fs.rm(temp, { recursive: true, force: true }); }
  }
});

async function wait(id: string) {
  for (let i = 0; i < 1000; i++) {
    const job = getJob(id);
    if (job.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Redis transfer timed out.");
}

async function scanAll(pattern: string) {
  const found = new Map<string, RedisKeyRef>();
  let cursor = "0";
  do {
    const page = await keyspace.scan({ cursor, pattern: bytes(pattern), count: 100 });
    for (const ref of page.keys) found.set(ref.key.data, ref);
    cursor = page.nextCursor;
  } while (cursor !== "0");
  return [...found.values()];
}

test("Redis connection, key operations, expiration, streams and transfers", async () => {
  const disconnected = new RedisDbAdapter();
  await assert.rejects(disconnected.redisKeyspace!.scan({ cursor: "0" }), /Not connected/);
  assert.equal((await keyspace.catalog()).selected, 0);
  await assert.rejects(keyspace.selectDatabase(-1), /database number/);

  const entries: { suffix: string; value: RedisEditableValue }[] = [
    { suffix: "string", value: { type: "string", value: { encoding: "base64", data: "AP8=" } } },
    { suffix: "hash", value: { type: "hash", fields: [{ field: bytes("field"), value: bytes("value") }] } },
    { suffix: "list", value: { type: "list", values: [bytes("first"), bytes("second")] } },
    { suffix: "set", value: { type: "set", members: [bytes("one"), bytes("two")] } },
    { suffix: "zset", value: { type: "sorted-set", members: [{ member: bytes("one"), score: -1.5 }, { member: bytes("two"), score: 2 }] } },
    { suffix: "stream", value: { type: "stream", fields: [{ field: bytes("field"), value: bytes("value") }] } },
  ];
  const keys = entries.map(({ suffix }) => bytes(`${prefix}:${suffix}`));
  for (let i = 0; i < entries.length; i++) {
    trackedKeys.push(keys[i]);
    await keyspace.changeKey({ kind: "create", key: keys[i], value: entries[i].value });
  }

  assert.ok(await keyspace.setKeyExpiration(keys[0], { kind: "expires", ttlMs: 60_000 }));
  const details = await keyspace.describe(keys[0]);
  assert.equal(details?.expiration.kind, "expires");
  if (details?.expiration.kind === "expires") assert.ok(details.expiration.ttlMs > 0);
  const persistent = await keyspace.setKeyExpiration(keys[0], { kind: "persistent" });
  assert.equal(persistent?.kind, "persistent");
  await keyspace.setKeyExpiration(keys[0], { kind: "expires", ttlMs: 60_000 });

  await assert.rejects(keyspace.changeKey({ kind: "create", key: keys[0], value: entries[0].value }), /already exists/);
  const scanned = await scanAll(`${prefix}:*`);
  assert.deepEqual(new Set(scanned.map((ref) => ref.key.data)), new Set(keys.map((key) => key.data)));

  const streamPage = await keyspace.readValue({ key: keys[5], type: "stream", cursor: "0", count: 10 });
  assert.equal(streamPage?.entries.length, 1);
  assert.equal((await keyspace.inspectStream({ key: keys[5], count: 10 })).entries.length, 1);

  const exported = await wait(startExport(adapter, {
    source: { kind: "redis", pattern: bytes(`${prefix}:*`) }, format: "jsonl", name: "redis-integration", maxRows: 20,
  }).id);
  assert.equal(exported.state, "done");
  assert.equal(exported.rows, entries.length);
  assert.equal(exported.failed, 0);

  const records: RedisTransferRecord[] = [];
  for await (const parsed of readRedisRecords(exportFile(exported.id).path, "jsonl")) {
    if ("error" in parsed) throw new Error(parsed.error);
    records.push(parsed.record);
  }
  assert.deepEqual(new Set(records.map((record) => record.snapshot.value.type)), new Set(entries.map(({ value }) => value.type)));
  assert.equal(records.find((record) => record.snapshot.key.data === keys[0].data)?.snapshot.value.type, "string");
  const binary = records.find((record) => record.snapshot.key.data === keys[0].data);
  assert.deepEqual(binary?.snapshot.value, { type: "string", value: { encoding: "base64", data: "AP8=" } });

  const scope = await keyspace.transferScope();
  assert.equal(await keyspace.importRecord(records[0], scope), "skipped");

  const restoredPrefix = `${prefix}:restored`;
  const restored = records.map((record) => {
    const key = bytes(record.snapshot.key.data.replace(`${prefix}:`, `${restoredPrefix}:`));
    trackedKeys.push(key);
    return { ...record, snapshot: { ...record.snapshot, key } };
  });
  const importPath = path.join(temp, "redis-roundtrip.jsonl");
  await fs.writeFile(importPath, restored.map((record) => JSON.stringify(record)).join("\n") + "\n");
  const upload = registerUpload(randomUUID(), importPath, "redis-roundtrip.jsonl", (await fs.stat(importPath)).size, false);
  const imported = await wait(startImport(adapter, "Redis DB 0", [], upload.uploadId).id);
  assert.equal(imported.state, "done");
  assert.equal(imported.rows, entries.length);
  assert.equal(imported.skipped, 0);
  assert.equal(imported.failed, 0);

  const restoredScan = await scanAll(`${restoredPrefix}:*`);
  assert.deepEqual(new Set(restoredScan.map((ref) => ref.type)), new Set(entries.map(({ value }) => value.type)));
  for (const record of records) {
    const key = bytes(record.snapshot.key.data.replace(`${prefix}:`, `${restoredPrefix}:`));
    const snapshot = await keyspace.editSnapshot(key);
    assert.equal(snapshot?.type, record.snapshot.value.type);
    if (record.snapshot.value.type === "set") {
      assert.equal(snapshot?.value?.type, "set");
      if (snapshot?.value?.type === "set") {
        assert.deepEqual(snapshot.value.members.map((member) => member.data).sort(), record.snapshot.value.members.map((member) => member.data).sort());
      }
    } else if (record.snapshot.value.type !== "stream") {
      assert.deepEqual(snapshot?.value, record.snapshot.value);
    }
  }
  const restoredStream = restoredScan.find((ref) => ref.type === "stream");
  assert.ok(restoredStream);
  const originalStream = await keyspace.readValue({ key: keys[5], type: "stream", cursor: "0", count: 10 });
  const copiedStream = await keyspace.readValue({ key: restoredStream.key, type: "stream", cursor: "0", count: 10 });
  assert.equal(copiedStream?.entries[0].kind, "stream");
  assert.equal(originalStream?.entries[0].kind, "stream");
  if (copiedStream?.entries[0].kind === "stream" && originalStream?.entries[0].kind === "stream") {
    assert.equal(copiedStream.entries[0].id, originalStream.entries[0].id);
    assert.deepEqual(copiedStream.entries[0].fields, originalStream.entries[0].fields);
  }
  assert.equal((await keyspace.describe(bytes(`${restoredPrefix}:string`)))?.expiration.kind, "expires");
});
