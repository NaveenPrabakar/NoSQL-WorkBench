import type { DatabaseAdapter } from "./index";
import type { CassandraOperations, ConnectionConfig } from "@nosql-studio/shared-types";
import { UnsupportedEngineOperationError, type EngineFeature } from "./capabilities";

/** Base for Cassandra implementations. DynamoDB-shaped operations are never mapped to CQL tables. */
export abstract class CassandraDatabaseAdapter implements DatabaseAdapter {
  readonly engine = "cassandra" as const;
  readonly cassandra?: CassandraOperations;
  abstract connect(config: ConnectionConfig): Promise<void>;
  abstract disconnect(): Promise<void>;

  protected unsupported(feature: EngineFeature): never {
    throw new UnsupportedEngineOperationError(this.engine, feature);
  }

  async listTables(): Promise<never> { return this.unsupported("tables"); }
  async describeTable(..._args: Parameters<DatabaseAdapter["describeTable"]>): Promise<never> { return this.unsupported("tables"); }
  async queryItems(..._args: Parameters<DatabaseAdapter["queryItems"]>): Promise<never> { return this.unsupported("tables"); }
  async getItem(..._args: Parameters<DatabaseAdapter["getItem"]>): Promise<never> { return this.unsupported("tables"); }
  async putItem(..._args: Parameters<DatabaseAdapter["putItem"]>): Promise<never> { return this.unsupported("cql-write"); }
  async deleteItem(..._args: Parameters<DatabaseAdapter["deleteItem"]>): Promise<never> { return this.unsupported("cql-write"); }
  async batchPut(..._args: Parameters<DatabaseAdapter["batchPut"]>): Promise<never> { return this.unsupported("cql-write"); }
  async createTable(..._args: Parameters<DatabaseAdapter["createTable"]>): Promise<never> { return this.unsupported("table-schema"); }
  async alterTable(..._args: Parameters<DatabaseAdapter["alterTable"]>): Promise<never> { return this.unsupported("table-schema"); }
  async deleteTable(..._args: Parameters<DatabaseAdapter["deleteTable"]>): Promise<never> { return this.unsupported("table-schema"); }
  async executeStatement(..._args: Parameters<DatabaseAdapter["executeStatement"]>): Promise<never> { return this.unsupported("partiql"); }
  async searchVectors(..._args: Parameters<DatabaseAdapter["searchVectors"]>): Promise<never> { return this.unsupported("vector-search"); }
  async getRecoveryStatus(..._args: Parameters<DatabaseAdapter["getRecoveryStatus"]>): Promise<never> { return this.unsupported("point-in-time-recovery"); }
  async updatePointInTimeRecovery(..._args: Parameters<DatabaseAdapter["updatePointInTimeRecovery"]>): Promise<never> { return this.unsupported("point-in-time-recovery"); }
  async restorePointInTime(..._args: Parameters<DatabaseAdapter["restorePointInTime"]>): Promise<never> { return this.unsupported("point-in-time-recovery"); }
  async listBackups(..._args: Parameters<DatabaseAdapter["listBackups"]>): Promise<never> { return this.unsupported("managed-backups"); }
  async createBackup(..._args: Parameters<DatabaseAdapter["createBackup"]>): Promise<never> { return this.unsupported("managed-backups"); }
  async deleteBackup(..._args: Parameters<DatabaseAdapter["deleteBackup"]>): Promise<never> { return this.unsupported("managed-backups"); }
  async restoreBackup(..._args: Parameters<DatabaseAdapter["restoreBackup"]>): Promise<never> { return this.unsupported("managed-backups"); }
}
