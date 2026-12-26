import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectionConfig } from "@nosql-studio/shared-types";
import { RedisDbAdapter } from "../packages/redis-adapter/src/index";

const config: ConnectionConfig = {
  id: "test", name: "Redis", engine: "redis", auth: "uri", region: "redis",
  host: "127.0.0.1", port: 6379, redis: { database: 0, topology: "standalone" },
};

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
