import { randomUUID } from "node:crypto";
import { RESP_TYPES, type createClient } from "redis";
import type { RedisBytes, RedisEditableValue, RedisEditSnapshot, RedisKeyChange, RedisTransferRecord } from "@nosql-studio/shared-types";
import { redisBuffer, redisBytes } from "./bytes";

type Client = ReturnType<typeof createClient>;
const types = { string: "string", hash: "hash", list: "list", set: "set", zset: "sorted-set", stream: "stream" } as const;
const snapshotScript = `
local t = redis.call('TYPE', KEYS[1]).ok
if t == 'none' then return {} end
local dump = redis.call('DUMP', KEYS[1])
if not dump then return {} end
if string.len(dump) > 1048576 then return redis.error_reply('Value exceeds the 1 MiB editing limit') end
local size = 0
if t == 'hash' then size = redis.call('HLEN', KEYS[1])
elseif t == 'list' then size = redis.call('LLEN', KEYS[1])
elseif t == 'set' then size = redis.call('SCARD', KEYS[1])
elseif t == 'zset' then size = redis.call('ZCARD', KEYS[1])
elseif t == 'stream' then size = redis.call('XLEN', KEYS[1]) end
if size > 5000 and t ~= 'stream' then return redis.error_reply('Value exceeds the 5000 entry editing limit') end
local data = {}
if t == 'string' then data = redis.call('GET', KEYS[1])
elseif t == 'hash' then data = redis.call('HGETALL', KEYS[1])
elseif t == 'list' then data = redis.call('LRANGE', KEYS[1], 0, -1)
elseif t == 'set' then data = redis.call('SMEMBERS', KEYS[1])
elseif t == 'zset' then data = redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES') end
local bytes = 0
if type(data) == 'string' then bytes = string.len(data)
elseif type(data) == 'table' then
  for _, v in ipairs(data) do bytes = bytes + string.len(v) end
end
if bytes > 1048576 then return redis.error_reply('Value exceeds the 1 MiB editing limit') end
return {t, redis.sha1hex(dump), data}
`;

const changeScript = `
local dump = redis.call('DUMP', KEYS[1])
if ARGV[1] == 'import' then
  if dump then return 0 end
elseif ARGV[1] == 'create' then
  if dump then return redis.error_reply('Key already exists. Open it to edit.') end
else
  if not dump then return redis.error_reply('Key no longer exists. Refresh the key.') end
  if redis.sha1hex(dump) ~= ARGV[2] then return redis.error_reply('Key changed since it was opened. Refresh and try again.') end
end
if ARGV[1] == 'delete' then return redis.call('DEL', KEYS[1]) end
if redis.call('EXISTS', KEYS[2]) ~= 0 then return redis.error_reply('Temporary key already exists. Try again.') end
local ttl = -1
if ARGV[1] == 'replace' then ttl = redis.call('PTTL', KEYS[1]) end
if ARGV[1] == 'import' then ttl = tonumber(ARGV[2]) end
local pos = 3
while pos <= #ARGV do
  local cmd = ARGV[pos]
  local n = tonumber(ARGV[pos + 1])
  local args = {KEYS[2]}
  for i = 1, n do args[#args + 1] = ARGV[pos + 1 + i] end
  local result = redis.pcall(cmd, unpack(args))
  if type(result) == 'table' and result.err then
    redis.call('DEL', KEYS[2])
    return redis.error_reply(result.err)
  end
  pos = pos + 2 + n
end
if ttl >= 0 then redis.call('PEXPIRE', KEYS[2], math.max(ttl, 1)) end
redis.call('RENAME', KEYS[2], KEYS[1])
return 1
`;

export async function redisEditSnapshot(client: Client, key: RedisBytes): Promise<RedisEditSnapshot | null> {
  const result = await client.sendCommand<[Buffer, Buffer, Buffer | Buffer[]] | []>(
    ["EVAL", snapshotScript, "1", redisBuffer(key)], { typeMapping: { [RESP_TYPES.BLOB_STRING]: Buffer } });
  if (!result.length) return null;
  const [rawType, version, data] = result as [Buffer, Buffer, Buffer | Buffer[]];
  const t = rawType.toString() as keyof typeof types;
  if (!Object.hasOwn(types, t)) throw new Error("This Redis key type cannot be edited.");
  const type = types[t];
  const values = Array.isArray(data) ? data : [];
  const pairs = () => Array.from({ length: values.length / 2 }, (_, i) => ({ field: redisBytes(values[i * 2]), value: redisBytes(values[i * 2 + 1]) }));
  let value: RedisEditSnapshot["value"] = null;
  if (type === "string") value = { type, value: redisBytes(data as Buffer) };
  if (type === "hash") value = { type, fields: pairs() };
  if (type === "list") value = { type, values: values.map(redisBytes) };
  if (type === "set") value = { type, members: values.map(redisBytes) };
  if (type === "sorted-set") {
    const members = pairs().map(({ field, value }) => ({ member: field, score: Number(value.data) }));
    if (members.every((m) => Number.isFinite(m.score))) value = { type, members };
  }
  return { key, type, version: version.toString(), value };
}

function commands(value: RedisEditableValue): (string | Buffer)[][] {
  const b = redisBuffer;
  switch (value.type) {
    case "string": return [["SET", b(value.value)]];
    case "hash": return value.fields.map((f) => ["HSET", b(f.field), b(f.value)]);
    case "list": return value.values.map((v) => ["RPUSH", b(v)]);
    case "set": return value.members.map((v) => ["SADD", b(v)]);
    case "sorted-set": return value.members.map((v) => ["ZADD", String(v.score), b(v.member)]);
    case "stream": return [["XADD", "*", ...value.fields.flatMap((f) => [b(f.field), b(f.value)])]];
  }
}

export async function redisChangeKey(client: Client, change: RedisKeyChange): Promise<void> {
  if (change.kind === "replace") {
    const type = await client.type(redisBuffer(change.key));
    const expected = change.value.type === "sorted-set" ? "zset" : change.value.type;
    if (type !== "none" && type !== expected) throw new Error("The key type changed. Refresh the key.");
  }
  const args: (string | Buffer)[] = ["EVAL", changeScript, "2", redisBuffer(change.key), `\0nosql-studio:${randomUUID()}`, change.kind, change.kind === "create" ? "" : change.version];
  if (change.kind !== "delete") {
    const list = commands(change.value);
    if (!list.length) throw new Error("Redis collections must contain at least one entry.");
    for (const [command, ...rest] of list) args.push(command, String(rest.length), ...rest);
  }
  await client.sendCommand(args);
}

/** Insert a validated transfer record without replacing an existing key. */
export async function redisImportRecord(client: Client, record: RedisTransferRecord): Promise<"inserted" | "skipped"> {
  const { key, value, expiration } = record.snapshot;
  const list = value.type === "stream"
    ? value.entries.map((entry) => ["XADD", entry.id, ...entry.fields.flatMap((f) => [redisBuffer(f.field), redisBuffer(f.value)])])
    : commands(value);
  if (!list.length) throw new Error("Redis collections must contain at least one entry.");
  const ttl = expiration.kind === "expires" ? expiration.ttlMs : -1;
  if (ttl !== -1 && (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 9_000_000_000_000_000)) throw new Error("Invalid expiration.");
  const args: (string | Buffer)[] = ["EVAL", changeScript, "2", redisBuffer(key), `\0nosql-studio:${randomUUID()}`, "import", String(ttl)];
  for (const [command, ...rest] of list) args.push(command, String(rest.length), ...rest);
  const result = await client.sendCommand<number>(args);
  return result === 0 ? "skipped" : "inserted";
}
