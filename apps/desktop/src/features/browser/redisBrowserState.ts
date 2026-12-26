import type { RedisKeyRef } from "@nosql-studio/shared-types";

export const REDIS_BROWSER_LIMIT = 1000;
export const redisTabId = (key: RedisKeyRef) => `redis:key:${encodeURIComponent(JSON.stringify(key.key))}`;
export const redisKeyLabel = (key: RedisKeyRef) => key.key.encoding === "base64" ? `base64:${key.key.data}` : key.key.data || "(empty key)";

export function mergeRedisKeys(existing: RedisKeyRef[], incoming: RedisKeyRef[]): RedisKeyRef[] {
  const keys = new Map(existing.map((key) => [redisTabId(key), key]));
  for (const key of incoming) {
    const id = redisTabId(key);
    if (keys.has(id) || keys.size < REDIS_BROWSER_LIMIT) keys.set(id, key);
  }
  return [...keys.values()];
}
