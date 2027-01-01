import assert from "node:assert/strict";
import { test } from "node:test";
import { redisEditSnapshot, redisChangeKey, redisImportRecord } from "../packages/redis-adapter/src/edit";
import { redisChangeSchema } from "../apps/desktop/core/redis-edit-schema";

type Client = Parameters<typeof redisEditSnapshot>[0];
const byte = (data: string) => ({ encoding: "utf8" as const, data });
const key = byte("example");
const version = "a".repeat(40);

test("edit snapshots preserve binary values and identify immutable streams", async () => {
  const responses: unknown[] = [
    [Buffer.from("hash"), Buffer.from(version), [Buffer.from("field"), Buffer.from([255])]],
    [Buffer.from("stream"), Buffer.from(version), []],
    [],
  ];
  const client = { async sendCommand() { return responses.shift(); } } as unknown as Client;
  assert.deepEqual((await redisEditSnapshot(client, key))?.value, {
    type: "hash", fields: [{ field: byte("field"), value: { encoding: "base64", data: "/w==" } }],
  });
  assert.equal((await redisEditSnapshot(client, key))?.value, null);
  assert.equal(await redisEditSnapshot(client, key), null);
});

test("changes include the expected version and preserve binary arguments", async () => {
  const calls: (string | Buffer)[][] = [];
  const client = { async type() { return "hash"; }, async sendCommand(args: (string | Buffer)[]) { calls.push(args); return 1; } } as unknown as Client;
  await redisChangeKey(client, { kind: "replace", key, version, value: { type: "hash", fields: [{ field: byte("f"), value: { encoding: "base64", data: "/w==" } }] } });
  assert.equal(calls[0][0], "EVAL");
  assert.equal(calls[0][5], "replace");
  assert.equal(calls[0][6], version);
  assert.deepEqual(calls[0].slice(7), ["HSET", "2", Buffer.from("f"), Buffer.from([255])]);
  await assert.rejects(redisChangeKey(client, { kind: "replace", key, version, value: { type: "string", value: byte("x") } }), /type changed/);
});

test("validation rejects duplicate members, invalid bytes and stream replacement", () => {
  assert.equal(redisChangeSchema.safeParse({ kind: "create", key, value: { type: "set", members: [byte("a"), { encoding: "base64", data: "YQ==" }] } }).success, false);
  assert.equal(redisChangeSchema.safeParse({ kind: "create", key, value: { type: "string", value: { encoding: "base64", data: "!" } } }).success, false);
  assert.equal(redisChangeSchema.safeParse({ kind: "replace", key, version, value: { type: "stream", fields: [] } }).success, false);
  assert.equal(redisChangeSchema.safeParse({ kind: "delete", key, version }).success, true);
});

test("stream imports retain IDs and expiration and skip existing keys", async () => {
  const calls: (string | Buffer)[][] = [];
  const client = { async sendCommand(args: (string | Buffer)[]) { calls.push(args); return 0; } } as unknown as Client;
  const result = await redisImportRecord(client, { version: 1, snapshot: {
    key, expiration: { kind: "expires", ttlMs: 5000 }, value: { type: "stream", entries: [
      { id: "1-0", fields: [{ field: byte("f"), value: byte("v") }] },
      { id: "2-0", fields: [{ field: byte("f"), value: byte("v2") }] },
    ] },
  } });
  assert.equal(result, "skipped");
  assert.match(String(calls[0][1]), /if ARGV\[1\] == 'import' then\s+if dump then return 0 end/);
  assert.deepEqual(calls[0].slice(5), ["import", "5000", "XADD", "3", "1-0", Buffer.from("f"), Buffer.from("v"),
    "XADD", "3", "2-0", Buffer.from("f"), Buffer.from("v2")]);
});
