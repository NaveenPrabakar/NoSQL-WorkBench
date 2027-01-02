# NoSQL Studio

<p align="center">
  <img src="./Images/logo.png" alt="NoSQL Studio logo" width="520">
</p>

A desktop and Docker workbench for exploring and managing NoSQL databases.

```mermaid
flowchart LR
    UI[React workbench] --> Runtime[Electron IPC or web API]
    Runtime --> Core[Database core and service]
    Core --> Dynamo[DynamoDB adapter]
    Core --> Mongo[MongoDB adapter]
    Core --> Redis[Redis adapter]
    Dynamo --> D[(DynamoDB)]
    Mongo --> M[(MongoDB)]
    Redis --> R[(Redis)]
```

## Supported databases

| Database | Capabilities | Documentation |
|---|---|---|
| DynamoDB | Tables, items, PartiQL, indexes, backups and recovery | [DynamoDB architecture and guide](./Architecture/DynamoDB/README.md) |
| MongoDB | Databases, collections, documents, JSON filters, aggregation and indexes | [MongoDB architecture and guide](./Architecture/MongoDB/README.md) |
| Redis | Key browsing, typed values, expiration, Streams inspection and keyspace import/export | [Redis architecture and guide](./Architecture/Redis/README.md) |
| Apache Cassandra | Connection lifecycle and keyspace, table and schema discovery through the API; browsing UI not available yet | [Cassandra architecture](./Architecture/Cassandra/README.md) |

## Vision and roadmap

NoSQL Studio aims to provide a unified workbench across NoSQL data models while preserving each engine’s native concepts and workflows.

| Data model | Examples | Direction |
|---|---|---|
| Document | MongoDB | Supported |
| Key-value | DynamoDB, Redis | Supported |
| Wide-column | Apache Cassandra | [In development](https://github.com/users/NaveenPrabakar/projects/6) |
| Graph | Neo4j, JanusGraph | Future direction |
| Vector | Qdrant, Milvus | Future direction |
| Time-series | InfluxDB | Future direction |
| Search and retrieval | OpenSearch | Future direction |

Models overlap. DynamoDB also supports document attributes, and several engines offer vector, graph or time-series features alongside their primary model. The roadmap describes desired coverage and does not imply that every listed engine or feature is implemented.

The [Cassandra roadmap](./Architecture/Cassandra/README.md) tracks remaining work.

For the shared runtime, adapter interface and repository structure, see [Architecture](./Architecture/README.md).

## Getting started

### Windows desktop

```powershell
npm install
npm run dev
```

Select **Connections**, choose a database engine, and enter the connection details. To build the Windows installer, run `npm run package:win -w @nosql-studio/desktop`. The installer is written to `release/`.

### Docker

```powershell
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000) and choose **Connections**. The web server runs the database adapters and stores application data in the `studio-data` volume.
For Redis, the web server opens the connection, so use an address reachable from the container (for example, `host.docker.internal` for a host service reachable through the host gateway, or the service name on a shared Compose network).
To start the optional local Redis service on that network, run `docker compose --profile redis up --build`; connect to host `redis` and port `6379` from the Studio UI.

### Redis

In **Connections**, select **Redis** and enter a host and port or a `redis://` / `rediss://` URI. Choose the logical database number separately; it takes precedence over a URI path. The supported topology is standalone Redis. Cluster and module-specific types are not supported.

## Cassandra integration tests

The integration suite uses a pinned Apache Cassandra 5.0.9 service, a separate Compose project and a uniquely named keyspace that is dropped after the run. It requires Docker Compose and Node.js 22 or newer.

```powershell
docker compose -p nosql-studio-cassandra-test --profile cassandra up -d --wait cassandra
npm run test:cassandra
docker compose -p nosql-studio-cassandra-test --profile cassandra down
```

The service listens on `127.0.0.1:9043` without authentication or TLS. Set `CASSANDRA_TEST_ADDRESS` to use another local instance.

## MongoDB integration tests

The integration suite uses an isolated, randomly named database and removes it after the run. It requires Docker Compose and Node.js 22 or newer.

```powershell
docker compose -f tests/mongodb.compose.yml up -d --wait
npm run test:mongodb
docker compose -f tests/mongodb.compose.yml down
```

The pinned test service listens on `127.0.0.1:27018`. Set `MONGODB_TEST_URI` to use another local MongoDB instance. The regular `npm test` suite does not require MongoDB.

## Redis integration tests

The integration suite uses a pinned, ephemeral Redis 7.4.2 service, a separate Compose project, unique key prefixes and no database-wide cleanup. It requires Docker Compose and Node.js 22 or newer.

```powershell
docker compose -p nosql-studio-redis-test --profile redis up -d --wait redis
npm run test:redis
docker compose -p nosql-studio-redis-test --profile redis down
```

The service listens on `127.0.0.1:6380`. Set `REDIS_TEST_URI` to use another local Redis instance. The regular `npm test` suite does not require Redis.

## Development

```powershell
npm run typecheck
npm test
npm run build -w @nosql-studio/desktop
```

See [test documentation](./tests/README.md) for browser and unit test details. Database-specific workflows, diagrams, and feature notes are in the guides above. The [DynamoDB guide](./Architecture/DynamoDB/README.md) also contains the Docker configuration reference.
