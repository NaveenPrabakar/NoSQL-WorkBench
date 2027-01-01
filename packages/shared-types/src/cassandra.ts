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

export interface CassandraSelectRequest {
  keyspace: string;
  statement: string;
  parameters?: unknown[];
  pageSize: number;
  pagingState?: string;
}

export interface CassandraQueryPage {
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
