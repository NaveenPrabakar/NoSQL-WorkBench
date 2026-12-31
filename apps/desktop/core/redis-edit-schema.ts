import { z } from "zod";

export const redisExpirationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("persistent") }),
  z.object({ kind: z.literal("expires"), ttlMs: z.number().int().min(1).max(9_000_000_000_000_000) }),
]);

export const redisByteSchema = z.object({
  encoding: z.enum(["utf8", "base64"]),
  data: z.string().max(1_048_576),
}).refine((v) => v.encoding !== "base64" || Buffer.from(v.data, "base64").toString("base64") === v.data, "Use canonical base64 data.");
const pair = z.object({ field: redisByteSchema, value: redisByteSchema });
const list = <T extends z.ZodType>(schema: T) => z.array(schema).min(1).max(5000);
const editable = z.discriminatedUnion("type", [
  z.object({ type: z.literal("string"), value: redisByteSchema }),
  z.object({ type: z.literal("hash"), fields: list(pair) }),
  z.object({ type: z.literal("list"), values: list(redisByteSchema) }),
  z.object({ type: z.literal("set"), members: list(redisByteSchema) }),
  z.object({ type: z.literal("sorted-set"), members: list(z.object({ member: redisByteSchema, score: z.number().finite() })) }),
  z.object({ type: z.literal("stream"), fields: z.array(pair).min(1).max(500) }),
]);
const version = z.string().regex(/^[a-f0-9]{40}$/, "Refresh the key before changing it.");
export const redisChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), key: redisByteSchema, value: editable }),
  z.object({ kind: z.literal("replace"), key: redisByteSchema, version, value: z.discriminatedUnion("type", [
    z.object({ type: z.literal("string"), value: redisByteSchema }),
    z.object({ type: z.literal("hash"), fields: list(pair) }),
    z.object({ type: z.literal("list"), values: list(redisByteSchema) }),
    z.object({ type: z.literal("set"), members: list(redisByteSchema) }),
    z.object({ type: z.literal("sorted-set"), members: list(z.object({ member: redisByteSchema, score: z.number().finite() })) }),
  ]) }),
  z.object({ kind: z.literal("delete"), key: redisByteSchema, version }),
]).refine((v) => JSON.stringify(v).length <= 1_048_576, "Changes must fit within the 1 MiB editing limit.")
  .superRefine((v, ctx) => {
    if (v.kind === "delete") return;
    const value = v.value;
    const bytes = value.type === "hash" || value.type === "stream" ? value.fields.map((f) => f.field)
      : value.type === "set" ? value.members : value.type === "sorted-set" ? value.members.map((m) => m.member) : [];
    const ids = bytes.map((b) => Buffer.from(b.data, b.encoding).toString("base64"));
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Fields and members must be unique." });
  });
