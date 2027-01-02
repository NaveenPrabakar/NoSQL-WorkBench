import type { RedisConnectionOptions, RedisScanRequest, RedisScanPage, RedisDatabaseCatalog, RedisBytes, RedisKeyDetails, RedisValueRequest, RedisValuePage } from "./redis";
import type { CassandraConnectionOptions } from "./cassandra";
export * from "./redis";
export * from "./cassandra";

export type Engine = "dynamodb" | "mongodb" | "redis" | "cassandra";
export type AuthMethod = "profile" | "keys" | "local" | "default" | "uri" | "none" | "usernamePassword";
export type Environment = "development" | "staging" | "production";

export interface SshTunnelConfig {
  host: string;
  port: number;
  username: string;
  targetHost: string;
  targetPort: number;
  hostFingerprint: string;
  auth: "agent" | "identityFile";
  identityFile?: string;
  tls?: boolean;
  tlsServerName?: string;
}
export type SavedSshTunnel = SshTunnelConfig;

export interface ConnectionConfig {
  id: string;
  name: string;
  engine: Engine;
  region: string;
  auth: AuthMethod;
  profile?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  /** Database connection URI for URI-based engines. */
  connectionString?: string;
  redis?: RedisConnectionOptions;
  cassandra?: CassandraConnectionOptions;
  cassandraCredentials?: import("./cassandra").CassandraCredentials;
  database?: string;
  host?: string;
  port?: number;
  tlsEnabled?: boolean;
  endpoint?: string; // e.g. http://localhost:8000 for DynamoDB Local
  environment?: Environment;
  tlsCaCertificate?: string;
  ssh?: SshTunnelConfig;
  allowProductionWrites?: boolean; // session-only; never stored with a saved connection
  readOnly?: boolean; // defaults to true: writes are blocked server-side
  allowSchemaChanges?: boolean; // defaults to false; only honoured when readOnly is off
}
export type CassandraConnectionConfig = Omit<ConnectionConfig, "engine" | "auth"> & {
  engine: "cassandra";
  auth: import("./cassandra").CassandraAuthMethod;
  cassandra: CassandraConnectionOptions;
  cassandraCredentials?: import("./cassandra").CassandraCredentials;
};

/** What the renderer is allowed to see about a connection (no secrets). */
export type ConnectionSummary = Pick<ConnectionConfig, "id" | "name" | "engine" | "region" | "endpoint" | "database" | "host" | "port" | "tlsEnabled" | "environment" | "readOnly" | "allowSchemaChanges" | "redis" | "cassandra"> & { ssh?: SavedSshTunnel };
export type RedisConnectionConfig = ConnectionConfig & { engine: "redis"; auth: "uri"; redis: RedisConnectionOptions };

export type KeyType = "S" | "N" | "B";
export interface KeyDef { name: string; type: KeyType }
export interface GsiSpec { name: string; partitionKey: KeyDef; sortKey?: KeyDef; projection: "ALL" | "KEYS_ONLY"; provisioned?: { read: number; write: number } }
export type Billing = { mode: "on-demand" } | { mode: "provisioned"; read: number; write: number };
export interface CreateTableSpec { name: string; partitionKey: KeyDef; sortKey?: KeyDef; billing: Billing; deletionProtection?: boolean; gsis: GsiSpec[] }
export type TableChange =
  | { kind: "addGsi"; gsi: GsiSpec }
  | { kind: "deleteGsi"; indexName: string; confirmName: string }
  | { kind: "billing"; billing: Billing }
  | { kind: "deletionProtection"; enabled: boolean }
  | { kind: "ttl"; enabled: boolean; attribute?: string };

export interface KeySchemaEntry { name: string; type: "HASH" | "RANGE"; attrType?: string }
export interface IndexInfo { name: string; kind: "GSI" | "LSI"; keys: KeySchemaEntry[]; projection?: string; status?: string; backfilling?: boolean }
export interface VectorIndexInfo { name: string; dimensions: number; distanceFunction: string; status?: string; backfilling?: boolean; vectorAttribute?: string }
export interface MongoCollectionInfo {
  name: string;
  type: string;
  estimatedCount?: number;
  options?: Record<string, unknown>;
}
export interface MongoCatalog {
  database: string;
  databases: string[];
  collections: MongoCollectionInfo[];
  databaseListWarning?: string;
}

export interface TableDetails {
  name: string;
  status?: string;
  itemCount?: number;
  sizeBytes?: number;
  billingMode?: string;
  provisioned?: { read: number; write: number };
  deletionProtection?: boolean;
  ttl?: { enabled: boolean; attribute?: string; status?: string };
  streams?: { enabled: boolean; viewType?: string };
  arn?: string;
  attributes: KeyDef[]; // every key attribute the table or its indexes declare, with its type
  keys: KeySchemaEntry[];
  indexes: IndexInfo[];
  vectorIndexes: VectorIndexInfo[];
}

export interface PointInTimeRecoveryInfo {
  continuousBackupsStatus?: string;
  pointInTimeRecoveryStatus?: string;
  earliestRestorableDateTime?: string;
  latestRestorableDateTime?: string;
}
export interface TableBackup {
  backupArn: string;
  backupName?: string;
  backupStatus?: string;
  creationDateTime?: string;
  sizeBytes?: number;
}

/** A stored connection as the UI sees it. Secrets never leave the main process / server. */
export interface SavedConnection {
  id: string; name: string; engine: Engine; region: string; auth: AuthMethod;
  profile?: string; endpoint?: string; database?: string; host?: string; port?: number; tlsEnabled?: boolean; redis?: RedisConnectionOptions; cassandra?: CassandraConnectionOptions; environment: Environment; tlsCaCertificate?: string; ssh?: SavedSshTunnel;
  readOnly: boolean; allowSchemaChanges: boolean; hasSecret: boolean; hasAccessKeySecret: boolean;
}
export interface SavedConnections { connections: SavedConnection[]; canStoreSecrets: boolean }
export interface PortableConnection {
  name: string; engine: Engine; region: string; auth: AuthMethod; environment: Environment;
  profile?: string; endpoint?: string; database?: string; host?: string; port?: number; tlsEnabled?: boolean; redis?: RedisConnectionOptions; cassandra?: CassandraConnectionOptions; tlsCaCertificate?: string; ssh?: SavedSshTunnel;
  readOnly: boolean; allowSchemaChanges: boolean;
}
export interface PortableConnections { version: 1; connections: PortableConnection[] }

export interface SavedQuery {
  id: string;
  name: string;
  folder: string;
  statement: string;
  parameters?: unknown[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface SaveQueryInput {
  id?: string;
  name: string;
  folder?: string;
  statement: string;
  parameters?: unknown[];
  favorite?: boolean;
}
export interface SavedQueries { queries: SavedQuery[] }

export type Item = Record<string, unknown>; // sets are {"$set": [...]}, binary is {"$binary": "<base64>"}

export interface ItemsRequest {
  table: string;
  mode: "scan" | "query";
  indexName?: string;
  keyCondition?: string;
  filter?: string;
  names?: Record<string, string>;
  values?: Record<string, unknown>;
  limit: number;
  startKey?: Item;
  forward?: boolean;
}
export interface ItemsPage { items: Item[]; lastKey: Item | null; count: number; scannedCount: number; consumedCapacity?: number; ms: number }

export type MongoFindRequest =
  | { collection: string; filter?: string; sort?: string; projection?: string; limit: number; pageSize: number }
  | { token: string };
export interface MongoFindPage {
  items: Item[];
  nextToken: string | null;
  truncated: boolean;
  totalShown: number;
  ms: number;
}
export type MongoDocumentChange =
  | { kind: "create"; collection: string; document: string }
  | { kind: "replace"; collection: string; original: string; document: string }
  | { kind: "delete"; collection: string; original: string };
export interface MongoAggregateRequest {
  collection: string;
  pipeline: string;
  limit: number;
  requestId: string;
}
export interface MongoAggregateResult {
  items: Item[];
  truncated: boolean;
  ms: number;
}
export interface MongoIndex {
  name: string;
  keys: { field: string; direction: number | string }[];
  options: Record<string, unknown>;
}
export interface MongoIndexSpec {
  name: string;
  keys: { field: string; direction: 1 | -1 | "text" | "hashed" }[];
  unique?: boolean;
  sparse?: boolean;
  expireAfterSeconds?: number;
  partialFilter?: string;
}

export interface VectorSearchRequest { table: string; indexName: string; vector: number[]; topK: number }
export interface VectorSearchResult { item: Item; score: number }
export interface VectorSearchResponse { results: VectorSearchResult[]; vectorSearchRequestBytes?: number; ms: number }
export type EmbeddingModel = "text-embedding-3-small" | "text-embedding-3-large" | "text-embedding-ada-002";
export interface EmbeddingRequest { text: string; model: EmbeddingModel; dimensions: number }
export interface EmbeddingResponse { vector: number[] }

export interface StatementRequest { statement: string; parameters?: unknown[]; limit?: number; nextToken?: string }
export interface StatementResult { items: Item[]; nextToken: string | null; ms: number; consumedCapacity?: number }

export type ExportFormat = "json" | "jsonl" | "csv" | "bson" | "sql";
export type ExportSource =
  | { kind: "query"; request: Omit<ItemsRequest, "limit" | "startKey"> }
  | { kind: "mongo"; collection: string; filter?: string; sort?: string; projection?: string }
  | { kind: "redis"; pattern?: import("./redis").RedisBytes }
  | { kind: "statement"; statement: string; parameters?: unknown[] };
export interface ExportRequest { source: ExportSource; format: ExportFormat; name: string; maxRows?: number }

/** Export and import both run as background jobs; the UI polls this. */
export interface JobStatus {
  id: string; kind: "export" | "import"; state: "running" | "done" | "error" | "cancelled";
  rows: number; failed: number; bytes: number; scanned?: number; capacity?: number;
  skipped?: number;
  note?: string; error?: string; fileName?: string; startedAt: number; endedAt?: number;
}
export interface UploadInfo { uploadId: string; name: string; size: number }
export interface ImportPreview { format: "json" | "jsonl" | "bson" | "sql"; sample: Item[]; checked: number; invalid: number; problems: string[]; truncated: boolean }

export type OpKind =
  | "connection.open" | "connection.close" | "log.clear"
  | "item.put" | "item.delete" | "item.restore" | "statement.write" | "import"
  | "schema.createTable" | "schema.alterTable" | "schema.deleteTable"
  | "schema.backup" | "schema.restore" | "schema.pitr";
/** One line of the operation log: a record of something that changed data or schema. */
export interface OpEntry {
  id: string; at: number;
  connection: { id: string; name: string; region: string; database?: string };
  kind: OpKind; table?: string; summary: string; ok: boolean; error?: string; ms?: number;
  details?: Record<string, unknown>;
  restorable?: "put" | "delete"; // "put": write details.before back. "delete": remove details.key (the item was new).
}
export interface OpList { entries: OpEntry[]; total: number; logError?: string }

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export const IPC = {
  openConnection: "connection:open",
  testConnection: "connection:test",
  closeConnection: "connection:close",
  describeTable: "table:describe",
  getRecoveryStatus: "table:recovery-status",
  listBackups: "table:backups",
  updatePointInTimeRecovery: "table:pitr",
  createBackup: "table:backup-create",
  deleteBackup: "table:backup-delete",
  restoreBackup: "table:backup-restore",
  restorePointInTime: "table:pitr-restore",
  mongoCatalog: "mongo:catalog",
  redisScan: "redis:scan",
  redisCatalog: "redis:catalog",
  redisDescribe: "redis:describe",
  redisReadValue: "redis:read-value",
  redisEditSnapshot: "redis:edit-snapshot",
  redisChangeKey: "redis:change-key",
  redisSetExpiration: "redis:set-expiration",
  redisInspectStream: "redis:inspect-stream",
  redisStreamPending: "redis:stream-pending",
  redisSelectDatabase: "redis:select-database",
  cassandraKeyspaces: "cassandra:keyspaces",
  cassandraTables: "cassandra:tables",
  cassandraDescribeTable: "cassandra:describe-table",
  cassandraSelect: "cassandra:select",
  mongoFind: "mongo:find",
  mongoAggregate: "mongo:aggregate",
  mongoIndexes: "mongo:indexes",
  mongoCreateIndex: "mongo:create-index",
  mongoDropIndex: "mongo:drop-index",
  mongoCancelAggregate: "mongo:cancel-aggregate",
  mongoGetDocument: "mongo:get-document",
  mongoChangeDocument: "mongo:change-document",
  mongoCloseCursor: "mongo:close-cursor",
  listTables: "table:list",
  queryItems: "items:query",
  searchVectors: "items:search-vectors",
  createEmbedding: "ai:create-embedding",
  putItem: "items:put",
  deleteItem: "items:delete",
  listOperations: "ops:list",
  restoreOperation: "ops:restore",
  clearOperations: "ops:clear",
  createTable: "table:create",
  alterTable: "table:alter",
  deleteTable: "table:delete",
  executeStatement: "stmt:execute",
  startExport: "export:start",
  saveExport: "export:save",
  jobStatus: "job:status",
  cancelJob: "job:cancel",
  pickImportFile: "import:pick",
  previewImport: "import:preview",
  startImport: "import:start",
  listConnections: "conn:list",
  saveConnection: "conn:save",
  duplicateConnection: "conn:duplicate",
  deleteConnection: "conn:delete",
  listQueries: "queries:list",
  saveQuery: "queries:save",
  deleteQuery: "queries:delete",
} as const;

/** The only surface the renderer gets (exposed as window.studio by the preload script). */
export interface StudioApi {
  testConnection(config: ConnectionConfig): Promise<Result<null>>;
  openConnection(config: ConnectionConfig): Promise<Result<{ summary: ConnectionSummary; tables: string[] }>>;
  closeConnection(): Promise<Result<null>>;
  describeTable(name: string): Promise<Result<TableDetails>>;
  getRecoveryStatus(table: string): Promise<Result<PointInTimeRecoveryInfo>>;
  listBackups(table: string): Promise<Result<TableBackup[]>>;
  updatePointInTimeRecovery(table: string, enabled: boolean): Promise<Result<null>>;
  createBackup(table: string, backupName: string): Promise<Result<null>>;
  deleteBackup(table: string, backupArn: string): Promise<Result<null>>;
  restoreBackup(table: string, backupArn: string, targetTable: string): Promise<Result<null>>;
  restorePointInTime(table: string, targetTable: string, restoreDateTime: string): Promise<Result<null>>;
  mongoCatalog(database?: string): Promise<Result<MongoCatalog>>;
  redisScan(request: RedisScanRequest): Promise<Result<RedisScanPage>>;
  redisCatalog(): Promise<Result<RedisDatabaseCatalog>>;
  redisDescribe(key: RedisBytes): Promise<Result<RedisKeyDetails | null>>;
  redisEditSnapshot(key: RedisBytes): Promise<Result<import("./redis").RedisEditSnapshot | null>>;
  redisInspectStream(request: import("./redis").RedisStreamInspectRequest): Promise<Result<import("./redis").RedisStreamInspection>>;
  redisStreamPending(request: import("./redis").RedisStreamPendingRequest): Promise<Result<import("./redis").RedisPendingPage>>;
  redisSetExpiration(key: RedisBytes, expiration: import("./redis").RedisExpiration): Promise<Result<import("./redis").RedisExpiration | null>>;
  redisChangeKey(change: import("./redis").RedisKeyChange): Promise<Result<null>>;
  redisReadValue(request: RedisValueRequest): Promise<Result<RedisValuePage | null>>;
  redisSelectDatabase(database: number): Promise<Result<number>>;
  cassandraKeyspaces(): Promise<Result<string[]>>;
  cassandraTables(keyspace: string): Promise<Result<string[]>>;
  cassandraDescribeTable(keyspace: string, table: string): Promise<Result<import("./cassandra").CassandraTableSchema>>;
  cassandraSelect(request: import("./cassandra").CassandraSelectRequest): Promise<Result<import("./cassandra").CassandraQueryPage>>;
  mongoFind(request: MongoFindRequest): Promise<Result<MongoFindPage>>;
  mongoAggregate(request: MongoAggregateRequest): Promise<Result<MongoAggregateResult>>;
  mongoIndexes(collection: string): Promise<Result<MongoIndex[]>>;
  mongoCreateIndex(collection: string, spec: MongoIndexSpec): Promise<Result<null>>;
  mongoDropIndex(collection: string, name: string, confirmName: string): Promise<Result<null>>;
  mongoCancelAggregate(requestId: string): Promise<Result<null>>;
  mongoGetDocument(collection: string, id: string): Promise<Result<string>>;
  mongoChangeDocument(change: MongoDocumentChange): Promise<Result<null>>;
  mongoCloseCursor(token: string): Promise<Result<null>>;
  listTables(): Promise<Result<string[]>>;
  queryItems(req: ItemsRequest): Promise<Result<ItemsPage>>;
  searchVectors(req: VectorSearchRequest): Promise<Result<VectorSearchResponse>>;
  createEmbedding(req: EmbeddingRequest): Promise<Result<EmbeddingResponse>>;
  putItem(table: string, item: Item): Promise<Result<null>>;
  deleteItem(table: string, key: Item): Promise<Result<null>>;
  listOperations(limit?: number): Promise<Result<OpList>>;
  restoreOperation(id: string): Promise<Result<null>>;
  clearOperations(): Promise<Result<null>>;
  createTable(spec: CreateTableSpec): Promise<Result<null>>;
  alterTable(table: string, change: TableChange): Promise<Result<null>>;
  deleteTable(table: string, confirmName: string): Promise<Result<null>>;
  executeStatement(req: StatementRequest): Promise<Result<StatementResult>>;
  startExport(req: ExportRequest): Promise<Result<{ jobId: string }>>;
  saveExport(jobId: string): Promise<Result<{ saved: boolean }>>; // desktop: save dialog. Web: browser download.
  jobStatus(jobId: string): Promise<Result<JobStatus>>;
  cancelJob(jobId: string): Promise<Result<null>>;
  pickImportFile(): Promise<Result<UploadInfo | null>>; // desktop: open dialog. Web: file picker + upload.
  previewImport(uploadId: string, table: string): Promise<Result<ImportPreview>>;
  startImport(uploadId: string, table: string): Promise<Result<{ jobId: string }>>;
  listConnections(): Promise<Result<SavedConnections>>;
  saveConnection(config: ConnectionConfig): Promise<Result<SavedConnections>>;
  duplicateConnection(id: string, newId: string, name: string): Promise<Result<SavedConnections>>;
  deleteConnection(id: string): Promise<Result<SavedConnections>>;
  listQueries(): Promise<Result<SavedQueries>>;
  saveQuery(input: SaveQueryInput): Promise<Result<SavedQueries>>;
  deleteQuery(id: string): Promise<Result<SavedQueries>>;
}
