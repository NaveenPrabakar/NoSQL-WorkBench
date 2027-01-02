import assert from "node:assert/strict";
import { test } from "node:test";
import type { CassandraConnectionConfig, CassandraOperations, ConnectionConfig } from "@nosql-studio/shared-types";
import {
  getEngineCapabilities, requireCassandraOperations, requireEngineCapability,
  UnsupportedEngineOperationError, type DatabaseAdapter,
} from "../packages/database-core/src/index";

test("Cassandra capabilities expose keyspace, schema and bounded CQL reads without other engine semantics", () => {
  const capabilities = getEngineCapabilities("cassandra");
  assert.equal(capabilities.engine, "cassandra");
  assert.deepEqual(capabilities.features, [
    "cassandra-keyspaces", "cassandra-tables", "cassandra-table-schema", "cql-read",
  ]);
  requireEngineCapability("cassandra", "cql-read");
  assert.throws(() => requireEngineCapability("cassandra", "cql-write"), UnsupportedEngineOperationError);
  assert.throws(() => requireEngineCapability("cassandra", "partiql"), UnsupportedEngineOperationError);
  assert.throws(() => requireEngineCapability("cassandra", "mongo-find"), UnsupportedEngineOperationError);
});

test("Cassandra operations are returned only by a Cassandra adapter with the contract implemented", () => {
  const operations: CassandraOperations = {
    listKeyspaces: async () => ["app"],
    listTables: async () => ["events"],
    describeTable: async () => ({
      keyspace: "app",
      table: "events",
      columns: [
        { name: "tenant_id", type: "text", kind: "partition-key", position: 0 },
        { name: "event_id", type: "timeuuid", kind: "clustering-key", position: 0, order: "DESC" },
        { name: "payload", type: "text", kind: "regular" },
      ],
    }),
    executeSelect: async () => ({ columns: [], rows: [], pagingState: null, rowCount: 0, ms: 0 }),
  };
  const adapter = { engine: "cassandra", cassandra: operations } satisfies Pick<DatabaseAdapter, "engine" | "cassandra">;
  assert.equal(requireCassandraOperations(adapter), operations);
  assert.throws(
    () => requireCassandraOperations({ engine: "cassandra" }),
    (error: unknown) => error instanceof UnsupportedEngineOperationError &&
      error.engine === "cassandra" && error.feature === "cassandra-keyspaces",
  );
  assert.throws(
    () => requireCassandraOperations({ engine: "dynamodb" }),
    UnsupportedEngineOperationError,
  );
});

test("Cassandra connection coordinates are represented without changing existing config shapes", () => {
  const config: CassandraConnectionConfig = {
    id: "local",
    name: "Local Cassandra",
    engine: "cassandra",
    auth: "default",
    region: "local",
    cassandra: { contactPoints: ["127.0.0.1", "127.0.0.2"], localDataCenter: "datacenter1", keyspace: "app" },
  };
  const existing: ConnectionConfig = {
    id: "dynamo",
    name: "Existing DynamoDB",
    engine: "dynamodb",
    auth: "default",
    region: "us-east-1",
  };
  assert.deepEqual(config.cassandra?.contactPoints, ["127.0.0.1", "127.0.0.2"]);
  assert.equal(config.cassandra?.keyspace, "app");
  assert.equal(existing.cassandra, undefined);
});
