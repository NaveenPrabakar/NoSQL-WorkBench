# Redis contracts

[NoSQL Studio home](../../README.md) · [Shared architecture](../README.md)

## Scope

The Redis contract targets standalone Redis. Cluster topology and module-specific types are outside its scope. Connection profiles, database selection, key browsing, type-aware editing, expiration management, stream inspection, and JSON/JSONL keyspace transfers are supported.

## Connection profiles

Open **Connections**, select **Redis**, and enter a host, port and database number. Alternatively, enter a `redis://` or `rediss://` URI. The selected database number overrides the URI path.

Use **Test connection** to check the profile without replacing the active connection. **Connect** opens the profile in the workbench. Saved profiles can be edited, duplicated, imported and exported using the Connections dialog.

The desktop connects directly to Redis. In Docker/browser mode, the web server connects, so the address must resolve from the Studio container. Use `host.docker.internal` for a Redis service reachable through the Docker host gateway, or the Redis service name when both containers share a Compose network. Configure TLS with a `rediss://` URI.

## Browse keys

In **Object Explorer**, select a listed database or enter a database number and choose **Go**. The list includes nonempty databases reported by Redis and the currently selected database. If database listing is unavailable, selection by number remains available.

Enter a Redis glob pattern and choose **Find** to filter on the server. Use **Load more** to continue the cursor or refresh to start again. The browser displays up to 1,000 distinct keys per search. Open a key to see its type, size, remaining expiration and read-only value. Binary data is shown in base64.

## Inspect values

Strings are read in byte chunks, lists by offset, hashes and sets by scan cursor, sorted sets by member and score, and streams by entry ID. Use **Next** and **Previous** to navigate. Scan order may change as data changes. Redis scan counts are hints, so overflow pages are temporarily retained. Refresh the key if a page expires or its type changes. Expiration can be set, updated or removed on writable connections.

## Edit keys

Turn off **Read-only** on the connection to create keys in Object Explorer or edit and delete an open key. The JSON editor accepts UTF-8 and base64 byte objects. Replacement preserves the current expiration and checks that the value has not changed since opening. Delete requires confirmation. Streams can be created with one entry and deleted as a whole; existing entries cannot be replaced in this editor. Values larger than 1 MiB or 5,000 entries are outside the editor limit. Redis scripting support is required. Changes are recorded in operation history without restore data.

## Manage expiration

Open a key to view its live remaining TTL or persistent state. On a writable connection, enter a positive duration in milliseconds, seconds, minutes, hours or days and confirm **Set expiration**. Use **Remove expiration** to make the key persistent. The view refreshes after changes, failures and estimated expiration. Missing keys are reported without recreating them. Changes are recorded in operation history.

## Inspect streams

Open a stream key to use the read-only Stream inspector. Enter optional inclusive start and end IDs in full milliseconds-sequence form and choose **Read range**. Entries and pending records load in pages of 100, with a display limit of 1,000 each. Select a consumer group to view pending IDs, consumers, idle times and delivery counts. Group metadata may be unavailable on older servers or when the connection lacks the relevant commands. The inspector uses XRANGE, XINFO GROUPS and XPENDING. Exclusive continuation IDs require Redis 6.2 or later.

## Import and export

Use **Export** in Object Explorer to write JSON or JSON Lines for keys matching the current pattern. Set a limit of up to 100,000 keys. The job reports failed keys and can be cancelled. A record is limited to 1 MiB and 5,000 collection entries. Keys that change during stream export or cannot be represented are skipped with a reported failure.

Use **Import** on a writable connection to preview and validate records. Existing keys are skipped. Binary values use base64, and expiration durations start when each key is imported. Stream entry IDs are preserved, but consumer groups, pending entries and other stream metadata are not transferred. Empty streams and infinite sorted-set scores cannot be transferred.

Records use the versioned shape `{"version":1,"snapshot":{"key":{"encoding":"utf8","data":"example"},"value":{"type":"string","value":{"encoding":"utf8","data":"hello"}},"expiration":{"kind":"persistent"}}}`. JSON files contain an array of records. JSON Lines files contain one record per line. Redis scripting support is required for import and snapshot export.

Run the Redis integration suite against the pinned local service with `docker compose -p nosql-studio-redis-test --profile redis up -d --wait redis`, then `npm run test:redis`, and finish with `docker compose -p nosql-studio-redis-test --profile redis down`. It listens on `127.0.0.1:6380`; `REDIS_TEST_URI` may select another local instance. CI runs this suite along with the unit tests and desktop and web builds.

## Model

- `RedisConnectionOptions` specifies the logical database number and standalone topology. URI-based connections use the shared connection configuration.
- `RedisValue` distinguishes strings, hashes, lists, sets, sorted sets, and streams. `RedisBytes` represents UTF-8 or base64 data.
- Scan pages carry Redis cursors. Stream reads carry entry IDs. Expiration is expressed in milliseconds, with separate persistent and keep-existing states.
- Versioned transfer records retain the key, value type and expiration information.

## Adapter boundary

`RedisKeyspace` provides cursor-based key discovery, value paging, database selection, type-aware edits, expiration management, stream inspection, and transfer operations. Discovery preserves binary keys, reports unsupported key types, and omits keys that expire during discovery. Redis may return duplicate keys or empty pages before the cursor reaches `0`.

`RedisDatabaseAdapter` supplies explicit failures for table, PartiQL, vector and managed recovery operations. The Studio service registers `packages/redis-adapter` for desktop and web connections. The Redis client is a dependency of that adapter and is included in the Electron and web-server bundles.

`getEngineCapabilities` describes the contract for each engine. These descriptors are independent of runtime adapter registration. Use `requireEngineCapability` or `requireRedisKeyspace` when selecting a supported engine-specific operation.
