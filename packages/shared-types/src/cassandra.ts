export interface CassandraConnectionOptions {
  contactPoints: string[];
  localDataCenter: string;
  keyspace?: string;
}

export type CassandraAuthMethod = "none" | "usernamePassword";
export interface CassandraCredentials {
  username: string;
  password: string;
}

export type CassandraColumn =
  | { name: string; type: string; kind: "partition-key"; position: number }
  | { name: string; type: string; kind: "clustering-key"; position: number; order: "ASC" | "DESC" }
  | { name: string; type: string; kind: "static" | "regular" };

export interface CassandraTableSchema {
  keyspace: string;
  table: string;
  columns: CassandraColumn[];
}

/** Levels offered for reads. The first is the default. */
export const CASSANDRA_READ_CONSISTENCIES = ["LOCAL_ONE", "ONE", "TWO", "THREE", "LOCAL_QUORUM", "QUORUM", "ALL"] as const;
export type CassandraReadConsistency = (typeof CASSANDRA_READ_CONSISTENCIES)[number];

/** Quoting keeps the name's case and allows reserved words. */
export const quoteCqlIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Without a statement the table is browsed: one partition, or its first rows when partitionKey is absent. */
export interface CassandraSelectRequest {
  keyspace: string;
  table: string;
  consistency: CassandraReadConsistency;
  pageSize: number;
  pagingState?: string;
  statement?: string;
  partitionKey?: Record<string, string>;
}

export interface CassandraQueryPage {
  columns: { name: string; type: string }[];
  rows: Record<string, unknown>[];
  pagingState: string | null;
  rowCount: number;
  ms: number;
}

export interface CassandraOperations {
  listKeyspaces(): Promise<string[]>;
  listTables(keyspace: string): Promise<string[]>;
  describeTable(keyspace: string, table: string): Promise<CassandraTableSchema>;
  executeSelect(request: CassandraSelectRequest): Promise<CassandraQueryPage>;
}
