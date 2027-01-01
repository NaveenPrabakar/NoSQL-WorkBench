import { REDIS_KEY_TYPES, type Engine, type RedisKeyType } from "@nosql-studio/shared-types";

export type EngineFeature =
  | "tables" | "partiql" | "vector-search" | "table-schema" | "managed-backups" | "point-in-time-recovery"
  | "collections" | "documents" | "mongo-find" | "aggregation" | "indexes"
  | "redis-keyspace" | "redis-values" | "redis-expiration" | "redis-streams"
  | "cassandra-keyspaces" | "cassandra-tables" | "cassandra-table-schema" | "cql-read" | "cql-write"
  | "data-transfer";

export type EngineCapabilities =
  | { engine: "dynamodb"; features: readonly EngineFeature[] }
  | { engine: "mongodb"; features: readonly EngineFeature[] }
  | { engine: "redis"; features: readonly EngineFeature[]; topology: "standalone"; keyTypes: readonly RedisKeyType[] }
  | { engine: "cassandra"; features: readonly EngineFeature[] };

const capabilities = {
  dynamodb: {
    engine: "dynamodb",
    features: ["tables", "partiql", "vector-search", "table-schema", "managed-backups", "point-in-time-recovery", "indexes", "data-transfer"],
  },
  mongodb: {
    engine: "mongodb",
    features: ["collections", "documents", "mongo-find", "aggregation", "indexes", "data-transfer"],
  },
  redis: {
    engine: "redis",
    topology: "standalone",
    keyTypes: REDIS_KEY_TYPES,
    features: ["redis-keyspace", "redis-values", "redis-expiration", "redis-streams", "data-transfer"],
  },
  cassandra: {
    engine: "cassandra",
    features: ["cassandra-keyspaces", "cassandra-tables", "cassandra-table-schema", "cql-read"],
  },
} as const satisfies Record<Engine, EngineCapabilities>;

/** Contract capabilities, independent of whether an adapter has been registered in this runtime. */
export function getEngineCapabilities(engine: Engine): EngineCapabilities {
  return capabilities[engine];
}

export class UnsupportedEngineOperationError extends Error {
  constructor(readonly engine: Engine, readonly feature: EngineFeature) {
    super(`${engine} does not support ${feature}.`);
    this.name = "UnsupportedEngineOperationError";
  }
}

export function requireEngineCapability(engine: Engine, feature: EngineFeature): void {
  if (!getEngineCapabilities(engine).features.includes(feature)) {
    throw new UnsupportedEngineOperationError(engine, feature);
  }
}
