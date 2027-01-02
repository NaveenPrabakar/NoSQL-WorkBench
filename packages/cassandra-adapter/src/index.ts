import { Client, policies, type ClientOptions } from "cassandra-driver";
import { CassandraDatabaseAdapter } from "@nosql-studio/database-core";
import type {
  CassandraColumn, CassandraOperations, CassandraQueryPage, CassandraSelectRequest, CassandraTableSchema, ConnectionConfig,
} from "@nosql-studio/shared-types";

/** Driver options for a saved profile. The keyspace is checked after connecting, so the driver never issues USE. */
export function cassandraClientOptions(config: ConnectionConfig): ClientOptions {
  const target = config.cassandra;
  if (config.engine !== "cassandra" || !target?.contactPoints.length || !target.localDataCenter.trim()) {
    throw new Error("Cassandra contact points and local data center are required.");
  }
  if (config.ssh) throw new Error("SSH tunnels are not supported for Cassandra.");
  if (config.auth === "usernamePassword" && !config.cassandraCredentials) {
    throw new Error("Enter both a Cassandra username and password.");
  }
  const tls = config.tlsEnabled === true || !!config.tlsCaCertificate;
  return {
    contactPoints: [...target.contactPoints],
    // Not the localDataCenter option: with an unknown name, driver 4.10 fails before pooling its first socket and never
    // closes it. The policy rejects the same name after pooling, so the failed connect releases everything.
    policies: {
      loadBalancing: new policies.loadBalancing.TokenAwarePolicy(new policies.loadBalancing.DCAwareRoundRobinPolicy(target.localDataCenter)),
    },
    protocolOptions: { port: config.port ?? 9042 },
    socketOptions: { connectTimeout: 5000 },
    ...(config.auth === "usernamePassword" ? { credentials: { ...config.cassandraCredentials! } } : {}),
    // The driver turns certificate verification off unless it is asked for.
    ...(tls ? { sslOptions: { rejectUnauthorized: true, ...(config.tlsCaCertificate ? { ca: config.tlsCaCertificate } : {}) } } : {}),
  };
}

type Row = Record<string, unknown>;

const columnRank = { "partition-key": 0, "clustering-key": 1, static: 2, regular: 2 } as const;

function toColumn(row: Row): CassandraColumn {
  const name = String(row.column_name);
  const type = String(row.type);
  const position = Number(row.position);
  switch (row.kind) {
    case "partition_key": return { name, type, kind: "partition-key", position };
    case "clustering": return { name, type, kind: "clustering-key", position, order: row.clustering_order === "desc" ? "DESC" : "ASC" };
    case "static": return { name, type, kind: "static" };
    default: return { name, type, kind: "regular" };
  }
}

/** Key columns first, in key order; the remaining columns by name. */
function compareColumns(a: CassandraColumn, b: CassandraColumn): number {
  return columnRank[a.kind] - columnRank[b.kind] ||
    ("position" in a && "position" in b ? a.position - b.position : a.name.localeCompare(b.name));
}

/** Connection lifecycle and schema discovery. Names are case-sensitive, as stored in system_schema. */
export class CassandraDbAdapter extends CassandraDatabaseAdapter {
  private client: Client | null = null;
  private pending: Promise<void> = Promise.resolve();

  readonly cassandra: CassandraOperations = {
    listKeyspaces: () => this.exclusive(async () => {
      const rows = await this.rows(this.live(), "SELECT keyspace_name FROM system_schema.keyspaces");
      return rows.map((row) => String(row.keyspace_name)).sort((a, b) => a.localeCompare(b));
    }),
    listTables: (keyspace) => this.exclusive(async () => {
      const client = this.live();
      await this.requireKeyspace(client, keyspace);
      const rows = await this.rows(client, "SELECT table_name FROM system_schema.tables WHERE keyspace_name = ?", [keyspace]);
      return rows.map((row) => String(row.table_name)).sort((a, b) => a.localeCompare(b));
    }),
    describeTable: (keyspace, table) => this.exclusive(() => this.tableSchema(keyspace, table)),
    executeSelect: async (_request: CassandraSelectRequest): Promise<CassandraQueryPage> => this.unsupported("cql-read"),
  };

  constructor(private readonly makeClient: (options: ClientOptions) => Client = (options) => new Client(options)) { super(); }

  async connect(config: ConnectionConfig): Promise<void> {
    return this.exclusive(async () => {
      await this.close();
      const client = this.makeClient(cassandraClientOptions(config));
      try {
        await client.connect();
        const keyspace = config.cassandra?.keyspace?.trim();
        if (keyspace) await this.requireKeyspace(client, keyspace);
        this.client = client;
      } catch (error) {
        // Report the connection failure, not a secondary failure while cleaning up after it.
        await client.shutdown().catch(() => undefined);
        const message = error instanceof Error ? error.message : "Connection failed";
        throw new Error(`Could not connect to Cassandra: ${message}`);
      }
    });
  }

  async disconnect(): Promise<void> {
    return this.exclusive(() => this.close());
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  private live(): Client {
    if (!this.client) throw new Error("Not connected to Cassandra.");
    return this.client;
  }

  private async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    await client?.shutdown();
  }

  private async rows(client: Client, query: string, params: string[] = []): Promise<Row[]> {
    const rows: Row[] = [];
    let pageState: string | undefined;
    do {
      const result = await client.execute(query, params, { prepare: true, pageState });
      rows.push(...(result.rows as unknown as Row[]));
      pageState = result.pageState ?? undefined;
    } while (pageState);
    return rows;
  }

  private async requireKeyspace(client: Client, keyspace: string): Promise<void> {
    const found = await this.rows(client, "SELECT keyspace_name FROM system_schema.keyspaces WHERE keyspace_name = ?", [keyspace]);
    if (!found.length) throw new Error(`Keyspace "${keyspace}" does not exist.`);
  }

  private async tableSchema(keyspace: string, table: string): Promise<CassandraTableSchema> {
    const rows = await this.rows(this.live(),
      "SELECT column_name, type, kind, position, clustering_order FROM system_schema.columns WHERE keyspace_name = ? AND table_name = ?",
      [keyspace, table]);
    // Every table has at least a partition key, so no columns means there is no such table.
    if (!rows.length) throw new Error(`Table "${keyspace}"."${table}" does not exist.`);
    return { keyspace, table, columns: rows.map(toColumn).sort(compareColumns) };
  }
}
