import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectionConfig } from "@nosql-studio/shared-types";
import { types } from "cassandra-driver";
import { requireCassandraOperations, UnsupportedEngineOperationError } from "../packages/database-core/src/index";
import { CassandraDbAdapter, cassandraClientOptions } from "../packages/cassandra-adapter/src/index";
import { browseStatement, checkSelect } from "../packages/cassandra-adapter/src/cql";
import { plainValue, typeName } from "../packages/cassandra-adapter/src/values";
import type { CassandraSelectRequest, CassandraTableSchema } from "@nosql-studio/shared-types";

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
  await assert.rejects(adapter.putItem("events", {}), UnsupportedEngineOperationError);
  await assert.rejects(adapter.listTables(), UnsupportedEngineOperationError);
  await assert.rejects(adapter.executeStatement({ statement: "SELECT 1" }), UnsupportedEngineOperationError);
});

test("only one SELECT against the open table is accepted", () => {
  const check = (statement: string) => checkSelect(statement, "app", "events");
  assert.equal(check("SELECT * FROM app.events"), "SELECT * FROM app.events");
  assert.equal(check('select * from App."events" where a = \'x;? allow filtering\';'), 'select * from App."events" where a = \'x;? allow filtering\'');
  assert.equal(check("-- from other.table\nSELECT * /* ; */ FROM app . events; // done"), "-- from other.table\nSELECT * /* ; */ FROM app . events // done");
  assert.equal(checkSelect('SELECT "from" FROM "App"."Odd""Name"', "App", 'Odd"Name'), 'SELECT "from" FROM "App"."Odd""Name"');

  assert.throws(() => check("DELETE FROM app.events WHERE a = 1"), /Only SELECT/);
  assert.throws(() => check(""), /Only SELECT/);
  assert.throws(() => check("SELECT * FROM app.events; DROP TABLE app.events"), /one statement/);
  assert.throws(() => check("SELECT * FROM app.events WHERE a = ?"), /Bind markers/);
  assert.throws(() => check("SELECT * FROM app.events ALLOW /* */ FILTERING"), /ALLOW FILTERING is not supported/);
  for (const other of ["events", "app.other", "other.events", 'app."Events"']) {
    assert.throws(() => check(`SELECT * FROM ${other}`), /can only query "app"\."events"/);
  }
  assert.throws(() => check("SELECT * FROM app.events WHERE a = 'open"), /unterminated/);
  assert.throws(() => check("SELECT * FROM app.events /* open"), /unterminated comment/);
});

const schema = (...keys: [string, string][]): CassandraTableSchema => ({
  keyspace: "app", table: "events",
  columns: keys.map(([name, type], position) => ({ name, type, kind: "partition-key", position })),
});

test("browsing needs the whole partition key and converts each value to its type", () => {
  assert.deepEqual(browseStatement(schema(["id", "int"])), { query: 'SELECT * FROM "app"."events"', params: [] });
  const built = browseStatement(schema(["Tenant", "text"], ["n", "int"], ["big", "bigint"]), { big: "9223372036854775807", n: "-5", Tenant: "a'b" });
  assert.equal(built.query, 'SELECT * FROM "app"."events" WHERE "Tenant" = ? AND "n" = ? AND "big" = ?');
  assert.deepEqual(built.params.slice(0, 2), ["a'b", -5]);
  assert.equal(String(built.params[2]), "9223372036854775807");

  assert.throws(() => browseStatement(schema(["a", "text"], ["b", "text"]), { a: "x" }), /every partition key column \(a, b\)/);
  assert.throws(() => browseStatement(schema(["a", "text"]), { other: "x" }), /every partition key column/);
  assert.throws(() => browseStatement(schema(["a", "int"]), { a: "1.5" }), /"a": Expected a whole number/);
  assert.throws(() => browseStatement(schema(["a", "tinyint"]), { a: "128" }), /whole number/);
  assert.throws(() => browseStatement(schema(["a", "uuid"]), { a: "nope" }), /UUID/);
  assert.throws(() => browseStatement(schema(["a", "timestamp"]), { a: "2026-01-01T10:00:00" }), /timestamp/);
  assert.throws(() => browseStatement(schema(["a", "blob"]), { a: "0x00" }), /Use the CQL tab/);
});

test("driver values become exact, readable JSON", () => {
  assert.deepEqual(plainValue({
    long: types.Long.fromString("9223372036854775807"), decimal: types.BigDecimal.fromString("1.50"),
    date: types.LocalDate.fromString("2026-01-31"), at: new Date("2026-01-31T13:00:00Z"), blob: Buffer.from([0, 255]),
    set: new Set([1]), map: { inner: [types.Integer.fromString("123456789012345678901234567890")] },
    tuple: new types.Tuple(1, "a"), nan: NaN, empty: undefined,
  }), {
    long: "9223372036854775807", decimal: "1.50", date: "2026-01-31", at: "2026-01-31T13:00:00.000Z", blob: "0x00ff",
    set: [1], map: { inner: ["123456789012345678901234567890"] }, tuple: [1, "a"], nan: "NaN", empty: null,
  });
  assert.match(String(plainValue(Buffer.alloc(2000))), /… \(2000 bytes\)$/);
  assert.equal(typeName({ code: 33, info: [{ code: 13 }, { code: 32, info: { code: 9 } }] }), "map<text, list<int>>");
  assert.equal(typeName({ code: 0, info: "org.apache.cassandra.db.marshal.DurationType" }), "duration");
});

test("a query asks the driver for one page at the chosen consistency", async () => {
  let seen: Record<string, unknown> = {};
  const factory = (() => ({
    async connect() {},
    async shutdown() {},
    async execute(query: string, _params: unknown[], options: Record<string, unknown>) {
      if (query.includes("system_schema.columns")) {
        return { rows: [{ column_name: "id", type: "int", kind: "partition_key", position: 0 }, { column_name: "v", type: "text", kind: "regular", position: -1 }] };
      }
      if (query.includes("WHERE v")) throw new Error("Cannot execute this query ... use ALLOW FILTERING");
      seen = { query, ...options };
      return { rows: [{ id: 1 }], columns: [{ name: "id", type: { code: 9 } }], pageState: "0a0b" };
    },
  })) as unknown as Factory;
  const adapter = new CassandraDbAdapter(factory);
  await adapter.connect(config);
  const request: CassandraSelectRequest = { keyspace: "app", table: "events", consistency: "QUORUM", pageSize: 25, pagingState: "ff" };

  const page = await adapter.cassandra.executeSelect(request);
  assert.deepEqual({ ...page, ms: 0 }, { columns: [{ name: "id", type: "int" }], rows: [{ id: 1 }], rowCount: 1, pagingState: "0a0b", ms: 0 });
  assert.deepEqual(seen, {
    query: 'SELECT * FROM "app"."events"', prepare: true, autoPage: false, fetchSize: 25, pageState: "ff",
    consistency: types.consistencies.quorum,
  });
  await assert.rejects(adapter.cassandra.executeSelect({ ...request, statement: "SELECT * FROM app.events WHERE v = 'x'" }),
    /without filtering rows\. Restrict every partition key column \(id\)/);
  await assert.rejects(adapter.cassandra.executeSelect({ ...request, statement: "SELECT * FROM app.events", partitionKey: { id: "1" } }), /not both/);
});
