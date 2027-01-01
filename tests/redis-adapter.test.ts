import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectionConfig } from "@nosql-studio/shared-types";
import { RedisDbAdapter, parseRedisKeyspaceInfo } from "../packages/redis-adapter/src/index";

const config: ConnectionConfig = {
  id: "test", name: "Redis", engine: "redis", auth: "uri", region: "redis",
  host: "127.0.0.1", port: 6379, redis: { database: 0, topology: "standalone" },
};

test("transfers stop when the selected database changes", async () => {
  const client = {
    isOpen: false, isReady: false, on() {},
    async connect() { this.isOpen = this.isReady = true; },
    async ping() {}, async select() {},
    destroy() { this.isOpen = this.isReady = false; },
  };
  const factory = (() => client) as unknown as NonNullable<ConstructorParameters<typeof RedisDbAdapter>[0]>;
  const adapter = new RedisDbAdapter(factory);
  await adapter.connect(config);
  const scope = await adapter.redisKeyspace.transferScope();
  await adapter.redisKeyspace.assertTransferScope(scope);
  await adapter.redisKeyspace.selectDatabase(1);
  await assert.rejects(adapter.redisKeyspace.assertTransferScope(scope), /database changed/);
  await adapter.disconnect();
});

test("database catalog includes the selected empty database and orders available databases", () => {
  const catalog = parseRedisKeyspaceInfo("# Keyspace\r\ndb10:keys=4,expires=1,avg_ttl=100\r\ndb2:keys=9,expires=0,avg_ttl=0\r\n", 0);
  assert.deepEqual(catalog.databases, [{ number: 0, keys: 0 }, { number: 2, keys: 9, expires: 0 }, { number: 10, keys: 4, expires: 1 }]);
  assert.equal(catalog.selected, 0);
});

test("key details report type, size and expiration or a missing key", async () => {
  const client = {
    isOpen: false, isReady: false,
    on() {},
    async connect() { this.isOpen = this.isReady = true; },
    async ping() {},
    destroy() { this.isOpen = this.isReady = false; },
    async type(key: Buffer) { return key.toString() === "missing" ? "none" : "zset"; },
    async pTTL() { return 1200; },
    async zCard() { return 3; },
    async info() { throw new Error("Unavailable"); },
  };
  const factory = (() => client) as unknown as NonNullable<ConstructorParameters<typeof RedisDbAdapter>[0]>;
  const adapter = new RedisDbAdapter(factory);
  await adapter.connect(config);
  const key = { encoding: "utf8" as const, data: "scores" };
  assert.deepEqual(await adapter.redisKeyspace.describe(key), { key, type: "sorted-set", size: 3, expiration: { kind: "expires", ttlMs: 1200 } });
  assert.equal(await adapter.redisKeyspace.describe({ ...key, data: "missing" }), null);
  assert.equal((await adapter.redisKeyspace.catalog()).selected, 0);
  assert.ok((await adapter.redisKeyspace.catalog()).warning);
  await adapter.disconnect();
});

test("key discovery preserves bytes, maps types and omits expired keys", async () => {
  const calls: (string | Buffer)[][] = [];
  const client = {
    isOpen: false, isReady: false,
    on() {},
    async connect() { this.isOpen = this.isReady = true; },
    async ping() {},
    destroy() { this.isOpen = this.isReady = false; },
    async sendCommand(args: (string | Buffer)[]) {
      calls.push(args);
      return [Buffer.from("12"), [Buffer.from("name"), Buffer.from([0xff, 0x00]), Buffer.from("gone"), Buffer.from("module")]];
    },
    async type(key: Buffer) {
      if (key.equals(Buffer.from("name"))) return "string";
      if (key.equals(Buffer.from([0xff, 0x00]))) return "zset";
      return key.toString() === "gone" ? "none" : "custom";
    },
    async select() {},
  };
  const factory = (() => client) as unknown as NonNullable<ConstructorParameters<typeof RedisDbAdapter>[0]>;
  const adapter = new RedisDbAdapter(factory);
  await assert.rejects(adapter.redisKeyspace.scan({ cursor: "0" }), /Not connected/);
  await adapter.connect(config);
  const page = await adapter.redisKeyspace.scan({ cursor: "0", pattern: { encoding: "utf8", data: "n*" }, count: 10 });
  assert.equal(page.nextCursor, "12");
  assert.deepEqual(page.keys, [
    { key: { encoding: "utf8", data: "name" }, type: "string" },
    { key: { encoding: "base64", data: "/wA=" }, type: "sorted-set" },
    { key: { encoding: "utf8", data: "module" }, type: "unsupported" },
  ]);
  assert.deepEqual(calls[0], ["SCAN", "0", "MATCH", Buffer.from("n*"), "COUNT", "10"]);
  await assert.rejects(adapter.redisKeyspace.scan({ cursor: "-1" }), /cursor/);
  await assert.rejects(adapter.redisKeyspace.scan({ cursor: "0", count: 0 }), /count/);
  await adapter.disconnect();
  assert.equal(client.isOpen, false);
});

test("database selection waits for in-flight discovery and failed selections do not block later calls", async () => {
  const events: string[] = [];
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const client = {
    isOpen: false, isReady: false,
    on() {},
    async connect() { this.isOpen = this.isReady = true; },
    async ping() {},
    destroy() { this.isOpen = this.isReady = false; },
    async sendCommand() { events.push("scan"); await wait; return [Buffer.from("0"), [Buffer.from("a")]]; },
    async type() { events.push("type"); return "hash"; },
    async select(db: number) { events.push(`select ${db}`); if (db === 99) throw new Error("Database out of range"); },
  };
  const factory = (() => client) as unknown as NonNullable<ConstructorParameters<typeof RedisDbAdapter>[0]>;
  const adapter = new RedisDbAdapter(factory);
  await adapter.connect(config);
  const scan = adapter.redisKeyspace.scan({ cursor: "0" });
  const select = adapter.redisKeyspace.selectDatabase(2);
  release();
  await scan;
  assert.equal(await select, 2);
  assert.deepEqual(events, ["scan", "type", "select 2"]);
  await assert.rejects(adapter.redisKeyspace.selectDatabase(99), /out of range/);
  await assert.rejects(adapter.redisKeyspace.selectDatabase(-1), /database number/);
  assert.equal(await adapter.redisKeyspace.selectDatabase(1), 1);
  await adapter.disconnect();
});
