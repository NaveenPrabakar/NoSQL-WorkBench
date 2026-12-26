# Redis contracts

[NoSQL Studio home](../../README.md) · [Shared architecture](../README.md)

## Scope

The Redis contract targets standalone Redis. Cluster topology and module-specific types are outside its scope. Connection profiles, database selection and key browsing are available. Value editing is planned for later tickets.

## Connection profiles

Open **Connections**, select **Redis**, and enter a host, port and database number. Alternatively, enter a `redis://` or `rediss://` URI. The selected database number overrides the URI path.

Use **Test connection** to check the profile without replacing the active connection. **Connect** opens the profile in the workbench. Saved profiles can be edited, duplicated, imported and exported using the Connections dialog.

## Browse keys

In **Object Explorer**, select a listed database or enter a database number and choose **Go**. The list includes nonempty databases reported by Redis and the currently selected database. If database listing is unavailable, selection by number remains available.

Enter a Redis glob pattern and choose **Find** to filter on the server. Use **Load more** to continue the cursor or refresh to start again. The browser displays up to 1,000 distinct keys per search. Open a key to see its type, size, remaining expiration and read-only value. Binary data is shown in base64.

## Inspect values

Strings are read in byte chunks, lists by offset, hashes and sets by scan cursor, sorted sets by member and score, and streams by entry ID. Use **Next** and **Previous** to navigate. Scan order may change as data changes. Redis scan counts are hints, so overflow pages are temporarily retained. Refresh the key if a page expires or its type changes. Value editing and expiration changes remain planned.

## Model

- `RedisConnectionOptions` specifies the logical database number and standalone topology. URI-based connections use the shared connection configuration.
- `RedisValue` distinguishes strings, hashes, lists, sets, sorted sets, and streams. `RedisBytes` represents UTF-8 or base64 data.
- Scan pages carry Redis cursors. Stream reads carry entry IDs. Expiration is expressed in milliseconds, with separate persistent and keep-existing states.
- Versioned transfer records retain the key, value type and expiration information.

## Adapter boundary

`RedisKeyspace` provides cursor-based key discovery, read-only value paging and database selection. Discovery preserves binary keys, reports unsupported key types, and omits keys that expire during discovery. Redis may return duplicate keys or empty pages before the cursor reaches `0`.

`RedisOperations` defines inspection, writes, expiration, stream access and transfer. These operations remain planned for subsequent tickets. `RedisDatabaseAdapter` supplies explicit failures for table, PartiQL, vector and managed recovery operations. The Studio service registers `packages/redis-adapter` for connections and discovery.

`getEngineCapabilities` describes the contract for each engine. These descriptors are independent of runtime adapter registration. Use `requireEngineCapability` or `requireRedisOperations` when selecting an engine-specific operation.
