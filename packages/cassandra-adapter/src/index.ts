import { Client, policies, types, type ClientOptions } from "cassandra-driver";
import { CassandraDatabaseAdapter } from "@nosql-studio/database-core";
import type {
  CassandraColumn, CassandraOperations, CassandraQueryPage, CassandraReadConsistency, CassandraSelectRequest, CassandraTableSchema, ConnectionConfig,
} from "@nosql-studio/shared-types";
import { browseStatement, checkSelect } from "./cql";
import { plainValue, typeName, type DriverType } from "./values";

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

const CONSISTENCY: Record<CassandraReadConsistency, number> = {
  LOCAL_ONE: types.consistencies.localOne, ONE: types.consistencies.one, TWO: types.consistencies.two, THREE: types.consistencies.three,
  LOCAL_QUORUM: types.consistencies.localQuorum, QUORUM: types.consistencies.quorum, ALL: types.consistencies.all,
};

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
    executeSelect: (request) => this.exclusive(() => this.select(request)),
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

  private async select(request: CassandraSelectRequest): Promise<CassandraQueryPage> {
    const { keyspace, table, statement, partitionKey } = request;
    const client = this.live();
    if (statement !== undefined && partitionKey) throw new Error("Send either a statement or partition key values, not both.");
    const { query, params } = statement === undefined
      ? browseStatement(await this.tableSchema(keyspace, table), partitionKey)
      : { query: checkSelect(statement, keyspace, table), params: [] };
    const started = Date.now();
    let result;
    try {
      result = await client.execute(query, params, {
        prepare: true, autoPage: false, fetchSize: request.pageSize, pageState: request.pagingState,
        consistency: CONSISTENCY[request.consistency],
      });
    } catch (error) {
      throw await this.explain(error, keyspace, table);
    }
    const rows = ((result.rows ?? []) as unknown as Row[]).map((row) => plainValue({ ...row }) as Row);
    const columns = ((result.columns ?? []) as unknown as { name: string; type: DriverType }[])
      .map(({ name, type }) => ({ name, type: typeName(type) }));
    return { columns, rows, rowCount: rows.length, pagingState: result.pageState ?? null, ms: Date.now() - started };
  }

  /** The server answers an unsupported WHERE clause by suggesting ALLOW FILTERING, which is not offered here. */
  private async explain(error: unknown, keyspace: string, table: string): Promise<unknown> {
    if (!(error instanceof Error) || !error.message.includes("ALLOW FILTERING")) return error;
    const { columns } = await this.tableSchema(keyspace, table);
    const names = (kind: CassandraColumn["kind"]) => columns.filter((c) => c.kind === kind).map((c) => c.name).join(", ");
    const clustering = names("clustering-key");
    return new Error(`Cassandra cannot run this without filtering rows. Restrict every partition key column (${names("partition-key")}) with = or IN` +
      (clustering ? `, then clustering columns in order (${clustering}).` : "."));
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
