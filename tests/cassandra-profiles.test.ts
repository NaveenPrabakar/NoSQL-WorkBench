import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CassandraConnectionConfig } from "@nosql-studio/shared-types";
import { configureConnectionStore, listSaved, passphraseBox, withStoredSecrets } from "../apps/desktop/core/connections";
import { studioService } from "../apps/desktop/core/service";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nosql-cassandra-profile-"));
const file = path.join(dir, "connections.json");
const password = "test-only-cassandra-password";

try {
  configureConnectionStore({ file, box: passphraseBox("test-only-passphrase") });
  const profile: CassandraConnectionConfig = {
    id: "cassandra-profile",
    name: "Cassandra integration",
    engine: "cassandra",
    region: "cassandra",
    auth: "usernamePassword",
    cassandra: {
      contactPoints: ["node1.example.test", "node2.example.test"],
      localDataCenter: "datacenter1",
      keyspace: "app",
    },
    cassandraCredentials: { username: "profile-user", password },
    port: 9042,
    tlsEnabled: true,
    environment: "development",
    readOnly: true,
    allowSchemaChanges: false,
  };

  const saved = await studioService.saveConnection(profile);
  assert.ok(saved.ok, saved.ok ? "" : saved.error);
  const onDisk = fs.readFileSync(file, "utf8");
  assert.equal(onDisk.includes(password), false, "Cassandra password must not be stored in plaintext");
  assert.equal(onDisk.includes("profile-user"), false, "Cassandra username must not be stored in plaintext");
  assert.equal(saved.data.connections[0].hasSecret, true);
  assert.deepEqual(saved.data.connections[0].cassandra, profile.cassandra);
  assert.equal("cassandraCredentials" in saved.data.connections[0], false);

  const restored = withStoredSecrets({ ...profile, cassandraCredentials: undefined });
  assert.deepEqual(restored.cassandraCredentials, profile.cassandraCredentials);
  const edited = await studioService.saveConnection({ ...profile, name: "Edited Cassandra", cassandraCredentials: undefined });
  assert.ok(edited.ok, edited.ok ? "" : edited.error);
  assert.deepEqual(
    withStoredSecrets({ ...profile, name: "Edited Cassandra", cassandraCredentials: undefined }).cassandraCredentials,
    profile.cassandraCredentials,
  );

  const invalid = await studioService.saveConnection({
    ...profile,
    id: "invalid-profile",
    cassandra: { ...profile.cassandra, contactPoints: [] },
  });
  assert.equal(invalid.ok, false, "Cassandra profiles require at least one contact point");

  const missingCredentials = await studioService.testConnection({
    ...profile,
    id: "missing-cassandra-credentials",
    cassandraCredentials: undefined,
  });
  assert.equal(missingCredentials.ok, false);
  if (!missingCredentials.ok) assert.match(missingCredentials.error, /username and password/);

  const noSecretFile = path.join(dir, "without-secret-storage.json");
  configureConnectionStore({ file: noSecretFile, box: passphraseBox() });
  const noSecretStore = await studioService.saveConnection({ ...profile, id: "no-secret-store" });
  assert.equal(noSecretStore.ok, false, "saving Cassandra credentials requires secure storage");
  assert.equal(fs.existsSync(noSecretFile), false);
  assert.equal(listSaved().length, 0);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
