import type { RedisExpiration } from "@nosql-studio/shared-types";

export const TTL_UNITS = { milliseconds: 1, seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
export type TtlUnit = keyof typeof TTL_UNITS;

export function parseRedisTtl(input: string, unit: TtlUnit): RedisExpiration {
  const text = input.trim();
  if (text.length > 32 || !/^\d+(\.\d+)?$/.test(text)) throw new Error("Enter a positive duration.");
  const [whole, fraction = ""] = text.split(".");
  const numerator = BigInt(whole + fraction) * BigInt(TTL_UNITS[unit]);
  const denominator = BigInt(10) ** BigInt(fraction.length);
  const millis = numerator / denominator;
  if (numerator % denominator !== BigInt(0) || millis < BigInt(1) || millis > BigInt("9000000000000000")) {
    throw new Error("Enter a positive duration in whole milliseconds within the supported range.");
  }
  return { kind: "expires", ttlMs: Number(millis) };
}

export function formatRedisTtl(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor(seconds % 86400 / 3600)}h`;
}
