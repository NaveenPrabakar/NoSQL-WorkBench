import { randomUUID } from "node:crypto";
import { RESP_TYPES, type createClient } from "redis";
import type { RedisKeyType, RedisValueEntry, RedisValuePage, RedisValueRequest } from "@nosql-studio/shared-types";
import { redisBuffer, redisBytes } from "./bytes";

type Client = ReturnType<typeof createClient>;
type Pending = { identity: string; entries: RedisValueEntry[]; next: string | null; expires: number };
const MAX_PENDING = 64;
const MAX_OVERFLOW = 10_000;

/** Pages Redis values without converting binary fields or members to lossy strings. */
export class RedisValueReader {
  private pending = new Map<string, Pending>();

  clear(): void { this.pending.clear(); }

  private page(type: RedisKeyType, identity: string, entries: RedisValueEntry[], next: string | null, count: number): RedisValuePage {
    if (entries.length <= count) return { type, entries, nextCursor: next };
    const remaining = entries.slice(count);
    if (remaining.length > MAX_OVERFLOW) throw new Error("Redis returned too many entries for one scan. This value cannot be paged safely.");
    const now = Date.now();
    for (const [token, page] of this.pending) if (page.expires <= now) this.pending.delete(token);
    if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
    const token = `page:${randomUUID()}`;
    this.pending.set(token, { identity, entries: remaining, next, expires: now + 60_000 });
    return { type, entries: entries.slice(0, count), nextCursor: token };
  }

  async read(client: Client, request: RedisValueRequest, actual: RedisKeyType | "unsupported"): Promise<RedisValuePage> {
    if (actual === "unsupported") throw new Error("This Redis key type is not supported.");
    if (actual !== request.type) throw new Error("The key type changed. Refresh the key to inspect its current type.");
    const count = request.count ?? 100;
    if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error("Value page size must be between 1 and 500.");
    const identity = JSON.stringify([request.key.encoding, request.key.data, request.type]);
    if (request.cursor.startsWith("page:")) {
      const page = this.pending.get(request.cursor);
      if (!page || page.expires <= Date.now() || page.identity !== identity) throw new Error("This value page expired. Refresh the key.");
      this.pending.delete(request.cursor);
      return this.page(actual, identity, page.entries, page.next, count);
    }
    const key = redisBuffer(request.key);
    const raw = <T>(args: (string | Buffer)[]) => client.sendCommand<T>(args, { typeMapping: { [RESP_TYPES.BLOB_STRING]: Buffer } });
    const cursor = request.cursor;
    if (actual === "string" || actual === "list") {
      if (!/^(0|[1-9]\d{0,15})$/.test(cursor) || !Number.isSafeInteger(Number(cursor) + count)) throw new Error("Invalid value offset.");
      const start = Number(cursor);
      if (actual === "string") {
        const value = await raw<Buffer>(["GETRANGE", key, String(start), String(start + count)]);
        const chunk = value.subarray(0, count);
        return { type: actual, entries: [{ kind: "bytes", value: redisBytes(chunk) }], nextCursor: value.length > count ? String(start + count) : null };
      }
      const values = await raw<Buffer[]>(["LRANGE", key, String(start), String(start + count)]);
      return { type: actual, entries: values.slice(0, count).map((value) => ({ kind: "bytes", value: redisBytes(value) })),
        nextCursor: values.length > count ? String(start + count) : null };
    }
    if (actual === "stream") {
      if (cursor !== "0" && !/^\d+-\d+$/.test(cursor)) throw new Error("Invalid stream entry ID.");
      const entries = await raw<[Buffer, Buffer[]][]>(["XRANGE", key, cursor === "0" ? "-" : `(${cursor}`, "+", "COUNT", String(count + 1)]);
      const page: RedisValueEntry[] = entries.slice(0, count).map(([id, fields]) => {
        const pairs = [];
        for (let i = 0; i < fields.length; i += 2) pairs.push({ field: redisBytes(fields[i]), value: redisBytes(fields[i + 1]) });
        return { kind: "stream", id: id.toString("utf8"), fields: pairs };
      });
      return { type: actual, entries: page, nextCursor: entries.length > count ? entries[count - 1][0].toString("utf8") : null };
    }
    if (!/^(0|[1-9]\d{0,19})$/.test(cursor)) throw new Error("Invalid scan cursor.");
    const command = actual === "hash" ? "HSCAN" : actual === "set" ? "SSCAN" : "ZSCAN";
    const [next, values] = await raw<[Buffer, Buffer[]]>([command, key, cursor, "COUNT", String(count)]);
    const entries: RedisValueEntry[] = [];
    if (actual === "set") {
      for (const value of values) entries.push({ kind: "bytes", value: redisBytes(value) });
    } else {
      for (let i = 0; i < values.length; i += 2) {
        if (actual === "hash") entries.push({ kind: "field", field: redisBytes(values[i]), value: redisBytes(values[i + 1]) });
        else entries.push({ kind: "score", member: redisBytes(values[i]), score: values[i + 1].toString("utf8") });
      }
    }
    const nextCursor = next.toString("utf8");
    return this.page(actual, identity, entries, nextCursor === "0" ? null : nextCursor, count);
  }
}
