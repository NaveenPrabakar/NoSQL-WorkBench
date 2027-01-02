import assert from "node:assert/strict";
import { test } from "node:test";
import type { CassandraColumn } from "@nosql-studio/shared-types";
import {
  cassandraPrimaryKey, cassandraTabId, cassandraTableLabel, filterCassandraKeyspace, isSystemKeyspace,
} from "../apps/desktop/src/features/browser/cassandraBrowserState";

const partition = (name: string, position: number): CassandraColumn => ({ name, type: "text", kind: "partition-key", position });
const clustering = (name: string, position: number): CassandraColumn => ({ name, type: "text", kind: "clustering-key", position, order: "ASC" });

test("only Cassandra's own keyspaces count as system keyspaces", () => {
  assert.ok(isSystemKeyspace("system"));
  assert.ok(isSystemKeyspace("system_schema"));
  assert.ok(!isSystemKeyspace("system_of_record"));
});

test("tab identities do not collide across dotted names", () => {
  assert.notEqual(cassandraTabId({ keyspace: "a.b", table: "c" }), cassandraTabId({ keyspace: "a", table: "b.c" }));
  assert.equal(cassandraTableLabel({ keyspace: "shop", table: "events" }), "shop.events");
});

test("the primary key groups a composite partition key and quotes case-sensitive names", () => {
  assert.equal(cassandraPrimaryKey([partition("id", 0)]), "PRIMARY KEY (id)");
  assert.equal(cassandraPrimaryKey([partition("id", 0), clustering("at", 0)]), "PRIMARY KEY (id, at)");
  assert.equal(cassandraPrimaryKey([partition("tenant", 0), partition("Region", 1), clustering("day", 0), { name: "note", type: "text", kind: "regular" }]),
    'PRIMARY KEY ((tenant, "Region"), day)');
});

test("filtering matches keyspaces and loaded tables", () => {
  const tables = ["events", "orders"];
  assert.deepEqual(filterCassandraKeyspace("shop", tables, ""), tables);
  assert.deepEqual(filterCassandraKeyspace("shop", tables, " SHO "), tables);
  assert.deepEqual(filterCassandraKeyspace("shop", tables, "eve"), ["events"]);
  assert.equal(filterCassandraKeyspace("shop", tables, "missing"), null);
  assert.equal(filterCassandraKeyspace("shop", undefined, "eve"), null);
  assert.deepEqual(filterCassandraKeyspace("shop", undefined, "shop"), []);
});
