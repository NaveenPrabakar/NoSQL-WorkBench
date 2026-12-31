import assert from "node:assert/strict";
import { test } from "node:test";
import { RedisDbAdapter } from "../packages/redis-adapter/src/index";
import { redisExpirationSchema } from "../apps/desktop/core/redis-edit-schema";
import { parseRedisTtl, formatRedisTtl } from "../apps/desktop/src/features/tables/redisTtl";
import type { ConnectionConfig } from "@nosql-studio/shared-types";

test("duration input converts units and rejects invalid expiration", () => {
  assert.deepEqual(parseRedisTtl("1.5", "minutes"), { kind: "expires", ttlMs: 90000 });
  assert.deepEqual(parseRedisTtl("1.001", "seconds"), { kind: "expires", ttlMs: 1001 });
  assert.deepEqual(parseRedisTtl("1", "milliseconds"), { kind: "expires", ttlMs: 1 });
  for (const input of ["0", "-1", "", "Infinity", "1e9", "0.1"]) assert.throws(() => parseRedisTtl(input, "milliseconds"));
  assert.equal(redisExpirationSchema.safeParse({ kind: "expires", ttlMs: 0 }).success, false);
  assert.equal(redisExpirationSchema.safeParse({ kind: "expires", ttlMs: 1.5 }).success, false);
  assert.equal(redisExpirationSchema.safeParse({ kind: "persistent" }).success, true);
  assert.equal(formatRedisTtl(61_001), "1m 2s");
});

test("expiration changes report the observed state and missing keys", async () => {
  let ttl = -1;
  let exists = true;
  const calls: string[] = [];
  const client = {
    isOpen: false, isReady: false,
    on() {},
    async connect() { this.isOpen = this.isReady = true; },
    async ping() {},
    destroy() { this.isOpen = this.isReady = false; },
    async pExpire(key: Buffer, ms: number) { calls.push("expire:" + key.toString()); if (!exists) return false; ttl = ms; return true; },
    async persist(key: Buffer) { calls.push("persist:" + key.toString()); if (!exists || ttl === -1) return false; ttl = -1; return true; },
    async pTTL() { return exists ? ttl : -2; },
  };
  const factory = (() => client) as unknown as NonNullable<ConstructorParameters<typeof RedisDbAdapter>[0]>;
  const config: ConnectionConfig = { id: "test", name: "Redis", engine: "redis", auth: "uri", region: "redis", host: "localhost", redis: { database: 0, topology: "standalone" } };
  const adapter = new RedisDbAdapter(factory);
  await adapter.connect(config);
  const key = { encoding: "utf8" as const, data: "test" };
  const set = adapter.redisKeyspace.setKeyExpiration;
  assert.deepEqual(await set(key, { kind: "expires", ttlMs: 5000 }), { kind: "expires", ttlMs: 5000 });
  assert.deepEqual(await set(key, { kind: "persistent" }), { kind: "persistent" });
  assert.deepEqual(await set(key, { kind: "persistent" }), { kind: "persistent" });
  exists = false;
  assert.equal(await set(key, { kind: "expires", ttlMs: 1000 }), null);
  assert.equal(await set(key, { kind: "persistent" }), null);
  await assert.rejects(set(key, { kind: "expires", ttlMs: 0 }), /positive/);
  assert.deepEqual(calls, ["expire:test", "persist:test", "persist:test", "expire:test", "persist:test"]);
  await adapter.disconnect();
});
