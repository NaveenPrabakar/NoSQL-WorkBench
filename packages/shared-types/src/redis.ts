/** Redis contracts describe standalone instances. Cluster and module-specific types are outside this contract. */
export interface RedisConnectionOptions {
  database: number;
  topology: "standalone";
}

export const REDIS_KEY_TYPES = ["string", "hash", "list", "set", "sorted-set", "stream"] as const;
export type RedisKeyType = (typeof REDIS_KEY_TYPES)[number];

/** Preserve arbitrary Redis bytes without requiring UTF-8 decoding. */
export interface RedisBytes { encoding: "utf8" | "base64"; data: string }
export interface RedisKeyRef { key: RedisBytes; type: RedisKeyType | "unsupported" }
export interface RedisScanRequest { cursor: string; pattern?: RedisBytes; count?: number }
export interface RedisScanPage { keys: RedisKeyRef[]; nextCursor: string }
export interface RedisDatabaseInfo { number: number; keys?: number; expires?: number }
export interface RedisDatabaseCatalog { selected: number; databases: RedisDatabaseInfo[]; warning?: string }
export interface RedisKeyDetails extends RedisKeyRef { expiration: RedisExpiration; size?: number }
export type RedisValueEntry =
  | { kind: "bytes"; value: RedisBytes }
  | { kind: "field"; field: RedisBytes; value: RedisBytes }
  | { kind: "score"; member: RedisBytes; score: string }
  | { kind: "stream"; id: string; fields: { field: RedisBytes; value: RedisBytes }[] };
export interface RedisValueRequest { key: RedisBytes; type: RedisKeyType; cursor: string; count?: number }
export interface RedisValuePage { type: RedisKeyType; entries: RedisValueEntry[]; nextCursor: string | null }
/** Connection-scoped discovery, available before the full value editor is implemented. */
export interface RedisStreamInspectRequest { key: RedisBytes; start?: string; end?: string; afterId?: string; count: number }
export interface RedisStreamGroup {
  name: RedisBytes; consumers: number; pending: number; lastDeliveredId: string; entriesRead?: number; lag?: number;
}
export interface RedisStreamInspection {
  entries: RedisStreamEntry[]; nextId: string | null; groups: RedisStreamGroup[] | null; groupWarning?: string;
}
export interface RedisStreamPendingRequest { key: RedisBytes; group: RedisBytes; afterId?: string; count: number }
export interface RedisPendingEntry { id: string; consumer: RedisBytes; idleMs: number; deliveries: number }
export interface RedisPendingPage { entries: RedisPendingEntry[]; nextId: string | null }
export interface RedisStreamInspector {
  inspectStream(request: RedisStreamInspectRequest): Promise<RedisStreamInspection>;
  streamPending(request: RedisStreamPendingRequest): Promise<RedisPendingPage>;
}
export interface RedisKeyspace extends RedisEditOperations, RedisStreamInspector {
  catalog(): Promise<RedisDatabaseCatalog>;
  scan(request: RedisScanRequest): Promise<RedisScanPage>;
  describe(key: RedisBytes): Promise<RedisKeyDetails | null>;
  readValue(request: RedisValueRequest): Promise<RedisValuePage | null>;
  transferScope(): Promise<string>;
  assertTransferScope(scope: string): Promise<void>;
  importRecord(record: RedisTransferRecord, scope: string): Promise<"inserted" | "skipped">;
  setKeyExpiration(key: RedisBytes, expiration: RedisExpiration): Promise<RedisExpiration | null>;
  selectDatabase(database: number): Promise<number>;
}

export type RedisEditableValue = Exclude<RedisValue, { type: "stream" }> | { type: "stream"; fields: { field: RedisBytes; value: RedisBytes }[] };
export interface RedisEditSnapshot { key: RedisBytes; type: RedisKeyType; version: string; value: Exclude<RedisValue, { type: "stream" }> | null }
export type RedisKeyChange =
  | { kind: "create"; key: RedisBytes; value: RedisEditableValue }
  | { kind: "replace"; key: RedisBytes; version: string; value: Exclude<RedisEditableValue, { type: "stream" }> }
  | { kind: "delete"; key: RedisBytes; version: string };
export interface RedisEditOperations {
  editSnapshot(key: RedisBytes): Promise<RedisEditSnapshot | null>;
  changeKey(change: RedisKeyChange): Promise<void>;
}
export interface RedisStreamEntry { id: string; fields: { field: RedisBytes; value: RedisBytes }[] }
export type RedisValue =
  | { type: "string"; value: RedisBytes }
  | { type: "hash"; fields: { field: RedisBytes; value: RedisBytes }[] }
  | { type: "list"; values: RedisBytes[] }
  | { type: "set"; members: RedisBytes[] }
  | { type: "sorted-set"; members: { member: RedisBytes; score: number }[] }
  | { type: "stream"; entries: RedisStreamEntry[] };

export type RedisExpiration = { kind: "persistent" } | { kind: "expires"; ttlMs: number };
export type RedisExpirationChange = { kind: "keep" } | RedisExpiration;
export interface RedisKeySnapshot { key: RedisBytes; value: RedisValue; expiration: RedisExpiration }
export interface RedisStreamReadRequest { key: RedisBytes; afterId?: string; count: number }
export interface RedisStreamPage { entries: RedisStreamEntry[]; nextId: string | null }

/** Transfer records retain key type, byte encoding and remaining TTL in milliseconds. */
export interface RedisTransferRecord { version: 1; snapshot: RedisKeySnapshot }
export interface RedisTransferResult { written: number; skipped: number; failed: number; firstError?: string }

/** Optional engine-specific operations. Implementations must report unsupported operations explicitly. */
export interface RedisOperations {
  scan(request: RedisScanRequest): Promise<RedisScanPage>;
  inspect(key: RedisBytes): Promise<RedisKeySnapshot | null>;
  put(key: RedisBytes, value: Exclude<RedisValue, { type: "stream" }>, expiration: RedisExpirationChange): Promise<void>;
  delete(key: RedisBytes): Promise<boolean>;
  setExpiration(key: RedisBytes, expiration: RedisExpirationChange): Promise<boolean>;
  readStream(request: RedisStreamReadRequest): Promise<RedisStreamPage>;
  appendStream(key: RedisBytes, fields: RedisStreamEntry["fields"]): Promise<string>;
  exportKeys(request: RedisScanRequest, signal: AbortSignal): AsyncIterable<RedisTransferRecord>;
  importKeys(records: RedisTransferRecord[]): Promise<RedisTransferResult>;
}
