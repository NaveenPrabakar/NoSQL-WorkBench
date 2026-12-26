import type { RedisBytes } from "@nosql-studio/shared-types";

export const redisBytes = (value: Buffer): RedisBytes => {
  const text = value.toString("utf8");
  return Buffer.from(text, "utf8").equals(value)
    ? { encoding: "utf8", data: text } : { encoding: "base64", data: value.toString("base64") };
};
export const redisBuffer = (value: RedisBytes): Buffer => Buffer.from(value.data, value.encoding);
