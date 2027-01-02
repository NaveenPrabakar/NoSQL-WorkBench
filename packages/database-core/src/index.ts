import type { ConnectionConfig, CreateTableSpec, PointInTimeRecoveryInfo, TableBackup, TableChange, Engine, MongoCatalog, Item, ItemsPage, ItemsRequest, StatementRequest, StatementResult, TableDetails, VectorSearchRequest, VectorSearchResponse, RedisOperations, RedisKeyspace, CassandraOperations } from "@nosql-studio/shared-types";
import { UnsupportedEngineOperationError } from "./capabilities";
export * from "./capabilities";
export { RedisDatabaseAdapter } from "./redis-adapter";
export { CassandraDatabaseAdapter } from "./cassandra-adapter";

/** Every database engine implements this. The UI only ever talks to this shape. */
export interface DatabaseAdapter {
  /** Redis operations are separate from DynamoDB tables and MongoDB collections. */
  readonly redis?: RedisOperations;
  readonly redisKeyspace?: RedisKeyspace;
  readonly cassandra?: CassandraOperations;
  mongoExportDocuments?(source: Extract<import("@nosql-studio/shared-types").ExportSource, { kind: "mongo" }>, limit: number, signal: AbortSignal): AsyncIterable<import("@nosql-studio/shared-types").Item>;
  mongoImportBatch?(collection: string, items: import("@nosql-studio/shared-types").Item[]): Promise<{ written: number; skipped: number; failed: number; firstError?: string }>;
  mongoIndexes?(collection: string): Promise<import("@nosql-studio/shared-types").MongoIndex[]>;
  mongoCreateIndex?(collection: string, spec: import("@nosql-studio/shared-types").MongoIndexSpec): Promise<void>;
  mongoDropIndex?(collection: string, name: string): Promise<void>;
  mongoAggregate?(request: import("@nosql-studio/shared-types").MongoAggregateRequest): Promise<import("@nosql-studio/shared-types").MongoAggregateResult>;
  mongoCancelAggregate?(requestId: string): Promise<void>;
  mongoGetDocument?(collection: string, id: string): Promise<string>;
  mongoChangeDocument?(change: import("@nosql-studio/shared-types").MongoDocumentChange): Promise<void>;
  mongoFind?(request: import("@nosql-studio/shared-types").MongoFindRequest): Promise<import("@nosql-studio/shared-types").MongoFindPage>;
  mongoCloseCursor?(token: string): Promise<void>;
  readonly engine: Engine;
  connect(config: ConnectionConfig): Promise<void>;
  mongoCatalog?(database?: string): Promise<MongoCatalog>;
  listTables(): Promise<string[]>;
  describeTable(name: string): Promise<TableDetails>;
  getRecoveryStatus(table: string): Promise<PointInTimeRecoveryInfo>;
  listBackups(table: string): Promise<TableBackup[]>;
  updatePointInTimeRecovery(table: string, enabled: boolean): Promise<void>;
  createBackup(table: string, backupName: string): Promise<void>;
  deleteBackup(backupArn: string): Promise<void>;
  restoreBackup(backupArn: string, targetTable: string): Promise<void>;
  restorePointInTime(table: string, targetTable: string, restoreDateTime: Date): Promise<void>;
  queryItems(req: ItemsRequest): Promise<ItemsPage>;
  searchVectors(req: VectorSearchRequest): Promise<VectorSearchResponse>;
  getItem(table: string, key: Item): Promise<Item | null>; // strongly consistent; null if there is no such item
  putItem(table: string, item: Item): Promise<void>;
  deleteItem(table: string, key: Item): Promise<void>;
  createTable(spec: CreateTableSpec): Promise<void>;
  alterTable(table: string, change: TableChange): Promise<void>;
  deleteTable(table: string): Promise<void>;
  executeStatement(req: StatementRequest): Promise<StatementResult>;
  /** Writes items in batches, retrying throttled ones. Never throws for a bad item; it is counted in `failed`. */
  batchPut(table: string, items: Item[], keyNames: string[]): Promise<{ written: number; failed: number; firstError?: string }>;
  disconnect(): Promise<void>;
}

const factories = new Map<Engine, () => DatabaseAdapter>();
export const registerAdapter = (engine: Engine, factory: () => DatabaseAdapter) => void factories.set(engine, factory);
export class UnregisteredEngineError extends Error {
  constructor(readonly engine: Engine) {
    super(`No adapter registered for engine "${engine}"`);
    this.name = "UnregisteredEngineError";
  }
}
export const createAdapter = (engine: Engine): DatabaseAdapter => {
  const f = factories.get(engine);
  if (!f) throw new UnregisteredEngineError(engine);
  return f();
};

export function requireRedisOperations(adapter: DatabaseAdapter): RedisOperations {
  if (adapter.engine !== "redis" || !adapter.redis) {
    throw new UnsupportedEngineOperationError(adapter.engine, adapter.engine === "redis" ? "redis-values" : "redis-keyspace");
  }
  return adapter.redis;
}

export function requireRedisKeyspace(adapter: DatabaseAdapter): RedisKeyspace {
  if (adapter.engine !== "redis" || !adapter.redisKeyspace) {
    throw new UnsupportedEngineOperationError(adapter.engine, "redis-keyspace");
  }
  return adapter.redisKeyspace;
}

export function requireCassandraOperations(adapter: Pick<DatabaseAdapter, "engine" | "cassandra">): CassandraOperations {
  if (adapter.engine !== "cassandra" || !adapter.cassandra) {
    throw new UnsupportedEngineOperationError(adapter.engine, "cassandra-keyspaces");
  }
  return adapter.cassandra;
}
