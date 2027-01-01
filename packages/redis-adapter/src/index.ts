import { inspectRedisStream, redisStreamPending } from "./streams";
import { redisEditSnapshot, redisChangeKey, redisImportRecord } from "./edit";
import { RedisValueReader } from "./values";
import { createClient, RESP_TYPES } from "redis";
import { RedisDatabaseAdapter } from "@nosql-studio/database-core";
import type { ConnectionConfig, RedisBytes, RedisDatabaseCatalog, RedisKeyDetails, RedisKeyRef, RedisKeyspace, RedisScanRequest, RedisExpiration } from "@nosql-studio/shared-types";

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

/** INFO lists nonempty databases. The selected database is included even when empty. */
export function parseRedisKeyspaceInfo(info: string, selected: number): RedisDatabaseCatalog {
  const databases = new Map<number, { number: number; keys?: number; expires?: number }>();
  for (const line of info.split(/\r?\n/)) {
    const match = /^db(\d+):(.+)$/.exec(line);
    if (!match) continue;
    const number = Number(match[1]);
    const fields = new Map(match[2].split(",").map((part) => part.split("=", 2) as [string, string]));
    const count = (field: string) => {
      const value = fields.get(field);
      return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
    };
    databases.set(number, { number, keys: count("keys"), expires: count("expires") });
  }
  if (!databases.has(selected)) databases.set(selected, { number: selected, keys: 0 });
  return { selected, databases: [...databases.values()].sort((a, b) => a.number - b.number) };
}

/** Standalone connection lifecycle and cursor-based key discovery. */
export class RedisDbAdapter extends RedisDatabaseAdapter {
  private client: ReturnType<typeof createClient> | null = null;
  private pending: Promise<void> = Promise.resolve();
  private database = 0;
  private revision = 0;
  private values = new RedisValueReader();
  readonly redisKeyspace: RedisKeyspace = {
    catalog: () => this.exclusive(async () => {
      const client = this.live();
      try { return parseRedisKeyspaceInfo(await client.info("keyspace"), this.database); }
      catch { return { selected: this.database, databases: [{ number: this.database }], warning: "Database listing is unavailable. Select a database by number." }; }
    }),
    scan: (request) => this.exclusive(() => this.scanKeys(request)),
    describe: (key) => this.exclusive(() => this.describeKey(key)),
    inspectStream: (request) => this.exclusive(() => inspectRedisStream(this.live(), request)),
    streamPending: (request) => this.exclusive(() => redisStreamPending(this.live(), request)),
    transferScope: () => this.exclusive(async () => { this.live(); return String(this.revision); }),
    assertTransferScope: (scope) => this.exclusive(async () => { this.live(); this.checkTransferScope(scope); }),
    importRecord: (record, scope) => this.exclusive(() => {
      this.checkTransferScope(scope);
      return redisImportRecord(this.live(), record);
    }),
    editSnapshot: (key) => this.exclusive(() => redisEditSnapshot(this.live(), key)),
    setKeyExpiration: (key, expiration) => this.exclusive(async () => {
      const client = this.live();
      const name = buffer(key);
      if (expiration.kind === "expires") {
        if (!Number.isSafeInteger(expiration.ttlMs) || expiration.ttlMs < 1 || expiration.ttlMs > 9_000_000_000_000_000) {
          throw new Error("Enter a positive, valid expiration in milliseconds.");
        }
        if (!await client.pExpire(name, expiration.ttlMs)) return null;
      } else {
        await client.persist(name);
      }
      const ttl = await client.pTTL(name);
      return ttl === -2 ? null : ttl === -1 ? { kind: "persistent" as const } : { kind: "expires" as const, ttlMs: ttl };
    }),
    changeKey: (change) => this.exclusive(() => redisChangeKey(this.live(), change)),
    readValue: (request) => this.exclusive(async () => {
      const client = this.live();
      const type = await client.type(buffer(request.key));
      return type === "none" ? null : this.values.read(client, request, keyType(type));
    }),
    selectDatabase: (database) => this.exclusive(async () => {
      if (!Number.isSafeInteger(database) || database < 0 || database > 2147483647) throw new Error("Choose a valid Redis database number.");
      await this.live().select(database);
      this.values.clear();
      this.revision++;
      this.database = database;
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

  private checkTransferScope(scope: string): void {
    if (scope !== String(this.revision)) throw new Error("The selected Redis database changed. Start the transfer again.");
  }

  private close(): void {
    this.revision++;
    this.values.clear();
    const client = this.client;
    this.client = null;
    if (client?.isOpen) client.destroy();
  }

  private async describeKey(key: RedisBytes): Promise<RedisKeyDetails | null> {
    const client = this.live();
    const name = buffer(key);
    const rawType = await client.type(name);
    if (rawType === "none") return null;
    const type = keyType(rawType);
    const ttl = await client.pTTL(name);
    if (ttl === -2) return null;
    let size: number | undefined;
    try {
      switch (type) {
        case "string": size = await client.strLen(name); break;
        case "hash": size = await client.hLen(name); break;
        case "list": size = await client.lLen(name); break;
        case "set": size = await client.sCard(name); break;
        case "sorted-set": size = await client.zCard(name); break;
        case "stream": size = await client.xLen(name); break;
      }
    } catch (error) {
      if (await client.type(name) === "none") return null;
      throw error;
    }
    return { key, type, size, expiration: ttl < 0 ? { kind: "persistent" } : { kind: "expires", ttlMs: ttl } };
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
        this.database = config.redis!.database;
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
