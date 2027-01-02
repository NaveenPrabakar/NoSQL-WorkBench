import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { Client } from "cassandra-driver";
import type { ConnectionConfig } from "@nosql-studio/shared-types";
import { CassandraDbAdapter } from "../packages/cassandra-adapter/src/index";

const address = new URL(`cassandra://${process.env.CASSANDRA_TEST_ADDRESS ?? "127.0.0.1:9043"}`);
if (!["127.0.0.1", "localhost", "[::1]"].includes(address.hostname)) {
  throw new Error("CASSANDRA_TEST_ADDRESS must point to a local Cassandra instance.");
}
const port = Number(address.port || 9042);
const keyspace = `studio_test_${randomUUID().replaceAll("-", "")}`;
const config: ConnectionConfig = {
  id: "cassandra-integration", name: "Cassandra integration", engine: "cassandra", auth: "none", region: "local", port,
  cassandra: { contactPoints: [address.hostname], localDataCenter: "datacenter1" },
};
// Schema and data setup use the driver directly; the adapter under test only reads.
const admin = new Client({ contactPoints: [address.hostname], localDataCenter: "datacenter1", protocolOptions: { port } });
const adapter = new CassandraDbAdapter();

before(async () => {
  await admin.connect();
  await admin.execute(`CREATE KEYSPACE ${keyspace} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1}`);
  await admin.execute(`CREATE TABLE ${keyspace}.events (tenant text, region text, day date, at timestamp, owner text static, payload text,
    PRIMARY KEY ((tenant, region), day, at)) WITH CLUSTERING ORDER BY (day DESC, at ASC)`);
});

after(async () => {
  try {
    await adapter.disconnect();
    await admin.execute(`DROP KEYSPACE IF EXISTS ${keyspace}`);
  } finally {
    await admin.shutdown();
  }
});

test("Cassandra connection lifecycle and schema discovery", async () => {
  await assert.rejects(adapter.cassandra.listKeyspaces(), /Not connected/);
  await assert.rejects(adapter.connect({ ...config, cassandra: { ...config.cassandra!, localDataCenter: "elsewhere" } }), /Datacenter elsewhere was not found/);
  await assert.rejects(adapter.connect({ ...config, cassandra: { ...config.cassandra!, keyspace: "studio_test_missing" } }), /does not exist/);
  await assert.rejects(adapter.cassandra.listKeyspaces(), /Not connected/);

  await adapter.connect({ ...config, cassandra: { ...config.cassandra!, keyspace } });
  assert.ok((await adapter.cassandra.listKeyspaces()).includes(keyspace));
  assert.deepEqual(await adapter.cassandra.listTables(keyspace), ["events"]);
  assert.deepEqual((await adapter.cassandra.describeTable(keyspace, "events")).columns, [
    { name: "tenant", type: "text", kind: "partition-key", position: 0 },
    { name: "region", type: "text", kind: "partition-key", position: 1 },
    { name: "day", type: "date", kind: "clustering-key", position: 0, order: "DESC" },
    { name: "at", type: "timestamp", kind: "clustering-key", position: 1, order: "ASC" },
    { name: "owner", type: "text", kind: "static" },
    { name: "payload", type: "text", kind: "regular" },
  ]);
  await assert.rejects(adapter.cassandra.describeTable(keyspace, "missing"), /does not exist/);

  await adapter.disconnect();
  await assert.rejects(adapter.cassandra.listTables(keyspace), /Not connected/);
  await adapter.connect(config);
  assert.deepEqual(await adapter.cassandra.listTables(keyspace), ["events"]);
});

const base = { keyspace, consistency: "LOCAL_ONE", pageSize: 2 } as const;

test("rows are read a page at a time, by partition or by CQL", async () => {
  await adapter.connect(config);
  for (let i = 1; i <= 5; i++) {
    await admin.execute(`INSERT INTO ${keyspace}.events (tenant, region, day, at, owner, payload) VALUES ('acme', 'eu', '2026-01-01', '2026-01-01T00:00:0${i}Z', 'kim', 'p${i}')`);
  }
  await admin.execute(`INSERT INTO ${keyspace}.events (tenant, region, day, at, payload) VALUES ('other', 'eu', '2026-01-02', '2026-01-02T00:00:00Z', 'x')`);

  const request = { ...base, table: "events", partitionKey: { tenant: "acme", region: "eu" } };
  const seen: unknown[] = [];
  let pagingState: string | undefined;
  do {
    const page = await adapter.cassandra.executeSelect({ ...request, pagingState });
    assert.ok(page.rowCount <= 2);
    seen.push(...page.rows.map((row) => row.payload));
    pagingState = page.pagingState ?? undefined;
  } while (pagingState);
  assert.deepEqual(seen, ["p1", "p2", "p3", "p4", "p5"]);

  const all = await adapter.cassandra.executeSelect({ ...base, table: "events", pageSize: 100 });
  assert.equal(all.rowCount, 6);
  assert.deepEqual(all.columns.map((column) => column.name), ["tenant", "region", "day", "at", "owner", "payload"]);

  const select = `SELECT payload FROM ${keyspace}.events WHERE tenant = 'acme' AND region = 'eu'`;
  const range = await adapter.cassandra.executeSelect({
    ...base, table: "events", pageSize: 100, consistency: "QUORUM",
    statement: `${select} AND day = '2026-01-01' AND at > '2026-01-01T00:00:03Z';`,
  });
  assert.deepEqual(range.rows, [{ payload: "p4" }, { payload: "p5" }]);
  assert.deepEqual(range.columns, [{ name: "payload", type: "text" }]);

  const run = (statement: string) => adapter.cassandra.executeSelect({ ...base, table: "events", statement });
  await assert.rejects(run(`SELECT * FROM ${keyspace}.events WHERE payload = 'p1'`), /without filtering rows.*\(tenant, region\).*\(day, at\)/);
  await assert.rejects(run(`SELECT nope FROM ${keyspace}.events`), /nope/);
});

test("driver types round-trip through key input and results", async () => {
  await admin.execute(`CREATE TYPE ${keyspace}.point (x int, y int)`);
  await admin.execute(`CREATE TABLE ${keyspace}.kinds (u uuid, d date, ts timestamp, n bigint, dec decimal, ip inet,
    vi varint, bl blob, tu timeuuid, t time, du duration, l list<int>, s set<text>, m map<text, bigint>,
    tp tuple<int, text>, pt frozen<point>, db double, ok boolean, PRIMARY KEY ((u, d, ts, n, dec, ip)))`);
  const id = randomUUID();
  await admin.execute(`INSERT INTO ${keyspace}.kinds (u, d, ts, n, dec, ip, vi, bl, tu, t, du, l, s, m, tp, pt, db, ok) VALUES (
    ${id}, '2026-01-31', '2026-01-31T13:00:00Z', 9223372036854775807, 1.50, '127.0.0.1', 123456789012345678901234567890,
    0x00ff, 50554d6e-29bb-11e5-b345-feff819cdc9f, '13:00:01', 1mo2d, [1, 2], {'a'}, {'k': 5}, (1, 'a'), {x: 1, y: 2}, 1.5, true)`);

  const page = await adapter.cassandra.executeSelect({
    ...base, table: "kinds",
    partitionKey: { u: id, d: "2026-01-31", ts: "2026-01-31T13:00:00Z", n: "9223372036854775807", dec: "1.50", ip: "127.0.0.1" },
  });
  assert.equal(page.rowCount, 1);
  const { du, ...row } = page.rows[0];
  assert.deepEqual(row, {
    u: id, d: "2026-01-31", ts: "2026-01-31T13:00:00.000Z", n: "9223372036854775807", dec: "1.50", ip: "127.0.0.1",
    vi: "123456789012345678901234567890", bl: "0x00ff", tu: "50554d6e-29bb-11e5-b345-feff819cdc9f", t: "13:00:01",
    l: [1, 2], s: ["a"], m: { k: "5" }, tp: [1, "a"], pt: { x: 1, y: 2 }, db: 1.5, ok: true,
  });
  assert.equal(du, "1mo2d");
  const types = Object.fromEntries(page.columns.map((column) => [column.name, column.type]));
  assert.deepEqual([types.du, types.m, types.tp, types.pt], ["duration", "map<text, bigint>", "tuple<int, text>", "point"]);
});
