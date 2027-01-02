import type { CassandraColumn } from "@nosql-studio/shared-types";

export interface CassandraTableRef { keyspace: string; table: string }

// An exact list: a user keyspace may also start with "system_".
const SYSTEM_KEYSPACES = new Set(["system", "system_auth", "system_distributed", "system_schema", "system_traces"]);

export const isSystemKeyspace = (name: string) => SYSTEM_KEYSPACES.has(name);
export const cassandraTabId = ({ keyspace, table }: CassandraTableRef) => `cassandra:${JSON.stringify([keyspace, table])}`;
export const cassandraTableLabel = ({ keyspace, table }: CassandraTableRef) => `${keyspace}.${table}`;

// CQL folds unquoted identifiers to lower case, so any other name has to be quoted.
const identifier = (name: string) => (/^[a-z][a-z0-9_]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`);

/** The PRIMARY KEY clause, from columns already in key order. */
export function cassandraPrimaryKey(columns: CassandraColumn[]): string {
  const names = (kind: CassandraColumn["kind"]) => columns.filter((c) => c.kind === kind).map((c) => identifier(c.name));
  const partition = names("partition-key");
  const first = partition.length > 1 ? `(${partition.join(", ")})` : partition[0];
  return `PRIMARY KEY (${[first, ...names("clustering-key")].join(", ")})`;
}

/**
 * The tables to list under a keyspace while filtering, or null to hide the keyspace.
 * `tables` is undefined until the keyspace has been loaded.
 */
export function filterCassandraKeyspace(keyspace: string, tables: string[] | undefined, filter: string): string[] | null {
  const needle = filter.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  if (matches(keyspace)) return tables ?? [];
  const found = tables?.filter(matches) ?? [];
  return found.length ? found : null;
}
