# Apache Cassandra roadmap

[NoSQL Studio home](../../README.md) · [Shared architecture](../README.md) · [GitHub project](https://github.com/users/NaveenPrabakar/projects/6) · [Epic](https://github.com/NaveenPrabakar/NoSQL-WorkBench/issues/75)

Cassandra support is in development. The workbench connects to a cluster, browses keyspaces and tables, and shows each table's columns with ordered partition and clustering keys. Row browsing, CQL queries and writes are not available yet.

## Workflow

```mermaid
flowchart LR
    UI[Workbench] --> Service[Studio service]
    Service --> Adapter[Cassandra adapter]
    Adapter --> Cluster[(Cassandra cluster)]
```

## Browsing

- Object Explorer lists keyspaces and loads a keyspace's tables when it is opened. The profile's keyspace starts open.
- System keyspaces are hidden until **Show system keyspaces** is checked.
- Select a table to see its primary key, column types and clustering order. Use the refresh buttons after schema changes.

## Delivery phases

- **Foundation** · Engine contracts, connection profiles, driver lifecycle and keyspace discovery.
- **Core UX** · Keyspace and table browsing, partition-aware CQL row exploration and validated row editing.
- **Advanced workflows** · Schema and index visibility, consistency controls, bounded import and export.
- **Quality & release** · Pinned integration tests, desktop and Docker configuration, and documentation.

## Design considerations

Cassandra organizes data around partition and clustering keys. Planned workflows should expose complete primary keys, supported consistency levels and paging state, and explain query and version limitations. Schema changes and writes will require explicit confirmation and respect read-only mode.

The contracts intentionally keep Cassandra operations separate from DynamoDB tables and PartiQL. Adapter operations that are not declared as Cassandra capabilities must fail explicitly rather than being treated as equivalent SQL or document operations.

Connection profiles support contact points, a local data center, an optional keyspace and TLS settings. Username/password credentials are encrypted by the configured secret store and are excluded from profile exports.

## Connections

- The local data center must match the cluster. A configured keyspace must exist, and names are case-sensitive.
- TLS always verifies the server certificate, so certificates must match the node addresses the driver connects to, including discovered nodes.
- SSH tunnels are not supported because the driver connects directly to each node.
- The pinned test service is Apache Cassandra 5.0.9 without authentication or TLS.

See the project board for individual acceptance criteria and delivery status.
