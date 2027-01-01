import fs from "node:fs";
import { z } from "zod";
import type { RedisTransferRecord } from "@nosql-studio/shared-types";
import { redisByteSchema, redisChangeSchema, redisExpirationSchema } from "./redis-edit-schema";
function validStreamId(id: string): boolean {
  return /^\d{1,20}-\d{1,20}$/.test(id) && id.split("-").every((part) => BigInt(part) <= BigInt("18446744073709551615"));
}

export const REDIS_RECORD_LIMIT = 1_048_576;
const streamValue = z.object({ type: z.literal("stream"), entries: z.array(z.object({
  id: z.string().refine(validStreamId, "Invalid stream ID."),
  fields: z.array(z.object({ field: redisByteSchema, value: redisByteSchema })).min(1).max(500),
})).min(1).max(5000) });

function later(a: string, b: string) {
  const [am, as] = a.split("-").map(BigInt), [bm, bs] = b.split("-").map(BigInt);
  return am > bm || (am === bm && as > bs);
}

export function parseRedisRecord(raw: unknown): { record: RedisTransferRecord } | { error: string } {
  try {
    if (Buffer.byteLength(JSON.stringify(raw) ?? "") > REDIS_RECORD_LIMIT) throw new Error("Record exceeds 1 MiB.");
    const base = z.object({ version: z.literal(1), snapshot: z.object({
      key: redisByteSchema, value: z.unknown(), expiration: redisExpirationSchema,
    }) }).parse(raw);
    const { key, value, expiration } = base.snapshot;
    let parsed: RedisTransferRecord["snapshot"]["value"];
    if (value && typeof value === "object" && "type" in value && value.type === "stream") {
      const stream = streamValue.parse(value);
      let previous = "0-0";
      for (const entry of stream.entries) {
        if (!later(entry.id, previous)) throw new Error("Stream IDs must be strictly increasing and greater than 0-0.");
        previous = entry.id;
      }
      parsed = stream;
    } else {
      const change = redisChangeSchema.parse({ kind: "create", key, value });
      if (change.kind !== "create" || change.value.type === "stream") throw new Error("Invalid Redis value.");
      parsed = change.value;
    }
    return { record: { version: 1, snapshot: { key, value: parsed, expiration } } };
  } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}

/** Read one object at a time, enforcing JSON array or JSON Lines separators and a record limit. */
export async function* readRedisRecords(file: string, format: "json" | "jsonl"): AsyncGenerator<{ record: RedisTransferRecord } | { error: string }> {
  let state: "open" | "value" | "separator" | "end" = format === "json" ? "open" : "value";
  let depth = 0, quoted = false, escape = false, buf = "", canClose = true, newline = true, first = true;
  for await (const chunk of fs.createReadStream(file, { encoding: "utf8" })) {
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];
      if (first) { first = false; if (ch === "\uFEFF") continue; }
      if (depth) {
        buf += ch;
        if (buf.length > REDIS_RECORD_LIMIT) throw new Error("Redis record exceeds 1 MiB.");
        if (quoted) { if (escape) escape = false; else if (ch === "\\") escape = true; else if (ch === '"') quoted = false; }
        else if (ch === '"') quoted = true;
        else if (ch === "{" || ch === "[") depth++;
        else if ((ch === "}" || ch === "]") && --depth === 0) {
          let value: unknown;
          try { value = JSON.parse(buf); } catch { yield { error: "Invalid JSON record." }; buf = ""; state = "separator"; newline = false; continue; }
          yield parseRedisRecord(value);
          buf = ""; state = "separator"; newline = false;
        }
        continue;
      }
      if (/\s/.test(ch)) { if (ch === "\n") newline = true; continue; }
      if (state === "open") {
        if (ch !== "[") throw new Error("Redis JSON must contain an array of records.");
        state = "value"; canClose = true; continue;
      }
      if (state === "end") throw new Error("Unexpected content after Redis JSON array.");
      if (state === "separator") {
        if (format === "json") {
          if (ch === "]") { state = "end"; continue; }
          if (ch !== ",") throw new Error("Expected a comma between Redis records.");
          state = "value"; canClose = false; continue;
        }
        if (!newline) throw new Error("JSON Lines records must be separated by a newline.");
        state = "value";
      }
      if (state === "value" && format === "json" && ch === "]" && canClose) { state = "end"; continue; }
      if (ch !== "{") throw new Error("Expected a Redis record object.");
      depth = 1; buf = ch; quoted = false; escape = false;
    }
  }
  if (depth || (format === "json" && state !== "end")) throw new Error("The Redis transfer file is incomplete.");
}
