import fs from "node:fs";
import { BrowserWindow, dialog, ipcMain } from "electron";
import { IPC, type ConnectionConfig, type Item, type ItemsRequest, type CreateTableSpec, type ExportRequest, type TableChange, type Result, type StatementRequest, type UploadInfo, type SaveQueryInput, type VectorSearchRequest, type EmbeddingRequest } from "@nosql-studio/shared-types";
import { studioService } from "../../core/service";
import { exportFile, registerLocalFile } from "../../core/transfer";

const guard = async <T>(fn: () => Promise<T>): Promise<Result<T>> => {
  try { return { ok: true, data: await fn() }; } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
};

export function registerIpc() {
  ipcMain.handle(IPC.cassandraKeyspaces, () => studioService.cassandraKeyspaces());
  ipcMain.handle(IPC.cassandraTables, (_e, keyspace: string) => studioService.cassandraTables(keyspace));
  ipcMain.handle(IPC.cassandraDescribeTable, (_e, keyspace: string, table: string) => studioService.cassandraDescribeTable(keyspace, table));
  ipcMain.handle(IPC.cassandraSelect, (_e, request) => studioService.cassandraSelect(request));
  ipcMain.handle(IPC.redisCatalog, () => studioService.redisCatalog());
  ipcMain.handle(IPC.redisEditSnapshot, (_e, key) => studioService.redisEditSnapshot(key));
  ipcMain.handle(IPC.redisInspectStream, (_e, request) => studioService.redisInspectStream(request));
  ipcMain.handle(IPC.redisStreamPending, (_e, request) => studioService.redisStreamPending(request));
  ipcMain.handle(IPC.redisSetExpiration, (_e, key, expiration) => studioService.redisSetExpiration(key, expiration));
  ipcMain.handle(IPC.redisChangeKey, (_e, change) => studioService.redisChangeKey(change));
  ipcMain.handle(IPC.redisReadValue, (_e, request) => studioService.redisReadValue(request));
  ipcMain.handle(IPC.redisDescribe, (_e, key) => studioService.redisDescribe(key));
  ipcMain.handle(IPC.redisScan, (_e, request) => studioService.redisScan(request));
  ipcMain.handle(IPC.redisSelectDatabase, (_e, database: number) => studioService.redisSelectDatabase(database));
  ipcMain.handle(IPC.testConnection, (_e, config: ConnectionConfig) => studioService.testConnection(config));
  ipcMain.handle(IPC.openConnection, (_e, config: ConnectionConfig) => studioService.openConnection(config));
  ipcMain.handle(IPC.closeConnection, () => studioService.closeConnection());
  ipcMain.handle(IPC.describeTable, (_e, name: string) => studioService.describeTable(name));
  ipcMain.handle(IPC.getRecoveryStatus, (_e, table: string) => studioService.getRecoveryStatus(table));
  ipcMain.handle(IPC.listBackups, (_e, table: string) => studioService.listBackups(table));
  ipcMain.handle(IPC.updatePointInTimeRecovery, (_e, table: string, enabled: boolean) => studioService.updatePointInTimeRecovery(table, enabled));
  ipcMain.handle(IPC.createBackup, (_e, table: string, backupName: string) => studioService.createBackup(table, backupName));
  ipcMain.handle(IPC.deleteBackup, (_e, table: string, backupArn: string) => studioService.deleteBackup(table, backupArn));
  ipcMain.handle(IPC.restoreBackup, (_e, table: string, backupArn: string, targetTable: string) => studioService.restoreBackup(table, backupArn, targetTable));
  ipcMain.handle(IPC.restorePointInTime, (_e, table: string, targetTable: string, restoreDateTime: string) => studioService.restorePointInTime(table, targetTable, restoreDateTime));
  ipcMain.handle(IPC.listOperations, (_e, limit?: number) => studioService.listOperations(limit));
  ipcMain.handle(IPC.restoreOperation, (_e, id: string) => studioService.restoreOperation(id));
  ipcMain.handle(IPC.clearOperations, () => studioService.clearOperations());
  ipcMain.handle(IPC.createTable, (_e, spec: CreateTableSpec) => studioService.createTable(spec));
  ipcMain.handle(IPC.alterTable, (_e, table: string, change: TableChange) => studioService.alterTable(table, change));
  ipcMain.handle(IPC.deleteTable, (_e, table: string, confirmName: string) => studioService.deleteTable(table, confirmName));
  ipcMain.handle(IPC.executeStatement, (_e, req: StatementRequest) => studioService.executeStatement(req));
  ipcMain.handle(IPC.startExport, (_e, req: ExportRequest) => studioService.startExport(req));
  ipcMain.handle(IPC.jobStatus, (_e, id: string) => studioService.jobStatus(id));
  ipcMain.handle(IPC.cancelJob, (_e, id: string) => studioService.cancelJob(id));
  ipcMain.handle(IPC.previewImport, (_e, uploadId: string, table: string) => studioService.previewImport(uploadId, table));
  ipcMain.handle(IPC.startImport, (_e, uploadId: string, table: string) => studioService.startImport(uploadId, table));
  ipcMain.handle(IPC.pickImportFile, () => guard(async (): Promise<UploadInfo | null> => {
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow()!, { properties: ["openFile"], filters: [{ name: "Data files", extensions: ["json", "jsonl", "ndjson", "bson", "sql"] }] });
    return r.canceled || !r.filePaths[0] ? null : registerLocalFile(r.filePaths[0]);
  }));
  ipcMain.handle(IPC.saveExport, (_e, jobId: string) => guard(async () => {
    const f = exportFile(jobId);
    const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow()!, { defaultPath: f.fileName });
    if (r.canceled || !r.filePath) return { saved: false };
    fs.copyFileSync(f.path, r.filePath);
    return { saved: true };
  }));
  ipcMain.handle(IPC.listConnections, () => studioService.listConnections());
  ipcMain.handle(IPC.saveConnection, (_e, c: ConnectionConfig) => studioService.saveConnection(c));
  ipcMain.handle(IPC.duplicateConnection, (_e, id: string, newId: string, name: string) => studioService.duplicateConnection(id, newId, name));
  ipcMain.handle(IPC.deleteConnection, (_e, id: string) => studioService.deleteConnection(id));
  ipcMain.handle(IPC.listQueries, () => studioService.listQueries());
  ipcMain.handle(IPC.saveQuery, (_e, input: SaveQueryInput) => studioService.saveQuery(input));
  ipcMain.handle(IPC.deleteQuery, (_e, id: string) => studioService.deleteQuery(id));
  ipcMain.handle(IPC.mongoIndexes, (_e, collection: string) => studioService.mongoIndexes(collection));
  ipcMain.handle(IPC.mongoCreateIndex, (_e, collection: string, spec) => studioService.mongoCreateIndex(collection, spec));
  ipcMain.handle(IPC.mongoDropIndex, (_e, collection: string, name: string, confirm: string) => studioService.mongoDropIndex(collection, name, confirm));
  ipcMain.handle(IPC.mongoAggregate, (_e, request) => studioService.mongoAggregate(request));
  ipcMain.handle(IPC.mongoCancelAggregate, (_e, id: string) => studioService.mongoCancelAggregate(id));
  ipcMain.handle(IPC.mongoGetDocument, (_e, collection: string, id: string) => studioService.mongoGetDocument(collection, id));
  ipcMain.handle(IPC.mongoChangeDocument, (_e, change) => studioService.mongoChangeDocument(change));
  ipcMain.handle(IPC.mongoFind, (_e, request) => studioService.mongoFind(request));
  ipcMain.handle(IPC.mongoCloseCursor, (_e, token: string) => studioService.mongoCloseCursor(token));
  ipcMain.handle(IPC.mongoCatalog, (_e, database?: string) => studioService.mongoCatalog(database));
  ipcMain.handle(IPC.listTables, () => studioService.listTables());
  ipcMain.handle(IPC.queryItems, (_e, req: ItemsRequest) => studioService.queryItems(req));
  ipcMain.handle(IPC.searchVectors, (_e, req: VectorSearchRequest) => studioService.searchVectors(req));
  ipcMain.handle(IPC.createEmbedding, (_e, req: EmbeddingRequest) => studioService.createEmbedding(req));
  ipcMain.handle(IPC.putItem, (_e, table: string, item: Item) => studioService.putItem(table, item));
  ipcMain.handle(IPC.deleteItem, (_e, table: string, key: Item) => studioService.deleteItem(table, key));
}
