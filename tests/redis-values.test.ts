import assert from "node:assert/strict";
import { test } from "node:test";
import { RedisValueReader } from "../packages/redis-adapter/src/values";
import type { RedisValueRequest } from "@nosql-studio/shared-types";

const b = (s: string) => Buffer.from(s);
const key = { encoding: "utf8" as const, data: "key" };
type Client = Parameters<RedisValueReader["read"]>[0];
function mock(responses: unknown[], calls: (string | Buffer)[][]): Client {
  return { async sendCommand(args: (string | Buffer)[]) {
    calls.push(args);
    assert.ok(responses.length, "Unexpected command");
    return responses.shift();
  } } as unknown as Client;
}
const request = (type: RedisValueRequest["type"], cursor = "0", count = 2): RedisValueRequest => ({ key, type, cursor, count });

test("string and list pages preserve bytes and use bounded ranges", async () => {
  const calls: (string | Buffer)[][] = [];
  const reader = new RedisValueReader();
  const client = mock([Buffer.from([255, 0, 1]), [b("a"), b("b"), b("c")], []], calls);
  const string = await reader.read(client, request("string"), "string");
  assert.deepEqual(string.entries, [{ kind: "bytes", value: { encoding: "base64", data: "/wA=" } }]);
  assert.equal(string.nextCursor, "2");
  assert.deepEqual(calls[0], ["GETRANGE", b("key"), "0", "2"]);
  const list = await reader.read(client, request("list"), "list");
  assert.equal(list.nextCursor, "2");
  assert.equal(list.entries.length, 2);
  assert.equal((await reader.read(client, request("list", "2"), "list")).nextCursor, null);
});

test("scan overflow is paged without dropping entries and tokens are key-scoped", async () => {
  const calls: (string | Buffer)[][] = [];
  const reader = new RedisValueReader();
  const client = mock([[b("12"), [b("a"), b("1"), b("b"), b("2"), b("c"), b("3")]], [b("0"), []]], calls);
  const first = await reader.read(client, request("hash"), "hash");
  assert.match(first.nextCursor!, /^page:/);
  await assert.rejects(reader.read(client, { ...request("hash", first.nextCursor!), key: { ...key, data: "other" } }, "hash"), /expired/);
  const second = await reader.read(client, request("hash", first.nextCursor!), "hash");
  assert.equal(second.entries.length, 1);
  assert.equal(second.nextCursor, "12");
  assert.equal((await reader.read(client, request("hash", "12"), "hash")).nextCursor, null);
  assert.equal(calls.length, 2);
});

test("sets, sorted sets and streams retain their distinct representations", async () => {
  const reader = new RedisValueReader();
  const calls: (string | Buffer)[][] = [];
  const client = mock([[b("0"), [b("member")]], [b("0"), [b("member"), b("inf")]], [[b("1-0"), [b("field"), b("value")]], [b("2-0"), [b("x"), b("y")]]]], calls);
  assert.equal((await reader.read(client, request("set"), "set")).entries[0].kind, "bytes");
  assert.deepEqual((await reader.read(client, request("sorted-set"), "sorted-set")).entries[0], { kind: "score", member: { encoding: "utf8", data: "member" }, score: "inf" });
  const stream = await reader.read(client, request("stream", "0", 1), "stream");
  assert.equal(stream.nextCursor, "1-0");
  assert.deepEqual(stream.entries[0], { kind: "stream", id: "1-0", fields: [{ field: { encoding: "utf8", data: "field" }, value: { encoding: "utf8", data: "value" } }] });
});

test("changed types and invalid cursors are reported", async () => {
  const reader = new RedisValueReader();
  const client = mock([], []);
  await assert.rejects(reader.read(client, request("hash"), "list"), /type changed/);
  await assert.rejects(reader.read(client, request("hash"), "unsupported"), /not supported/);
  await assert.rejects(reader.read(client, request("list", "-1"), "list"), /offset/);
  await assert.rejects(reader.read(client, request("stream", "bad"), "stream"), /entry ID/);
});
