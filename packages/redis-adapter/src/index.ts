import { createClient, RESP_TYPES } from "redis";
import { RedisDatabaseAdapter } from "@nosql-studio/database-core";
import type { ConnectionConfig, RedisBytes, RedisKeyRef, RedisKeyspace, RedisScanRequest } from "@nosql-studio/shared-types";

/** The selected logical database takes precedence over a URI path. */
export function redisConnectionUrl(config: ConnectionConfig): string {
  if (config.engine !== "redis" || !config.redis || config.redis.topology !== "standalone" ||
      !Number.isSafeInteger(config.redis.database) || config.redis.database < 0) {
    throw new Error("Choose a valid standalone Redis database number.");
  }
  let url: URL;
  try {
    if (config.connectionString?.trim()) url = new URL(config.connectionString.trim());
    else {
      if (!config.host?.trim()) throw new Error("Host required");
      const host = config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host;
      url = new URL(`redis://${host}:${config.port ?? 6379}`);
    }
    if ((url.protocol !== "redis:" && url.protocol !== "rediss:") || !url.hostname ||
        (url.pathname !== "" && url.pathname !== "/" && !/^\/\d+$/.test(url.pathname))) throw new Error("Invalid URI");
  } catch { throw new Error("Enter a valid redis:// or rediss:// URI, or a host and port."); }
  url.pathname = `/${config.redis.database}`;
  return url.toString();
}

const bytes = (value: Buffer): RedisBytes => {
  const text = value.toString("utf8");
  return Buffer.from(text, "utf8").equals(value)
    ? { encoding: "utf8", data: text } : { encoding: "base64", data: value.toString("base64") };
};
const buffer = (value: RedisBytes): Buffer => Buffer.from(value.data, value.encoding);
const keyType = (type: string): RedisKeyRef["type"] => {
  switch (type) {
    case "string": case "hash": case "list": case "set": case "stream": return type;
    case "zset": return "sorted-set";
    default: return "unsupported";
  }
};

/** Standalone connection lifecycle and cursor-based key discovery. */
export class RedisDbAdapter extends RedisDatabaseAdapter {
  private client: ReturnType<typeof createClient> | null = null;
  private pending: Promise<void> = Promise.resolve();
  readonly redisKeyspace: RedisKeyspace = {
    scan: (request) => this.exclusive(() => this.scanKeys(request)),
    selectDatabase: (database) => this.exclusive(async () => {
      if (!Number.isSafeInteger(database) || database < 0 || database > 2147483647) throw new Error("Choose a valid Redis database number.");
      await this.live().select(database);
      return database;
    }),
  };
  constructor(private readonly makeClient: typeof createClient = createClient) { super(); }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  private live(): ReturnType<typeof createClient> {
    if (!this.client?.isReady) throw new Error("Not connected to Redis.");
    return this.client;
  }

  private close(): void {
    const client = this.client;
    this.client = null;
    if (client?.isOpen) client.destroy();
  }

  private async scanKeys(request: RedisScanRequest) {
    const client = this.live();
    if (!/^(0|[1-9]\d{0,19})$/.test(request.cursor)) throw new Error("Enter a valid Redis cursor.");
    if (request.count !== undefined && (!Number.isInteger(request.count) || request.count < 1 || request.count > 1000)) {
      throw new Error("Redis scan count must be between 1 and 1000.");
    }
    const args: (string | Buffer)[] = ["SCAN", request.cursor];
    if (request.pattern) args.push("MATCH", buffer(request.pattern));
    if (request.count !== undefined) args.push("COUNT", String(request.count));
    const [cursor, keys] = await client.sendCommand<[Buffer, Buffer[]]>(args, {
      typeMapping: { [RESP_TYPES.BLOB_STRING]: Buffer },
    });
    const found: RedisKeyRef[] = [];
    // Keys may expire between SCAN and TYPE. Omit those that disappeared.
    for (let offset = 0; offset < keys.length; offset += 64) {
      const chunk = keys.slice(offset, offset + 64);
      const types = await Promise.all(chunk.map((key) => client.type(key)));
      chunk.forEach((key, i) => {
        if (types[i] !== "none") found.push({ key: bytes(key), type: keyType(types[i]) });
      });
    }
    return { keys: found, nextCursor: cursor.toString("utf8") };
  }

  async connect(config: ConnectionConfig): Promise<void> {
    return this.exclusive(async () => {
      this.close();
      const client = this.makeClient({
        url: redisConnectionUrl(config),
        socket: { connectTimeout: 5000, reconnectStrategy: false },
      });
      client.on("error", () => { /* Connection failures are returned to the caller. */ });
      try {
        await client.connect();
        await client.ping();
        this.client = client;
      } catch (error) {
        if (client.isOpen) client.destroy();
        const message = error instanceof Error ? error.message : "Connection failed";
        throw new Error(`Could not connect to Redis: ${message}`);
      }
    });
  }

  async disconnect(): Promise<void> {
    return this.exclusive(async () => this.close());
  }
}
