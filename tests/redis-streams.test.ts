import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectRedisStream, redisStreamPending, validStreamId } from "../packages/redis-adapter/src/streams";

type Client = Parameters<typeof inspectRedisStream>[0];
const key = { encoding: "utf8" as const, data: "events" };
const b = (s: string) => Buffer.from(s);
function mock(responses: unknown[], calls: (string | Buffer)[][], type = "stream"): Client {
  return {
    async type() { return type; },
    async sendCommand(args: (string | Buffer)[]) {
      calls.push(args);
      const result = responses.shift();
      if (result instanceof Error) throw result;
      return result;
    },
  } as unknown as Client;
}

test("stream ranges and group metadata retain binary fields and continuation IDs", async () => {
  const calls: (string | Buffer)[][] = [];
  const client = mock([
    [[b("1-0"), [b("field"), Buffer.from([255])]], [b("2-0"), [b("x"), b("y")]]],
    [[b("name"), b("workers"), b("consumers"), 2, b("pending"), 3, b("last-delivered-id"), b("1-0"), b("lag"), 4]],
  ], calls);
  const result = await inspectRedisStream(client, { key, start: "1-0", end: "9-0", count: 1 });
  assert.equal(result.nextId, "1-0");
  assert.deepEqual(result.entries[0].fields[0].value, { encoding: "base64", data: "/w==" });
  assert.equal(result.groups?.[0].pending, 3);
  assert.equal(result.groups?.[0].lag, 4);
  assert.deepEqual(calls[0], ["XRANGE", b("events"), "1-0", "9-0", "COUNT", "2"]);
});

test("pending pages use exclusive IDs and preserve consumer bytes", async () => {
  const calls: (string | Buffer)[][] = [];
  const client = mock([[[b("2-0"), Buffer.from([255]), 120, 3], [b("3-0"), b("worker"), 10, 1]]], calls);
  const result = await redisStreamPending(client, { key, group: { encoding: "utf8", data: "g" }, afterId: "1-0", count: 1 });
  assert.equal(result.nextId, "2-0");
  assert.deepEqual(result.entries[0].consumer, { encoding: "base64", data: "/w==" });
  assert.deepEqual(calls[0].slice(0, 1), ["XPENDING"]);
  assert.equal(calls[0][3], "(1-0");
});

test("unavailable groups leave entries visible; missing and invalid streams are actionable", async () => {
  const client = mock([[[b("1-0"), [b("a"), b("b")]]], new Error("unknown command")], []);
  const result = await inspectRedisStream(client, { key, count: 10 });
  assert.equal(result.entries.length, 1);
  assert.equal(result.groups, null);
  assert.match(result.groupWarning!, /unknown command/);
  await assert.rejects(inspectRedisStream(mock([], [], "none"), { key, count: 1 }), /no longer exists/);
  await assert.rejects(redisStreamPending(mock([], [], "string"), { key, group: key, count: 1 }), /no longer a stream/);
  await assert.rejects(inspectRedisStream(mock([], []), { key, start: "9-0", end: "1-0", count: 1 }), /start ID/);
  assert.equal(validStreamId("18446744073709551616-0"), false);
  assert.equal(validStreamId("18446744073709551615-0"), true);
});
