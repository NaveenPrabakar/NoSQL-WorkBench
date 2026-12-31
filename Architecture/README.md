# NoSQL Studio architecture

[NoSQL Studio home](../README.md)

## Database guides

- [DynamoDB architecture and guide](./DynamoDB/README.md)
- [MongoDB architecture and guide](./MongoDB/README.md)
- [Redis architecture and guide](./Redis/README.md)
- [Cassandra planned architecture and roadmap](./Cassandra/README.md)

## Shared runtime

```mermaid
flowchart LR
    UI[React workbench] --> IPC[Electron preload and main]
    UI --> HTTP[Express web API]
    IPC --> Service[Studio service]
    HTTP --> Service
    Service --> Core[DatabaseAdapter registry]
    Core --> Dynamo[DynamoDB adapter]
    Core --> Mongo[MongoDB adapter]
    Core --> Redis[Redis adapter]
    Dynamo --> D[(DynamoDB)]
    Mongo --> M[(MongoDB)]
    Redis --> R[(Redis)]
    Service --> Store[(Application data)]
```

The desktop and web runtimes share the service and database adapters. The service selects the registered adapter for the active connection. Engine-specific operations are exposed through the shared interface where needed.

## Repository map

| Location | Responsibility |
|---|---|
| `apps/desktop/src` | React workbench |
| `apps/desktop/electron` | Electron main process and preload |
| `apps/desktop/server` | Web server and API |
| `apps/desktop/core` | Shared application services and transfers |
| `packages/database-core` | Adapter interface and registry |
| `packages/shared-types` | Shared data contracts |
| `packages/dynamodb-adapter` | DynamoDB implementation |
| `packages/mongodb-adapter` | MongoDB implementation |
| `packages/redis-adapter` | Redis implementation |

## Deployment diagrams

- [System diagram](./system-architecture.svg) · DynamoDB-focused illustration
- [Docker deployment](./docker-deployment.svg)
- [Web authentication flow](./web-auth-flow.svg)

The database guides contain Mermaid diagrams for each engine’s workflows.
