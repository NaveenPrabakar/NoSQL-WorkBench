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
// Schema setup uses the driver directly; the adapter under test only reads.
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
