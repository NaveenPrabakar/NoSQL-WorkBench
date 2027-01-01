# Apache Cassandra roadmap

[NoSQL Studio home](../../README.md) · [Shared architecture](../README.md) · [GitHub project](https://github.com/users/NaveenPrabakar/projects/6) · [Epic](https://github.com/NaveenPrabakar/NoSQL-WorkBench/issues/75)

Cassandra support is in development. Shared contracts now define connection coordinates, keyspace and table discovery, ordered partition and clustering key metadata, and paged CQL `SELECT` requests. No Cassandra adapter or runtime connection is available yet.

## Proposed workflow

```mermaid
flowchart LR
    UI[Workbench] -.-> Service[Studio service]
    Service -.-> Adapter[Planned Cassandra adapter]
    Adapter -.-> Cluster[(Cassandra cluster)]
```

## Delivery phases

- **Foundation** · Engine contracts, connection profiles, driver lifecycle and keyspace discovery.
- **Core UX** · Keyspace and table browsing, partition-aware CQL row exploration and validated row editing.
- **Advanced workflows** · Schema and index visibility, consistency controls, bounded import and export.
- **Quality & release** · Pinned integration tests, desktop and Docker configuration, and documentation.

## Design considerations

Cassandra organizes data around partition and clustering keys. Planned workflows should expose complete primary keys, supported consistency levels and paging state, and explain query and version limitations. Schema changes and writes will require explicit confirmation and respect read-only mode.

The contracts intentionally keep Cassandra operations separate from DynamoDB tables and PartiQL. Adapter operations that are not declared as Cassandra capabilities must fail explicitly rather than being treated as equivalent SQL or document operations.

Connection profiles support contact points, a local data center, an optional keyspace and TLS settings. Username/password credentials are encrypted by the configured secret store and are excluded from profile exports. Live connection tests require the Cassandra adapter lifecycle.

See the project board for individual acceptance criteria and delivery status.
