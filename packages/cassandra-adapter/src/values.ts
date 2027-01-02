import { types } from "cassandra-driver";

// Native protocol type codes. "text" is reported by the server as varchar.
const TYPE_NAMES: Record<number, string> = {
  0: "custom", 1: "ascii", 2: "bigint", 3: "blob", 4: "boolean", 5: "counter", 6: "decimal", 7: "double", 8: "float",
  9: "int", 10: "text", 11: "timestamp", 12: "uuid", 13: "text", 14: "varint", 15: "timeuuid", 16: "inet", 17: "date",
  18: "time", 19: "smallint", 20: "tinyint", 21: "duration", 32: "list", 33: "map", 34: "set", 48: "udt", 49: "tuple",
};

export interface DriverType { code: number; info?: unknown }

export function typeName({ code, info }: DriverType): string {
  if (code === 0 && typeof info === "string" && info.endsWith("DurationType")) return "duration";
  const name = TYPE_NAMES[code] ?? "custom";
  if (name === "list" || name === "set") return `${name}<${typeName(info as DriverType)}>`;
  if (name === "map" || name === "tuple") return `${name}<${(info as DriverType[]).map(typeName).join(", ")}>`;
  if (name === "udt") return (info as { name: string }).name;
  return name;
}

const BLOB_PREVIEW_BYTES = 1024;

/** Turns a driver value into JSON, keeping numbers that JavaScript cannot hold exactly as strings. */
export function plainValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value !== "object") return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid date" : value.toISOString();
  if (Buffer.isBuffer(value)) {
    const hex = `0x${value.subarray(0, BLOB_PREVIEW_BYTES).toString("hex")}`;
    return value.length > BLOB_PREVIEW_BYTES ? `${hex}… (${value.length} bytes)` : hex;
  }
  if (Array.isArray(value) || value instanceof Set) return [...value].map(plainValue);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(plainValue(key)), plainValue(item)]));
  if (value instanceof types.Tuple) return value.values().map(plainValue);
  const prototype = Object.getPrototypeOf(value);
  // Maps and user-defined types arrive as plain objects; other classes (uuid, decimal, date, ...) print themselves.
  if (prototype !== Object.prototype && prototype !== null) return String(value);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainValue(item)]));
}
