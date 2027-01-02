import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectionConfig } from "@nosql-studio/shared-types";
import { requireCassandraOperations, UnsupportedEngineOperationError } from "../packages/database-core/src/index";
import { CassandraDbAdapter, cassandraClientOptions } from "../packages/cassandra-adapter/src/index";

const config: ConnectionConfig = {
  id: "test", name: "Cassandra", engine: "cassandra", auth: "none", region: "cassandra",
  cassandra: { contactPoints: ["127.0.0.1"], localDataCenter: "datacenter1" },
};

type Factory = NonNullable<ConstructorParameters<typeof CassandraDbAdapter>[0]>;
type Result = { rows: Record<string, unknown>[]; pageState?: string };

function fakeDriver(execute: (query: string, params: string[], pageState?: string) => Result = () => ({ rows: [] }), failure?: Error) {
  const events: string[] = [];
  let created = 0;
  const factory = (() => {
    const id = ++created;
    return {
      async connect() { events.push(`connect:${id}`); if (failure) throw failure; },
      async shutdown() { events.push(`shutdown:${id}`); },
      async execute(query: string, params: string[], options: { pageState?: string }) { return execute(query, params, options.pageState); },
    };
  }) as unknown as Factory;
  return { factory, events };
}

test("driver options cover port, credentials and verified TLS", () => {
  const plain = cassandraClientOptions(config);
  assert.deepEqual(plain.contactPoints, ["127.0.0.1"]);
  // The data center goes to the policy; as a client option an unknown name would leak a socket.
  assert.equal(plain.localDataCenter, undefined);
  const balancing = plain.policies?.loadBalancing as unknown as { childPolicy: { localDc: string } };
  assert.equal(balancing.childPolicy.localDc, "datacenter1");
  assert.equal(plain.protocolOptions?.port, 9042);
  assert.equal(plain.keyspace, undefined);
  assert.equal(plain.credentials, undefined);
  assert.equal(plain.sslOptions, undefined);

  const secured = cassandraClientOptions({
    ...config, auth: "usernamePassword", port: 9142, tlsEnabled: true,
    cassandraCredentials: { username: "user", password: "test-only-password" },
  });
  assert.equal(secured.protocolOptions?.port, 9142);
  assert.deepEqual(secured.credentials, { username: "user", password: "test-only-password" });
  assert.equal(secured.sslOptions?.rejectUnauthorized, true);

  const ca = "-----BEGIN CERTIFICATE-----\ntest";
  assert.deepEqual(cassandraClientOptions({ ...config, tlsCaCertificate: ca }).sslOptions, { rejectUnauthorized: true, ca });
});

test("driver options refuse incomplete and unsupported profiles", () => {
  assert.throws(() => cassandraClientOptions({ ...config, cassandra: undefined }), /contact points/);
  assert.throws(() => cassandraClientOptions({ ...config, auth: "usernamePassword" }), /username and password/);
  assert.throws(() => cassandraClientOptions({
    ...config,
    ssh: { host: "bastion", port: 22, username: "me", targetHost: "127.0.0.1", targetPort: 9042, hostFingerprint: "SHA256:test", auth: "agent" },
  }), /SSH tunnels are not supported/);
});

test("a failed connection shuts the client down and leaves the adapter disconnected", async () => {
  const driver = fakeDriver(undefined, new Error("no hosts"));
  const adapter = new CassandraDbAdapter(driver.factory);
  await assert.rejects(adapter.connect(config), /Could not connect to Cassandra: no hosts/);
  assert.deepEqual(driver.events, ["connect:1", "shutdown:1"]);
  await assert.rejects(adapter.cassandra.listKeyspaces(), /Not connected/);
});

test("an unknown configured keyspace fails the connection and cleans up", async () => {
  const driver = fakeDriver();
  const adapter = new CassandraDbAdapter(driver.factory);
  await assert.rejects(
    adapter.connect({ ...config, cassandra: { ...config.cassandra!, keyspace: "Missing" } }),
    /Keyspace "Missing" does not exist/,
  );
  assert.deepEqual(driver.events, ["connect:1", "shutdown:1"]);
});

test("reconnecting closes the previous client and disconnect is idempotent", async () => {
  const driver = fakeDriver();
  const adapter = new CassandraDbAdapter(driver.factory);
  await adapter.connect(config);
  await adapter.connect(config);
  await adapter.disconnect();
  await adapter.disconnect();
  assert.deepEqual(driver.events, ["connect:1", "shutdown:1", "connect:2", "shutdown:2"]);
  await assert.rejects(adapter.cassandra.listTables("app"), /Not connected/);
});

test("keyspaces and tables are sorted and read across pages", async () => {
  const driver = fakeDriver((query, params, pageState) => {
    if (query.includes("system_schema.tables")) return { rows: [{ table_name: "users" }, { table_name: "events" }] };
    if (params.length) return { rows: params[0] === "app" ? [{ keyspace_name: "app" }] : [] };
    return pageState ? { rows: [{ keyspace_name: "app" }] } : { rows: [{ keyspace_name: "system" }], pageState: "next" };
  });
  const adapter = new CassandraDbAdapter(driver.factory);
  await adapter.connect(config);
  const operations = requireCassandraOperations(adapter);
  assert.deepEqual(await operations.listKeyspaces(), ["app", "system"]);
  assert.deepEqual(await operations.listTables("app"), ["events", "users"]);
  await assert.rejects(operations.listTables("nope"), /does not exist/);
});

test("table schema keeps key order and clustering direction", async () => {
  const column = (column_name: string, kind: string, position: number, clustering_order = "none") =>
    ({ column_name, type: "text", kind, position, clustering_order });
  const driver = fakeDriver((_query, params) => ({
    rows: params[1] === "events" ? [
      column("payload", "regular", -1), column("at", "clustering", 1, "asc"), column("region", "partition_key", 1),
      column("day", "clustering", 0, "desc"), column("owner", "static", -1), column("tenant", "partition_key", 0),
    ] : [],
  }));
  const adapter = new CassandraDbAdapter(driver.factory);
  await adapter.connect(config);
  assert.deepEqual(await adapter.cassandra.describeTable("app", "events"), {
    keyspace: "app", table: "events", columns: [
      { name: "tenant", type: "text", kind: "partition-key", position: 0 },
      { name: "region", type: "text", kind: "partition-key", position: 1 },
      { name: "day", type: "text", kind: "clustering-key", position: 0, order: "DESC" },
      { name: "at", type: "text", kind: "clustering-key", position: 1, order: "ASC" },
      { name: "owner", type: "text", kind: "static" },
      { name: "payload", type: "text", kind: "regular" },
    ],
  });
  await assert.rejects(adapter.cassandra.describeTable("app", "missing"), /does not exist/);
});

test("operations outside discovery are reported as unsupported", async () => {
  const adapter = new CassandraDbAdapter(fakeDriver().factory);
  await assert.rejects(adapter.cassandra.executeSelect({ keyspace: "app", statement: "SELECT * FROM events", pageSize: 10 }),
    (error: unknown) => error instanceof UnsupportedEngineOperationError && error.feature === "cql-read");
  await assert.rejects(adapter.putItem("events", {}), UnsupportedEngineOperationError);
  await assert.rejects(adapter.listTables(), UnsupportedEngineOperationError);
  await assert.rejects(adapter.executeStatement({ statement: "SELECT 1" }), UnsupportedEngineOperationError);
});
