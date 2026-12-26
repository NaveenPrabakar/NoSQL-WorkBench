import assert from "node:assert/strict";
import { test } from "node:test";
import type { RedisKeyRef } from "@nosql-studio/shared-types";
import { mergeRedisKeys, REDIS_BROWSER_LIMIT, redisKeyLabel, redisTabId } from "../apps/desktop/src/features/browser/redisBrowserState";

const key = (data: string): RedisKeyRef => ({ key: { encoding: "utf8", data }, type: "string" });

test("incremental key pages are deduplicated and bounded", () => {
  const initial = Array.from({ length: REDIS_BROWSER_LIMIT - 1 }, (_, i) => key(String(i)));
  const result = mergeRedisKeys(initial, [key("0"), key("new"), key("overflow")]);
  assert.equal(result.length, REDIS_BROWSER_LIMIT);
  assert.equal(result.at(-1)?.key.data, "new");
  assert.equal(result.filter((entry) => entry.key.data === "0").length, 1);
});

test("binary and text keys have distinct tab identities", () => {
  const binary: RedisKeyRef = { key: { encoding: "base64", data: "/wA=" }, type: "unsupported" };
  assert.notEqual(redisTabId(binary), redisTabId(key("/wA=")));
  assert.equal(redisKeyLabel(binary), "base64:/wA=");
  assert.equal(redisKeyLabel(key("")), "(empty key)");
});
