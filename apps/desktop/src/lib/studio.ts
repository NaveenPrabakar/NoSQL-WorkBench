import type { Result, StudioApi } from "@nosql-studio/shared-types";
import { getWebAuthHeaders } from "./webAuth";

const post = async <T>(url: string, body: unknown = {}): Promise<Result<T>> => {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getWebAuthHeaders() },
      body: JSON.stringify(body),
    });
    if (res.status === 401) return { ok: false, error: "Authentication required" };
    return await res.json();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};

const httpStudio: StudioApi = {
  testConnection: (config) => post("/api/connection/test", config),
  openConnection: (config) => post("/api/connection/open", config),
  closeConnection: () => post("/api/connection/close"),
  describeTable: (name) => post("/api/table/describe", { name }),
  getRecoveryStatus: (table) => post("/api/table/recovery-status", { table }),
  listBackups: (table) => post("/api/table/backups", { table }),
  updatePointInTimeRecovery: (table, enabled) => post("/api/table/pitr", { table, enabled }),
  createBackup: (table, backupName) => post("/api/table/backup-create", { table, backupName }),
  deleteBackup: (table, backupArn) => post("/api/table/backup-delete", { table, backupArn }),
  restoreBackup: (table, backupArn, targetTable) => post("/api/table/backup-restore", { table, backupArn, targetTable }),
  restorePointInTime: (table, targetTable, restoreDateTime) => post("/api/table/pitr-restore", { table, targetTable, restoreDateTime }),
  listOperations: (limit) => post("/api/ops/list", { limit }),
  restoreOperation: (id) => post("/api/ops/restore", { id }),
  clearOperations: () => post("/api/ops/clear"),
  createTable: (spec) => post("/api/table/create", spec),
  alterTable: (table, change) => post("/api/table/alter", { table, change }),
  deleteTable: (table, confirmName) => post("/api/table/delete", { table, confirmName }),
  executeStatement: (req) => post("/api/stmt/execute", req),
  startExport: (req) => post("/api/export/start", req),
  jobStatus: (id) => post("/api/job/status", { id }),
  cancelJob: (id) => post("/api/job/cancel", { id }),
  previewImport: (uploadId, table) => post("/api/import/preview", { uploadId, table }),
  startImport: (uploadId, table) => post("/api/import/start", { uploadId, table }),
  // Web: the browser downloads the finished file straight from the server.
  saveExport: async (id) => {
    try {
      const res = await fetch(`/api/export/${encodeURIComponent(id)}/download`, { headers: getWebAuthHeaders() });
      if (!res.ok) return { ok: false, error: await res.text() };
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const name = disposition.match(/filename="([^"]+)"/)?.[1] ?? "export";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      return { ok: true, data: { saved: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },
  // Web: native file picker, then the file is streamed to the server.
  pickImportFile: () =>
    new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,.jsonl,.ndjson,.bson,.sql";
      input.oncancel = () => resolve({ ok: true, data: null });
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve({ ok: true, data: null });
        try {
          const res = await fetch("/api/import/upload", {
            method: "POST",
            headers: { "x-file-name": encodeURIComponent(f.name), "content-type": "application/octet-stream", ...getWebAuthHeaders() },
            body: f,
          });
          resolve(await res.json());
        } catch (e) { resolve({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
      };
      input.click();
    }),
  listConnections: () => post("/api/connections/list"),
  saveConnection: (config) => post("/api/connections/save", config),
  duplicateConnection: (id, newId, name) => post("/api/connections/duplicate", { id, newId, name }),
  deleteConnection: (id) => post("/api/connections/delete", { id }),
  listQueries: () => post("/api/queries/list"),
  saveQuery: (input) => post("/api/queries/save", input),
  deleteQuery: (id) => post("/api/queries/delete", { id }),
  mongoIndexes: (collection) => post("/api/mongo/indexes", { collection }),
  mongoCreateIndex: (collection, spec) => post("/api/mongo/create-index", { collection, spec }),
  mongoDropIndex: (collection, name, confirmName) => post("/api/mongo/drop-index", { collection, name, confirmName }),
  mongoAggregate: (request) => post("/api/mongo/aggregate", request),
  mongoCancelAggregate: (requestId) => post("/api/mongo/cancel-aggregate", { requestId }),
  mongoGetDocument: (collection, id) => post("/api/mongo/document", { collection, id }),
  mongoChangeDocument: (change) => post("/api/mongo/change-document", change),
  mongoFind: (request) => post("/api/mongo/find", request),
  mongoCloseCursor: (token) => post("/api/mongo/close-cursor", { token }),
  mongoCatalog: (database) => post("/api/mongo/catalog", { database }),
  cassandraKeyspaces: () => post("/api/cassandra/keyspaces"),
  cassandraTables: (keyspace) => post("/api/cassandra/tables", { keyspace }),
  cassandraDescribeTable: (keyspace, table) => post("/api/cassandra/describe-table", { keyspace, table }),
  cassandraSelect: (request) => post("/api/cassandra/query", request),
  redisScan: (request) => post("/api/redis/scan", request),
  redisCatalog: () => post("/api/redis/catalog"),
  redisEditSnapshot: (key) => post("/api/redis/edit-snapshot", key),
  redisInspectStream: (request) => post("/api/redis/inspect-stream", request),
  redisStreamPending: (request) => post("/api/redis/stream-pending", request),
  redisSetExpiration: (key, expiration) => post("/api/redis/set-expiration", { key, expiration }),
  redisChangeKey: (change) => post("/api/redis/change-key", change),
  redisReadValue: (request) => post("/api/redis/read-value", request),
  redisDescribe: (key) => post("/api/redis/describe", key),
  redisSelectDatabase: (database) => post("/api/redis/select-database", { database }),
  listTables: () => post("/api/table/list"),
  queryItems: (req) => post("/api/items/query", req),
  searchVectors: (req) => post("/api/items/search-vectors", req),
  createEmbedding: (req) => post("/api/ai/embeddings", req),
  putItem: (table, item) => post("/api/items/put", { table, item }),
  deleteItem: (table, key) => post("/api/items/delete", { table, key }),
};

/** Inside Electron the preload bridge exists; in the browser (Docker) we talk to the server instead. */
export const studio: StudioApi = typeof window !== "undefined" && window.studio ? window.studio : httpStudio;
