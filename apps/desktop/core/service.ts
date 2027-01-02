import { z } from "zod";
import { redisByteSchema, redisChangeSchema, redisExpirationSchema } from "./redis-edit-schema";
import { CASSANDRA_READ_CONSISTENCIES } from "@nosql-studio/shared-types";
import type { ConnectionConfig, Item, CreateTableSpec, ExportRequest, JobStatus, ItemsRequest, TableChange, Result, StatementRequest, StudioApi, VectorSearchRequest, EmbeddingRequest } from "@nosql-studio/shared-types";
import * as transfer from "./transfer";
import { appendOp, clearOps, getOp, listOps, type NewOp } from "./oplog";
import { canStoreSecrets, deleteSaved, duplicateSaved, listSaved, saveConnection, withStoredSecrets } from "./connections";
import { deleteQuery, listQueries, saveQuery } from "./queries";
import type { SaveQueryInput } from "@nosql-studio/shared-types";
import { createAdapter, registerAdapter, requireCassandraOperations, requireEngineCapability, requireRedisKeyspace, type DatabaseAdapter } from "@nosql-studio/database-core";
import { DynamoDbAdapter } from "@nosql-studio/dynamodb-adapter";
import { MongoDbAdapter } from "@nosql-studio/mongodb-adapter";
import { RedisDbAdapter, redisConnectionUrl } from "@nosql-studio/redis-adapter";
import { CassandraDbAdapter } from "@nosql-studio/cassandra-adapter";
import { fetchWithTimeout, getProviderTimeoutMs, ProviderTimeoutError } from "./provider-http";

registerAdapter("dynamodb", () => new DynamoDbAdapter());
registerAdapter("mongodb", () => new MongoDbAdapter());
registerAdapter("redis", () => new RedisDbAdapter());
registerAdapter("cassandra", () => new CassandraDbAdapter());

const opt = z.string().optional();
const SshTunnelSchema = z.object({
  host: z.string().trim().regex(/^[A-Za-z0-9._:-]+$/, "SSH host must be a hostname or IP address"),
  port: z.number().int().min(1).max(65535),
  username: z.string().trim().min(1, "SSH username is required"),
  targetHost: z.string().trim().regex(/^[A-Za-z0-9._:-]+$/, "Tunnel destination host must be a hostname or IP address"),
  targetPort: z.number().int().min(1).max(65535),
  hostFingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{20,50}$/, "Enter the SSH server's SHA-256 host-key fingerprint"),
  auth: z.enum(["agent", "identityFile"]),
  identityFile: opt,
  tls: z.boolean().optional(),
  tlsServerName: opt,
  password: opt,
  privateKey: opt,
  passphrase: opt,
});
const ConnectionSchema = z.object({
  id: z.string(),
  name: z.string().min(1, "Give the connection a name"),
  engine: z.enum(["dynamodb", "mongodb", "redis", "cassandra"]),
  region: z.string().min(1, "Region is required"),
  auth: z.enum(["profile", "keys", "local", "default", "uri", "none", "usernamePassword"]),
  profile: opt,
  accessKeyId: opt,
  secretAccessKey: opt,
  sessionToken: opt,
  connectionString: z.string().max(4096).optional(),
  redis: z.object({ database: z.number().int().min(0).max(2147483647), topology: z.literal("standalone") }).optional(),
  cassandra: z.object({
    contactPoints: z.array(z.string().trim().min(1).max(253)).min(1).max(64),
    localDataCenter: z.string().trim().min(1).max(255),
    keyspace: z.string().trim().max(255).optional(),
  }).optional(),
  cassandraCredentials: z.object({
    username: z.string().trim().min(1).max(255),
    password: z.string().min(1).max(4096),
  }).optional(),
  database: z.string().trim().max(255).optional(),
  host: z.string().trim().max(253).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  tlsEnabled: z.boolean().optional(),
  endpoint: opt,
  environment: z.enum(["development", "staging", "production"]).default("development"),
  tlsCaCertificate: z.string().max(262144).optional(),
  ssh: SshTunnelSchema.optional(),
  allowProductionWrites: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  allowSchemaChanges: z.boolean().optional(),
}).superRefine((c, ctx) => {
  if (c.engine === "mongodb") {
    if (c.auth !== "uri") ctx.addIssue({ code: "custom", path: ["auth"], message: "MongoDB connections must use URI authentication." });
    if (c.connectionString) {
      try {
        const parsed = new URL(c.connectionString);
        if (parsed.protocol !== "mongodb:" && parsed.protocol !== "mongodb+srv:") throw new Error("scheme");
      } catch { ctx.addIssue({ code: "custom", path: ["connectionString"], message: "Enter a valid mongodb:// or mongodb+srv:// connection URI." }); }
    } else if (!c.host?.trim() || !c.database?.trim()) {
      ctx.addIssue({ code: "custom", path: ["connectionString"], message: "Enter a MongoDB connection URI, or provide both a host and database." });
    }
  } else if (c.engine === "redis") {
    if (c.auth !== "uri") ctx.addIssue({ code: "custom", path: ["auth"], message: "Redis connections must use URI authentication." });
    try { redisConnectionUrl(c as ConnectionConfig); }
    catch (error) { ctx.addIssue({ code: "custom", path: ["connectionString"], message: error instanceof Error ? error.message : "Invalid Redis connection." }); }
  } else if (c.engine === "cassandra") {
    if (!c.cassandra) ctx.addIssue({ code: "custom", path: ["cassandra"], message: "Cassandra contact points and local data center are required." });
    if (c.auth !== "none" && c.auth !== "usernamePassword") {
      ctx.addIssue({ code: "custom", path: ["auth"], message: "Choose no authentication or username/password for Cassandra." });
    }
    if (c.ssh) ctx.addIssue({ code: "custom", path: ["ssh"], message: "SSH tunnels are not supported for Cassandra." });
    if (c.auth === "none" && c.cassandraCredentials) {
      ctx.addIssue({ code: "custom", path: ["cassandraCredentials"], message: "Cassandra credentials require username/password authentication." });
    }
  } else if (c.auth === "uri") {
    ctx.addIssue({ code: "custom", path: ["auth"], message: "URI authentication requires MongoDB or Redis." });
  } else if (c.auth === "none" || c.auth === "usernamePassword") {
    ctx.addIssue({ code: "custom", path: ["auth"], message: "This authentication method is only valid for Cassandra." });
  }
  if ((c.engine === "mongodb" || c.engine === "cassandra") && c.tlsCaCertificate && c.tlsEnabled === false) {
    ctx.addIssue({ code: "custom", path: ["tlsCaCertificate"], message: "Enable TLS before supplying a custom CA certificate." });
  }
  if (c.tlsCaCertificate && !c.tlsCaCertificate.includes("-----BEGIN CERTIFICATE-----")) {
    ctx.addIssue({ code: "custom", path: ["tlsCaCertificate"], message: "TLS CA certificate must be PEM encoded." });
  }
  if (c.ssh?.tls && !c.ssh.tlsServerName?.trim()) {
    ctx.addIssue({ code: "custom", path: ["ssh", "tlsServerName"], message: "Enter the TLS server name used through the SSH tunnel." });
  }
  if (c.ssh && !c.ssh.tls && c.tlsCaCertificate) {
    ctx.addIssue({ code: "custom", path: ["tlsCaCertificate"], message: "Enable verified TLS through the SSH tunnel to use a custom TLS CA." });
  }
  if (c.ssh?.auth === "identityFile" && !c.ssh.identityFile?.trim()) {
    ctx.addIssue({ code: "custom", path: ["ssh", "identityFile"], message: "Select an SSH identity file or use the system agent." });
  }
  if (c.tlsCaCertificate && !c.ssh?.tls && c.endpoint && !/^https:\/\//i.test(c.endpoint)) {
    ctx.addIssue({ code: "custom", path: ["tlsCaCertificate"], message: "A custom TLS CA requires an HTTPS endpoint." });
  }
});

const NAME = /^[A-Za-z0-9_.-]{3,255}$/;
const KeyDefSchema = z.object({ name: z.string().min(1, "Key names can't be empty").max(255), type: z.enum(["S", "N", "B"]) });
const BillingSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("on-demand") }),
  z.object({ mode: z.literal("provisioned"), read: z.number().int().min(1).max(40000), write: z.number().int().min(1).max(40000) }),
]);
const GsiSchema = z.object({
  name: z.string().regex(NAME, "Index names are 3-255 characters: letters, digits, _ . -"),
  partitionKey: KeyDefSchema, sortKey: KeyDefSchema.optional(), projection: z.enum(["ALL", "KEYS_ONLY"]),
  provisioned: z.object({ read: z.number().int().min(1), write: z.number().int().min(1) }).optional(),
});
const CreateTableSchema = z.object({
  name: z.string().regex(NAME, "Table names are 3-255 characters: letters, digits, _ . -"),
  partitionKey: KeyDefSchema, sortKey: KeyDefSchema.optional(), billing: BillingSchema,
  deletionProtection: z.boolean().optional(), gsis: z.array(GsiSchema).max(20),
});
const ChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("addGsi"), gsi: GsiSchema }),
  z.object({ kind: z.literal("deleteGsi"), indexName: z.string().min(1), confirmName: z.string() }),
  z.object({ kind: z.literal("billing"), billing: BillingSchema }),
  z.object({ kind: z.literal("deletionProtection"), enabled: z.boolean() }),
  z.object({ kind: z.literal("ttl"), enabled: z.boolean(), attribute: z.string().min(1).max(255).optional() }),
]);
const ItemSchema = z.record(z.string(), z.unknown());
const ExportSchema = z.object({
  name: z.string().max(100).default("export"),
  format: z.enum(["json", "jsonl", "csv", "bson", "sql"]),
  maxRows: z.number().int().positive().optional(),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("redis"), pattern: redisByteSchema.optional() }),
    z.object({ kind: z.literal("mongo"), collection: z.string().min(1).max(255), filter: z.string().max(16384).optional(),
      sort: z.string().max(16384).optional(), projection: z.string().max(16384).optional() }),
    z.object({ kind: z.literal("query"), request: z.object({
      table: z.string().min(1), mode: z.enum(["scan", "query"]), indexName: opt, keyCondition: opt, filter: opt,
      names: z.record(z.string(), z.string()).optional(), values: z.record(z.string(), z.unknown()).optional(), forward: z.boolean().optional(),
    }) }),
    z.object({ kind: z.literal("statement"), statement: z.string().trim().min(1).max(8192), parameters: z.array(z.unknown()).optional() }),
  ]),
});
const StatementSchema = z.object({
  statement: z.string().trim().min(1, "Enter a statement").max(8192, "Statement is too long (8 KB max)"),
  parameters: z.array(z.unknown()).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  nextToken: z.string().optional(),
});
const SaveQuerySchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "Give the query a name").max(100),
  folder: z.string().trim().max(100).optional(),
  statement: z.string().trim().min(1, "Enter a statement").max(8192, "Statement is too long (8 KB max)"),
  parameters: z.array(z.unknown()).optional(),
  favorite: z.boolean().optional(),
});
const ItemsRequestSchema = z.object({
  table: z.string().min(1),
  mode: z.enum(["scan", "query"]),
  indexName: opt,
  keyCondition: opt,
  filter: opt,
  names: z.record(z.string(), z.string()).optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  limit: z.number().int().min(1).max(1000),
  startKey: ItemSchema.optional(),
  forward: z.boolean().optional(),
});
const MongoFindSchema = z.union([
  z.object({ token: z.string().uuid() }),
  z.object({
    collection: z.string().min(1).max(255),
    filter: z.string().max(16384).optional(),
    sort: z.string().max(16384).optional(),
    projection: z.string().max(16384).optional(),
    limit: z.number().int().min(1).max(10000),
    pageSize: z.number().int().min(1).max(200),
  }),
]);
const MongoAggregateSchema = z.object({
  collection: z.string().min(1).max(255),
  pipeline: z.string().max(65536),
  limit: z.number().int().min(1).max(10000),
  requestId: z.string().min(1).max(128),
});
const MongoIndexSchema = z.object({
  name: z.string().trim().min(1).max(128).refine((name) => name !== "_id_" && name !== "*", "Choose a non-reserved index name."),
  keys: z.array(z.object({
    field: z.string().trim().min(1).max(255),
    direction: z.union([z.literal(1), z.literal(-1), z.literal("text"), z.literal("hashed")]),
  })).min(1).max(32),
  unique: z.boolean().optional(),
  sparse: z.boolean().optional(),
  expireAfterSeconds: z.number().int().min(0).max(2147483647).optional(),
  partialFilter: z.string().max(16384).optional(),
}).superRefine((spec, ctx) => {
  if (new Set(spec.keys.map((k) => k.field)).size !== spec.keys.length)
    ctx.addIssue({ code: "custom", message: "Index fields must be unique." });
  if (spec.expireAfterSeconds !== undefined && spec.keys.length !== 1)
    ctx.addIssue({ code: "custom", message: "TTL indexes require one field." });
  if (spec.sparse && spec.partialFilter?.trim())
    ctx.addIssue({ code: "custom", message: "Sparse and partial options cannot be combined." });
});
const MongoDocumentChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), collection: z.string().min(1).max(255), document: z.string().max(16_777_216) }),
  z.object({ kind: z.literal("replace"), collection: z.string().min(1).max(255), original: z.string().max(16_777_216), document: z.string().max(16_777_216) }),
  z.object({ kind: z.literal("delete"), collection: z.string().min(1).max(255), original: z.string().max(16_777_216) }),
]);
const VectorSearchRequestSchema = z.object({
  table: z.string().trim().min(1, "Choose a table"),
  indexName: z.string().trim().min(3).max(255).regex(/^[a-zA-Z0-9_.-]+$/, "Enter a valid vector index name"),
  vector: z.array(z.number().finite()).min(1).max(4096),
  topK: z.number().int().min(1).max(100),
});
const EmbeddingRequestSchema = z.object({
  text: z.string().trim().min(1, "Enter text to embed").max(32_000, "Text is too long to embed"),
  model: z.enum(["text-embedding-3-small", "text-embedding-3-large", "text-embedding-ada-002"]),
  dimensions: z.number().int().min(1).max(3072),
});
const OpenAIEmbeddingResponseSchema = z.object({
  data: z.array(z.object({ embedding: z.array(z.number().finite()) })).optional(),
  error: z.object({ message: z.string() }).optional(),
});

const CassandraNameSchema = z.string().min(1).max(255);
const CassandraSelectSchema = z.object({
  keyspace: CassandraNameSchema,
  table: CassandraNameSchema,
  consistency: z.enum(CASSANDRA_READ_CONSISTENCIES),
  pageSize: z.number().int().min(1).max(500),
  pagingState: z.string().regex(/^[0-9a-f]+$/i).max(100_000).optional(),
  statement: z.string().min(1).max(10_000).optional(),
  partitionKey: z.record(CassandraNameSchema, z.string().max(10_000)).optional(),
});

let readOnly = true;
let allowSchema = false; // table management, backups, recovery: its own switch, never implied by read/write
let adapter: DatabaseAdapter | null = null; // the one active connection; credentials live only in this process

const live = () => {
  if (!adapter) throw new Error("Not connected");
  return adapter;
};
const writable = () => {
  if (readOnly) throw new Error("This connection is read-only. Reconnect with Read-only turned off to change data.");
  return live();
};

const schemaWritable = () => {
  if (!allowSchema) throw new Error('Table management is switched off for this connection. Edit the connection and turn on "Allow schema changes" (it needs read/write access).');
  return live();
};

// ---------------- operation log ----------------
type Conn = { id: string; name: string; region: string; database?: string };
let current: Conn | null = null;
const keyCache = new Map<string, string[]>(); // key attribute names per table, cleared on connect and schema changes

const record = (op: Omit<NewOp, "connection">, conn: Conn | null = current) =>
  appendOp({ connection: conn ?? { id: "", name: "(not connected)", region: "" }, ...op });

/** Runs a change and logs how it went, success or failure. The outcome is recorded either way, then re-thrown. */
async function audited<T>(op: Omit<NewOp, "connection" | "ok" | "error" | "ms">, fn: () => Promise<T>, after?: (r: T) => Partial<NewOp>): Promise<T> {
  const t0 = Date.now();
  try {
    const r = await fn();
    const extra = after?.(r) ?? {};
    record({ ...op, ...extra, details: { ...op.details, ...extra.details }, ok: true, ms: Date.now() - t0 });
    return r;
  } catch (e) {
    // Nothing changed, so don't claim it did and never offer a restore.
    record({ ...op, summary: `Failed: ${op.summary}`, restorable: undefined, ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 });
    throw e;
  }
}

const MAX_IMAGE = 50_000; // bigger than this and the item isn't copied into the log
const small = (v: Item | null | undefined) => (v && JSON.stringify(v).length <= MAX_IMAGE ? v : undefined);
const fmtKey = (key?: Item) => (key ? Object.entries(key).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ").slice(0, 140) : "?");
const tableOf = (statement: string) => /(?:from|into|update)\s+"([^"]+)"/i.exec(statement)?.[1];

async function keyNames(a: DatabaseAdapter, table: string): Promise<string[]> {
  const k = `${current?.id}:${table}`;
  const hit = keyCache.get(k);
  if (hit) return hit;
  const names = (await a.describeTable(table)).keys.map((x) => x.name);
  keyCache.set(k, names);
  return names;
}

/** Reads the item as it is right now, so a later restore is possible. null = it doesn't exist; undefined = couldn't tell. */
async function snapshot(a: DatabaseAdapter, table: string, key: Item): Promise<{ before: Item | null | undefined; note?: string }> {
  try { return { before: await a.getItem(table, key) }; }
  catch (e) { return { before: undefined, note: `Previous version not captured: ${e instanceof Error ? e.message : String(e)}` }; }
}

const wrap = async <T>(fn: () => Promise<T>): Promise<Result<T>> => {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, error: e.issues.map((i) => i.message).join("; ") };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};

/** The real implementation of StudioApi. Electron (IPC) and the web server (HTTP) both just forward to this. */
// pickImportFile and saveExport are platform-specific (native dialogs / browser), so each host provides them.
export const studioService: Omit<StudioApi, "pickImportFile" | "saveExport"> = {
  testConnection: (raw) => wrap(async () => {
    const config = ConnectionSchema.parse(withStoredSecrets(raw)) as ConnectionConfig;
    if (config.engine === "cassandra" && config.auth === "usernamePassword" && !config.cassandraCredentials) {
      throw new Error("Enter both a Cassandra username and password.");
    }
    const candidate = createAdapter(config.engine);
    try { await candidate.connect(config); }
    finally { await candidate.disconnect(); }
    return null;
  }),
  openConnection: (raw) =>
    wrap(async () => {
      const config = ConnectionSchema.parse(withStoredSecrets(raw)) as ConnectionConfig; // restore privileged secrets before validating saved profiles
      if (config.auth === "keys" && (!config.accessKeyId || !config.secretAccessKey)) throw new Error("Access key ID and secret access key are both required.");
      if (config.engine === "cassandra" && config.auth === "usernamePassword" && !config.cassandraCredentials) {
        throw new Error("Enter both a Cassandra username and password.");
      }
      const database = config.redis ? String(config.redis.database) : config.cassandra?.keyspace;
      const who: Conn = { id: config.id, name: config.name, region: config.region, ...(database ? { database } : {}) };
      let next: DatabaseAdapter | undefined;
      try {
        next = createAdapter(config.engine);
        await next.connect(config);
        const tables = config.engine === "redis" || config.engine === "cassandra" ? [] : await next.listTables();
        await adapter?.disconnect();
        adapter = next;
        readOnly = config.environment === "production" && config.allowProductionWrites !== true ? true : config.readOnly ?? true;
        allowSchema = !readOnly && config.allowSchemaChanges === true;
        current = who;
        keyCache.clear();
        const { id, name, engine, region, endpoint, database, host, port, tlsEnabled, redis, cassandra } = config;
        const mode = readOnly ? "read-only" : allowSchema ? "read/write + schema changes" : "read/write";
        // Only the auth *method* is logged, never keys or tokens.
        record({ kind: "connection.open", summary: `Connected to ${name} (${region}${endpoint ? `, ${endpoint}` : ""}) as ${mode}`, ok: true, details: { auth: config.auth, readOnly, allowSchemaChanges: allowSchema, endpoint } }, who);
        return { summary: { id, name, engine, region, endpoint, database, host, port, tlsEnabled, redis, cassandra, environment: config.environment, ssh: config.ssh ? {
          host: config.ssh.host, port: config.ssh.port, username: config.ssh.username,
          targetHost: config.ssh.targetHost, targetPort: config.ssh.targetPort, hostFingerprint: config.ssh.hostFingerprint,
          auth: config.ssh.auth, tls: config.ssh.tls, tlsServerName: config.ssh.tlsServerName,
        } : undefined, readOnly, allowSchemaChanges: allowSchema }, tables };
      } catch (e) {
        let failure = e;
        if (next) {
          try {
            await next.disconnect();
          } catch (cleanupError) {
            const setupMessage = e instanceof Error ? e.message : String(e);
            const cleanupMessage = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
            failure = new AggregateError([e, cleanupError], `Connection setup failed: ${setupMessage}; adapter cleanup failed: ${cleanupMessage}`);
          }
        }
        record({ kind: "connection.open", summary: `Could not connect to ${config.name} (${config.region})`, ok: false, error: failure instanceof Error ? failure.message : String(failure), details: { auth: config.auth } }, who);
        throw failure;
      }
    }),

  closeConnection: () =>
    wrap(async () => {
      if (adapter && current) record({ kind: "connection.close", summary: `Disconnected from ${current.name}`, ok: true });
      await adapter?.disconnect();
      adapter = null;
      current = null;
      keyCache.clear();
      return null;
    }),

  describeTable: (name) =>
    wrap(async () => {
      return live().describeTable(z.string().min(1).parse(name));
    }),

  getRecoveryStatus: (table) =>
    wrap(async () => live().getRecoveryStatus(z.string().min(1).parse(table))),

  listBackups: (table) =>
    wrap(async () => live().listBackups(z.string().min(1).parse(table))),

  updatePointInTimeRecovery: (table, enabled) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const isEnabled = z.boolean().parse(enabled);
      const a = schemaWritable();
      await audited({
        kind: "schema.pitr", table: t,
        summary: `${isEnabled ? "Enabled" : "Disabled"} point-in-time recovery for ${t}`,
        details: { enabled: isEnabled },
      }, () => a.updatePointInTimeRecovery(t, isEnabled));
      return null;
    }),

  createBackup: (table, backupName) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const name = z.string().trim().min(3).max(255).regex(/^[A-Za-z0-9_.-]+$/, "Backup names may contain only letters, numbers, underscores, periods, and hyphens.").parse(backupName);
      const a = schemaWritable();
      await audited({
        kind: "schema.backup", table: t, summary: `Created on-demand backup ${name} for ${t}`,
        details: { backupName: name },
      }, () => a.createBackup(t, name));
      return null;
    }),

  deleteBackup: (table, backupArn) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const arn = z.string().trim().min(1).parse(backupArn);
      const a = schemaWritable();
      const backup = (await a.listBackups(t)).find((candidate) => candidate.backupArn === arn);
      if (!backup) throw new Error("That backup does not belong to this table or is no longer available.");
      if (backup.backupStatus !== "AVAILABLE") throw new Error(`This backup is ${backup.backupStatus ?? "not available"} and cannot be deleted yet.`);
      await audited({
        kind: "schema.backup", table: t, summary: `Deleted on-demand backup ${backup.backupName ?? arn} from ${t}`,
        details: { backupArn: arn, backupName: backup.backupName },
      }, () => a.deleteBackup(arn));
      return null;
    }),

  restoreBackup: (table, backupArn, targetTable) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const arn = z.string().trim().min(1).parse(backupArn);
      const requestedTarget = z.string().trim().parse(targetTable);
      if (requestedTarget === t) throw new Error("Restore to a new table name; restoring never overwrites the source table.");
      const target = z.string().regex(NAME, "Target table names are 3-255 characters: letters, digits, _ . -").parse(requestedTarget);
      const a = schemaWritable();
      const backup = (await a.listBackups(t)).find((candidate) => candidate.backupArn === arn);
      if (!backup) throw new Error("That backup does not belong to this table or is no longer available.");
      if (backup.backupStatus !== "AVAILABLE") throw new Error(`This backup is ${backup.backupStatus ?? "not available"} and cannot be restored yet.`);
      if ((await a.listTables()).includes(target)) throw new Error(`A table named "${target}" already exists. Restore requires a new table name.`);
      await audited({
        kind: "schema.restore", table: t, summary: `Started restore of ${t} backup to new table ${target}`,
        details: { backupArn: arn, targetTable: target },
      }, () => a.restoreBackup(arn, target));
      return null;
    }),

  restorePointInTime: (table, targetTable, restoreDateTime) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const requestedTarget = z.string().trim().parse(targetTable);
      if (requestedTarget === t) throw new Error("Restore to a new table name; restoring never overwrites the source table.");
      const target = z.string().regex(NAME, "Target table names are 3-255 characters: letters, digits, _ . -").parse(requestedTarget);
      const time = new Date(z.string().datetime({ offset: true }).parse(restoreDateTime));
      const a = schemaWritable();
      const recovery = await a.getRecoveryStatus(t);
      if (recovery.pointInTimeRecoveryStatus !== "ENABLED") throw new Error("Point-in-time recovery is not enabled for this table.");
      const earliest = recovery.earliestRestorableDateTime ? Date.parse(recovery.earliestRestorableDateTime) : NaN;
      const latest = recovery.latestRestorableDateTime ? Date.parse(recovery.latestRestorableDateTime) : NaN;
      if (!Number.isFinite(earliest) || !Number.isFinite(latest)) throw new Error("The table's restorable time window is not available yet.");
      if (time.getTime() < earliest) throw new Error("The selected time is earlier than the table's earliest restorable time.");
      if (time.getTime() > latest) throw new Error("The selected time is later than the table's latest restorable time.");
      if ((await a.listTables()).includes(target)) throw new Error(`A table named "${target}" already exists. Restore requires a new table name.`);
      await audited({
        kind: "schema.restore", table: t, summary: `Started point-in-time restore of ${t} to new table ${target}`,
        details: { targetTable: target, restoreDateTime: time.toISOString() },
      }, () => a.restorePointInTime(t, target, time));
      return null;
    }),

  mongoIndexes: (collection) => wrap(async () => {
    const a = live();
    if (!a.mongoIndexes) throw new Error("MongoDB index listing requires a MongoDB connection.");
    return a.mongoIndexes(z.string().min(1).max(255).parse(collection));
  }),
  mongoCreateIndex: (collection, raw) => wrap(async () => {
    const a = schemaWritable();
    if (!a.mongoCreateIndex) throw new Error("MongoDB index management requires a MongoDB connection.");
    const name = z.string().min(1).max(255).parse(collection);
    const spec = MongoIndexSchema.parse(raw);
    await audited({ kind: "schema.alterTable", table: name, summary: `Created index ${spec.name} on ${name}`, details: { index: spec.name } },
      () => a.mongoCreateIndex!(name, spec));
    return null;
  }),
  mongoDropIndex: (collection, rawName, confirmName) => wrap(async () => {
    const a = schemaWritable();
    if (!a.mongoDropIndex) throw new Error("MongoDB index management requires a MongoDB connection.");
    const c = z.string().min(1).max(255).parse(collection);
    const name = z.string().min(1).max(128).parse(rawName);
    if (name !== confirmName) throw new Error("Type the index name to confirm deletion.");
    if (name === "_id_" || name === "*") throw new Error("This index cannot be deleted.");
    await audited({ kind: "schema.alterTable", table: c, summary: `Deleted index ${name} from ${c}`, details: { index: name } },
      () => a.mongoDropIndex!(c, name));
    return null;
  }),
  mongoAggregate: (request) => wrap(async () => {
    const a = live();
    if (!a.mongoAggregate) throw new Error("Aggregation requires a MongoDB connection.");
    return a.mongoAggregate(MongoAggregateSchema.parse(request));
  }),
  mongoCancelAggregate: (requestId) => wrap(async () => {
    const a = live();
    if (!a.mongoCancelAggregate) throw new Error("Aggregation requires a MongoDB connection.");
    await a.mongoCancelAggregate(z.string().min(1).max(128).parse(requestId));
    return null;
  }),
  mongoGetDocument: (collection, id) => wrap(async () => {
    const a = live();
    if (!a.mongoGetDocument) throw new Error("Document editing requires a MongoDB connection.");
    return a.mongoGetDocument(z.string().min(1).max(255).parse(collection), z.string().min(1).max(16384).parse(id));
  }),
  mongoChangeDocument: (raw) => wrap(async () => {
    const a = writable();
    if (!a.mongoChangeDocument) throw new Error("Document editing requires a MongoDB connection.");
    const change = MongoDocumentChangeSchema.parse(raw);
    const kind = change.kind === "delete" ? "item.delete" as const : "item.put" as const;
    await audited({
      kind, table: change.collection,
      summary: `${change.kind === "create" ? "Created" : change.kind === "replace" ? "Replaced" : "Deleted"} document in ${change.collection}`,
      details: { note: "MongoDB document changes cannot be restored from this log." },
    }, () => a.mongoChangeDocument!(change));
    return null;
  }),
  mongoFind: (request) => wrap(async () => {
    const a = live();
    if (!a.mongoFind) throw new Error("Document explorer queries require a MongoDB connection.");
    return a.mongoFind(MongoFindSchema.parse(request));
  }),
  mongoCloseCursor: (token) => wrap(async () => {
    const a = live();
    if (!a.mongoCloseCursor) throw new Error("Document explorer queries require a MongoDB connection.");
    await a.mongoCloseCursor(z.string().uuid().parse(token));
    return null;
  }),
  redisEditSnapshot: (key) => wrap(async () => requireRedisKeyspace(live()).editSnapshot(redisByteSchema.parse(key))),
  redisInspectStream: (request) => wrap(async () => {
    const parsed = z.object({ key: redisByteSchema, start: z.string().max(41).optional(), end: z.string().max(41).optional(),
      afterId: z.string().max(41).optional(), count: z.number().int().min(1).max(500) }).parse(request);
    return requireRedisKeyspace(live()).inspectStream(parsed);
  }),
  redisStreamPending: (request) => wrap(async () => {
    const parsed = z.object({ key: redisByteSchema, group: redisByteSchema, afterId: z.string().max(41).optional(),
      count: z.number().int().min(1).max(500) }).parse(request);
    return requireRedisKeyspace(live()).streamPending(parsed);
  }),
  redisSetExpiration: (key, expiration) => wrap(async () => {
    const operations = requireRedisKeyspace(writable());
    const name = redisByteSchema.parse(key);
    const change = redisExpirationSchema.parse(expiration);
    return audited({
      kind: "item.put", table: "Redis", summary: change.kind === "persistent" ? "Removed Redis key expiration" : "Set Redis key expiration",
      details: { note: "Expiration changes cannot be restored from this log.", expiration: change },
    }, async () => {
      const result = await operations.setKeyExpiration(name, change);
      if (!result) throw new Error("This key no longer exists.");
      return result;
    });
  }),
  redisChangeKey: (raw) => wrap(async () => {
    const a = writable();
    const operations = requireRedisKeyspace(a);
    const change = redisChangeSchema.parse(raw);
    await audited({
      kind: change.kind === "delete" ? "item.delete" : "item.put",
      table: "Redis",
      summary: `${change.kind === "create" ? "Created" : change.kind === "replace" ? "Updated" : "Deleted"} Redis key`,
      details: { note: "Redis key changes cannot be restored from this log.", action: change.kind },
    }, () => operations.changeKey(change));
    return null;
  }),
  redisCatalog: () => wrap(async () => requireRedisKeyspace(live()).catalog()),
  redisDescribe: (key) => wrap(async () => {
    const parsed = z.object({ encoding: z.enum(["utf8", "base64"]), data: z.string().max(1024 * 1024) }).parse(key);
    return requireRedisKeyspace(live()).describe(parsed);
  }),
  redisReadValue: (request) => wrap(async () => {
    const parsed = z.object({
      key: z.object({ encoding: z.enum(["utf8", "base64"]), data: z.string().max(1024 * 1024) }),
      type: z.enum(["string", "hash", "list", "set", "sorted-set", "stream"]),
      cursor: z.string().min(1).max(100),
      count: z.number().int().min(1).max(500).optional(),
    }).parse(request);
    return requireRedisKeyspace(live()).readValue(parsed);
  }),
  redisScan: (request) => wrap(async () => {
    const parsed = z.object({
      cursor: z.string().regex(/^(0|[1-9]\d{0,19})$/),
      pattern: z.object({ encoding: z.enum(["utf8", "base64"]), data: z.string().max(4096) }).optional(),
      count: z.number().int().min(1).max(1000).optional(),
    }).parse(request);
    return requireRedisKeyspace(live()).scan(parsed);
  }),
  redisSelectDatabase: (database) => wrap(async () => {
    const selected = await requireRedisKeyspace(live()).selectDatabase(z.number().int().min(0).max(2147483647).parse(database));
    if (current) current = { ...current, database: String(selected) };
    return selected;
  }),
  mongoCatalog: (database) => wrap(async () => {
    const a = live();
    if (!a.mongoCatalog) throw new Error("Database browsing is available for MongoDB connections.");
    const name = database === undefined ? undefined : z.string().min(1).max(63).parse(database);
    const catalog = await a.mongoCatalog(name);
    if (current) current = { ...current, database: catalog.database };
    if (name !== undefined) keyCache.clear();
    return catalog;
  }),
  cassandraKeyspaces: () => wrap(async () => requireCassandraOperations(live()).listKeyspaces()),
  cassandraTables: (keyspace) => wrap(async () => requireCassandraOperations(live()).listTables(CassandraNameSchema.parse(keyspace))),
  cassandraDescribeTable: (keyspace, table) => wrap(async () =>
    requireCassandraOperations(live()).describeTable(CassandraNameSchema.parse(keyspace), CassandraNameSchema.parse(table))),
  cassandraSelect: (request) => wrap(async () => requireCassandraOperations(live()).executeSelect(CassandraSelectSchema.parse(request))),
  listTables: () => wrap(async () => live().listTables()),

  createTable: (raw) =>
    wrap(async () => {
      const spec = CreateTableSchema.parse(raw) as CreateTableSpec;
      if (spec.sortKey?.name === spec.partitionKey.name) throw new Error("The sort key must be a different attribute than the partition key.");
      const names = spec.gsis.map((g) => g.name);
      if (new Set(names).size !== names.length) throw new Error("Two indexes have the same name.");
      for (const g of spec.gsis) if (g.sortKey?.name === g.partitionKey.name) throw new Error(`Index "${g.name}": the sort key must differ from the partition key.`);
      const a = schemaWritable();
      const idx = spec.gsis.length;
      await audited({ kind: "schema.createTable", table: spec.name, summary: `Created table ${spec.name} (${spec.partitionKey.name}${spec.sortKey ? ` + ${spec.sortKey.name}` : ""}, ${spec.billing.mode}, ${idx} ${idx === 1 ? "index" : "indexes"})`, details: { spec } }, () => a.createTable(spec));
      keyCache.clear();
      return null;
    }),
  alterTable: (table, raw) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const change = ChangeSchema.parse(raw) as TableChange;
      if (change.kind === "deleteGsi" && change.confirmName !== change.indexName) throw new Error("Type the index name to confirm deleting it.");
      const a = schemaWritable();
      const what =
        change.kind === "addGsi" ? `Added index ${change.gsi.name} to ${t}`
        : change.kind === "deleteGsi" ? `Deleted index ${change.indexName} from ${t}`
        : change.kind === "billing" ? `Changed capacity of ${t} to ${change.billing.mode === "on-demand" ? "on-demand" : `provisioned ${change.billing.read}/${change.billing.write}`}`
        : change.kind === "deletionProtection" ? `Turned deletion protection ${change.enabled ? "on" : "off"} for ${t}`
        : `Turned TTL ${change.enabled ? `on (${change.attribute ?? "existing attribute"})` : "off"} for ${t}`;
      await audited({ kind: "schema.alterTable", table: t, summary: what, details: { change } }, () => a.alterTable(t, change));
      keyCache.clear();
      return null;
    }),
  deleteTable: (table, confirmName) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      if (confirmName !== t) throw new Error("Type the table name to confirm deleting it.");
      const a = schemaWritable();
      // Best effort: keep a description of what the table looked like, since the data can't be brought back.
      const shape = await Promise.resolve().then(() => a.describeTable(t)).then((d) => ({ keys: d.keys, indexes: d.indexes.map((i) => ({ name: i.name, kind: i.kind, keys: i.keys, projection: i.projection })), billingMode: d.billingMode, provisioned: d.provisioned, itemCount: d.itemCount, sizeBytes: d.sizeBytes })).catch(() => undefined);
      await audited({ kind: "schema.deleteTable", table: t, summary: `Deleted table ${t}${shape?.itemCount != null ? ` (about ${shape.itemCount.toLocaleString()} items)` : ""}`, details: { tableBefore: shape } }, () => a.deleteTable(t));
      keyCache.clear();
      return null;
    }),

  executeStatement: (raw) =>
    wrap(async () => {
      const req = StatementSchema.parse(raw) as StatementRequest;
      // PartiQL can write (INSERT/UPDATE/DELETE), so a read-only connection may only run SELECT.
      const isSelect = /^\s*select\b/i.test(req.statement);
      if (isSelect) return live().executeStatement(req);
      const a = writable();
      return audited({ kind: "statement.write", table: tableOf(req.statement), summary: req.statement.replace(/\s+/g, " ").slice(0, 160), details: { statement: req.statement, parameters: req.parameters } },
        () => a.executeStatement(req), (r) => ({ details: { rowsReturned: r.items.length } }));
    }),

  startExport: (raw) =>
    wrap(async () => {
      const req = ExportSchema.parse(raw) as ExportRequest;
      const a = live();
      requireEngineCapability(a.engine, "data-transfer");
      if (a.engine === "redis") {
        if (req.source.kind !== "redis" || !["json", "jsonl"].includes(req.format) || !req.maxRows || req.maxRows > 100_000)
          throw new Error("Redis exports require JSON or JSONL and a key limit between 1 and 100,000.");
      } else if (req.source.kind === "redis") throw new Error("Redis export requires a Redis connection.");
      else if (a.engine === "mongodb") {
        if (req.source.kind !== "mongo" || !["json", "jsonl", "bson"].includes(req.format))
          throw new Error("MongoDB exports require a collection and JSON, JSONL, or BSON format.");
        if (!req.maxRows || req.maxRows > 1_000_000) throw new Error("Set a maximum of 1,000,000 documents for MongoDB export.");
      } else if (req.source.kind === "mongo") throw new Error("MongoDB export requires a MongoDB connection.");
      if (req.source.kind === "statement" && !/^\s*select\b/i.test(req.source.statement)) throw new Error("Only SELECT statements can be exported.");
      if (req.source.kind === "query" && req.source.request.mode === "query" && !req.source.request.keyCondition?.trim()) throw new Error("Query mode needs a key condition.");
      return { jobId: transfer.startExport(a, req).id };
    }),
  jobStatus: (id) => wrap(async () => transfer.getJob(z.string().min(1).parse(id))),
  cancelJob: (id) => wrap(async () => { transfer.cancelJob(z.string().min(1).parse(id)); return null; }),
  previewImport: (uploadId, table) =>
    wrap(async () => {
      const t = z.string().min(1).parse(table);
      const a = live();
      requireEngineCapability(a.engine, "data-transfer");
      const keys = a.engine === "mongodb" || a.engine === "redis" ? [] : (await a.describeTable(t)).keys.map((k) => k.name);
      return transfer.previewImport(z.string().min(1).parse(uploadId), keys, t, a.engine === "mongodb", a.engine === "redis");
    }),
  startImport: (uploadId, table) =>
    wrap(async () => {
      const a = writable(); // imports write, so read-only connections are refused here too
      requireEngineCapability(a.engine, "data-transfer");
      const t = z.string().min(1).parse(table);
      const keys = a.engine === "mongodb" || a.engine === "redis" ? [] : (await a.describeTable(t)).keys.map((k) => k.name);
      const conn = current;
      const done = (st: JobStatus) =>
        record({
          kind: "import", table: t, ok: st.state === "done",
          summary: `Imported ${st.rows.toLocaleString()} items into ${t} from ${st.fileName ?? "a file"}${st.failed ? `, ${st.failed.toLocaleString()} skipped or failed` : ""}`,
          error: st.state === "cancelled" ? `Cancelled (${st.rows} items had already been written)` : st.error,
          ms: (st.endedAt ?? Date.now()) - st.startedAt, details: { file: st.fileName, written: st.rows, skipped: st.skipped, failed: st.failed, firstProblem: st.note, state: st.state },
        }, conn);
      return { jobId: transfer.startImport(a, t, keys, z.string().min(1).parse(uploadId), done).id };
    }),

  listConnections: () => wrap(async () => ({ connections: listSaved(), canStoreSecrets: canStoreSecrets() })),
  saveConnection: (raw) =>
    wrap(async () => {
      const config = ConnectionSchema.parse(withStoredSecrets(raw)) as ConnectionConfig;
      if (config.engine === "cassandra" && config.cassandraCredentials && !canStoreSecrets()) {
        throw new Error("Secure storage is unavailable, so Cassandra credentials cannot be saved.");
      }
      saveConnection(config);
      return { connections: listSaved(), canStoreSecrets: canStoreSecrets() };
    }),
  duplicateConnection: (id, newId, name) =>
    wrap(async () => {
      duplicateSaved(z.string().min(1).parse(id), z.string().uuid().parse(newId), z.string().trim().min(1).parse(name));
      return { connections: listSaved(), canStoreSecrets: canStoreSecrets() };
    }),
  deleteConnection: (id) =>
    wrap(async () => {
      deleteSaved(z.string().min(1).parse(id));
      return { connections: listSaved(), canStoreSecrets: canStoreSecrets() };
    }),

  listQueries: () => wrap(async () => ({ queries: listQueries() })),
  saveQuery: (raw) =>
    wrap(async () => {
      const input = SaveQuerySchema.parse(raw) as SaveQueryInput;
      return { queries: saveQuery(input) };
    }),
  deleteQuery: (id) =>
    wrap(async () => {
      return { queries: deleteQuery(z.string().min(1).parse(id)) };
    }),

  queryItems: (raw) =>
    wrap(async () => {
      const req = ItemsRequestSchema.parse(raw) as ItemsRequest;
      if (req.mode === "query" && !req.keyCondition?.trim()) throw new Error("Query mode needs a key condition, e.g. userId = :id");
      return live().queryItems(req);
    }),
  searchVectors: (raw) =>
    wrap(async () => {
      const req = VectorSearchRequestSchema.parse(raw) as VectorSearchRequest;
      return live().searchVectors(req);
    }),
  createEmbedding: (raw) =>
    wrap(async () => {
      const req = EmbeddingRequestSchema.parse(raw) as EmbeddingRequest;
      if (req.model === "text-embedding-ada-002" && req.dimensions !== 1536) {
        throw new Error("text-embedding-ada-002 always returns 1536 dimensions.");
      }
      if (req.model === "text-embedding-3-small" && req.dimensions > 1536) {
        throw new Error("text-embedding-3-small supports up to 1536 dimensions; choose text-embedding-3-large for this index.");
      }
      const apiKey = process.env.OPENAI_API_KEY?.trim();
      if (!apiKey) throw new Error("OPENAI_API_KEY is not configured on the app server.");
      let response: Response;
      try {
        response = await fetchWithTimeout("OpenAI embeddings", "https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: req.model,
          input: req.text,
          ...(req.model === "text-embedding-ada-002" ? {} : { dimensions: req.dimensions }),
        }),
        }, getProviderTimeoutMs(process.env.AI_PROVIDER_TIMEOUT_MS));
      } catch (error) {
        if (error instanceof ProviderTimeoutError) throw new Error("OpenAI embeddings request timed out.");
        throw new Error("OpenAI embeddings service is temporarily unavailable.");
      }
      const payload: unknown = await response.json();
      const parsed = OpenAIEmbeddingResponseSchema.safeParse(payload);
      if (!response.ok) {
        throw new Error(parsed.success ? parsed.data.error?.message ?? `OpenAI embeddings request failed (HTTP ${response.status}).` : `OpenAI embeddings request failed (HTTP ${response.status}).`);
      }
      if (!parsed.success || !parsed.data.data?.[0]) throw new Error("OpenAI returned an invalid embedding response.");
      const vector = parsed.data.data[0].embedding;
      if (vector.length !== req.dimensions) throw new Error(`OpenAI returned ${vector.length} dimensions; the selected vector index requires ${req.dimensions}.`);
      return { vector };
    }),

  putItem: (table, item) =>
    wrap(async () => {
      const a = writable();
      if (a.engine === "mongodb") throw new Error("Use the MongoDB document editor to create or replace documents.");
      const t = z.string().min(1).parse(table);
      const it = ItemSchema.parse(item) as Item;
      let key: Item | undefined;
      let snap: Awaited<ReturnType<typeof snapshot>> = { before: undefined };
      try {
        const names = await keyNames(a, t);
        key = Object.fromEntries(names.map((k) => [k, it[k]]));
        snap = await snapshot(a, t, key);
      } catch (e) { snap = { before: undefined, note: `Previous version not captured: ${e instanceof Error ? e.message : String(e)}` }; }
      const { before } = snap;
      await audited(
        { kind: "item.put", table: t, summary: `${before === null ? "Added" : before === undefined ? "Wrote" : "Replaced"} item ${fmtKey(key)}`,
          details: { key, existed: before === undefined ? undefined : before !== null, before: small(before), after: small(it), note: snap.note ?? (before && !small(before) ? "Previous version too large to keep in the log." : undefined) },
          restorable: key && before === null ? "delete" : key && small(before) ? "put" : undefined },
        () => a.putItem(t, it));
      return null;
    }),

  deleteItem: (table, key) =>
    wrap(async () => {
      const a = writable();
      if (a.engine === "mongodb") throw new Error("Use the MongoDB document editor to delete documents.");
      const t = z.string().min(1).parse(table);
      const k = ItemSchema.parse(key) as Item;
      const snap = await snapshot(a, t, k);
      await audited(
        { kind: "item.delete", table: t, summary: `Deleted item ${fmtKey(k)}${snap.before === null ? " (it did not exist)" : ""}`,
          details: { key: k, existed: snap.before === undefined ? undefined : snap.before !== null, before: small(snap.before), note: snap.note ?? (snap.before && !small(snap.before) ? "Item too large to keep in the log, so it can't be restored." : undefined) },
          restorable: small(snap.before) ? "put" : undefined },
        () => a.deleteItem(t, k));
      return null;
    }),

  // ---- the log itself ----
  listOperations: (limit) => wrap(async () => listOps(z.number().int().min(1).max(2000).default(300).parse(limit ?? 300))),

  restoreOperation: (id) =>
    wrap(async () => {
      const e = getOp(z.string().min(1).parse(id));
      if (!e || !e.ok || !e.restorable || !e.table) throw new Error("This operation can't be restored.");
      if (!current || (e.connection.id !== current.id && !(e.connection.name === current.name && e.connection.region === current.region))) throw new Error(`Connect to "${e.connection.name}" (${e.connection.region}) first. This change was made there.`);
      const a = writable();
      if (a.engine === "mongodb") throw new Error("MongoDB document changes cannot be restored from this log.");
      if (current.database !== e.connection.database) throw new Error("Select the database where this change was made before restoring it.");
      const table = e.table;
      const key = ItemSchema.parse(e.details?.key) as Item;
      if (e.restorable === "put") {
        const before = ItemSchema.parse(e.details?.before) as Item;
        await audited({ kind: "item.restore", table, summary: `Restored previous version of item ${fmtKey(key)}`, details: { restoredFrom: e.id, key, after: small(before) } }, () => a.putItem(table, before));
      } else {
        await audited({ kind: "item.restore", table, summary: `Removed item ${fmtKey(key)} (undoing its creation)`, details: { restoredFrom: e.id, key } }, () => a.deleteItem(table, key));
      }
      return null;
    }),

  clearOperations: () =>
    wrap(async () => {
      clearOps();
      record({ kind: "log.clear", summary: "Operation log cleared", ok: true });
      return null;
    }),
};
