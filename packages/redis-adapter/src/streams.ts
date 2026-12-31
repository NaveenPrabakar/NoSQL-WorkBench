import { RESP_TYPES, type createClient } from "redis";
import type { RedisBytes, RedisPendingPage, RedisStreamEntry, RedisStreamGroup, RedisStreamInspection, RedisStreamInspectRequest, RedisStreamPendingRequest } from "@nosql-studio/shared-types";
import { redisBuffer, redisBytes } from "./bytes";

type Client = ReturnType<typeof createClient>;
const MAX_ID_PART = BigInt("18446744073709551615");
export function validStreamId(id: string): boolean {
  if (!/^\d{1,20}-\d{1,20}$/.test(id)) return false;
  return id.split("-").every((part) => BigInt(part) <= MAX_ID_PART);
}
function compare(a: string, b: string): number {
  const [am, as] = a.split("-").map(BigInt), [bm, bs] = b.split("-").map(BigInt);
  return am < bm ? -1 : am > bm ? 1 : as < bs ? -1 : as > bs ? 1 : 0;
}
function pageSize(count: number): void {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error("Page size must be between 1 and 500.");
}
async function requireStream(client: Client, key: RedisBytes): Promise<void> {
  const type = await client.type(redisBuffer(key));
  if (type === "none") throw new Error("This stream no longer exists. Refresh the key list.");
  if (type !== "stream") throw new Error("This key is no longer a stream. Refresh the key.");
}
function raw<T>(client: Client, args: (string | Buffer)[]): Promise<T> {
  return client.sendCommand<T>(args, { typeMapping: { [RESP_TYPES.BLOB_STRING]: Buffer } });
}
const text = (v: Buffer | string | number) => v.toString();
function number(v: Buffer | string | number | null | undefined): number | undefined {
  if (v === null || v === undefined) return undefined;
  const n = Number(text(v));
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

export async function inspectRedisStream(client: Client, request: RedisStreamInspectRequest): Promise<RedisStreamInspection> {
  pageSize(request.count);
  const start = request.start || "-", end = request.end || "+";
  if ((start !== "-" && !validStreamId(start)) || (end !== "+" && !validStreamId(end)) ||
      (request.afterId !== undefined && !validStreamId(request.afterId))) throw new Error("Enter complete stream IDs such as 1700000000000-0.");
  if (start !== "-" && end !== "+" && compare(start, end) > 0) throw new Error("The start ID must be before the end ID.");
  if (request.afterId && ((start !== "-" && compare(request.afterId, start) < 0) || (end !== "+" && compare(request.afterId, end) > 0))) {
    throw new Error("The continuation ID is outside the selected range.");
  }
  await requireStream(client, request.key);
  const key = redisBuffer(request.key);
  const rows = await raw<[Buffer, Buffer[]][]>(client, ["XRANGE", key, request.afterId ? `(${request.afterId}` : start, end, "COUNT", String(request.count + 1)]);
  if (!rows.length) await requireStream(client, request.key);
  const entries: RedisStreamEntry[] = rows.slice(0, request.count).map(([id, fields]) => ({
    id: id.toString(), fields: Array.from({ length: fields.length / 2 }, (_, i) => ({ field: redisBytes(fields[i * 2]), value: redisBytes(fields[i * 2 + 1]) })),
  }));
  const nextId = rows.length > request.count ? entries.at(-1)!.id : null;
  try {
    const rows = await raw<(Buffer | number | null)[][]>(client, ["XINFO", "GROUPS", key]);
    const groups: RedisStreamGroup[] = rows.slice(0, 500).map((row) => {
      const fields = new Map<string, Buffer | number | null>();
      for (let i = 0; i < row.length; i += 2) fields.set(text(row[i] as Buffer | number), row[i + 1]);
      const name = fields.get("name");
      if (!Buffer.isBuffer(name)) throw new Error("Redis returned an invalid group name.");
      return { name: redisBytes(name), consumers: number(fields.get("consumers")) ?? 0, pending: number(fields.get("pending")) ?? 0,
        lastDeliveredId: text(fields.get("last-delivered-id") ?? ""), entriesRead: number(fields.get("entries-read")), lag: number(fields.get("lag")) };
    });
    return { entries, nextId, groups, ...(rows.length > 500 ? { groupWarning: "Only the first 500 consumer groups are displayed." } : {}) };
  } catch (e) {
    await requireStream(client, request.key);
    return { entries, nextId, groups: null, groupWarning: `Consumer group information is unavailable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function redisStreamPending(client: Client, request: RedisStreamPendingRequest): Promise<RedisPendingPage> {
  pageSize(request.count);
  if (request.afterId !== undefined && !validStreamId(request.afterId)) throw new Error("Enter a valid pending entry ID.");
  await requireStream(client, request.key);
  const rows = await raw<[Buffer, Buffer, number, number][]>(client, ["XPENDING", redisBuffer(request.key), redisBuffer(request.group),
    request.afterId ? `(${request.afterId}` : "-", "+", String(request.count + 1)]);
  const entries = rows.slice(0, request.count).map(([id, consumer, idleMs, deliveries]) => ({
    id: id.toString(), consumer: redisBytes(consumer), idleMs, deliveries,
  }));
  return { entries, nextId: rows.length > request.count ? entries.at(-1)!.id : null };
}
