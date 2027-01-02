Run the unit tests with `npm test`. The runner bundles each TypeScript test with esbuild and executes it in a
separate Node process. Unit tests use fake DynamoDB adapters/clients and do not require AWS credentials.

- `mock-dynamodb.mjs` and `mock-dynamodb-items.mjs` provide local DynamoDB-protocol fakes for browser tests.
- `e2e_schema.py` and `e2e_oplog.py` drive the app in Playwright against those mocks. GitHub Actions builds the web app,
  starts the mock and app servers, and runs both browser suites on every push and pull request.

- `e2e_cassandra.py` browses schema and rows of the pinned Cassandra service through the web app. It needs the built web server on port 3997; see the CI workflow.

For MongoDB integration tests, start the pinned local service and run the suite from the repository root.

```powershell
docker compose -f tests/mongodb.compose.yml up -d --wait
npm run test:mongodb
docker compose -f tests/mongodb.compose.yml down
```

The suite uses a temporary database. See the [MongoDB guide](../Architecture/MongoDB/README.md) for configuration and supported workflows.

For Redis integration tests, start the pinned, ephemeral service and run the suite. It uses unique key prefixes and removes only keys it created.

```powershell
docker compose -p nosql-studio-redis-test --profile redis up -d --wait redis
npm run test:redis
docker compose -p nosql-studio-redis-test --profile redis down
```

The Redis service listens on `127.0.0.1:6380`. Set `REDIS_TEST_URI` to use another local Redis instance. The test runner rejects non-local addresses to avoid writing to a remote database. See the [Redis guide](../Architecture/Redis/README.md) for the supported connection and workflow details.
