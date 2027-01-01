import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ConnectionConfig, SavedConnection, SavedSshTunnel } from "@nosql-studio/shared-types";

/** Encrypts the access keys at rest. Electron backs it with the OS keychain, the web server with a passphrase. */
export interface SecretBox { readonly available: boolean; encrypt(plain: string): string; decrypt(cipher: string): string }

type SecretFields = "accessKeyId" | "secretAccessKey" | "sessionToken" | "connectionString" | "cassandraCredentials";
type ConnectionSecrets = {
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  connectionString?: string;
  cassandraCredentials?: ConnectionConfig["cassandraCredentials"];
};
type StoredConnection = Omit<ConnectionConfig, SecretFields | "ssh" | "allowProductionWrites"> & {
  ssh?: SavedSshTunnel; secrets?: string; hasAccessKeySecret?: boolean;
};

const noBox: SecretBox = { available: false, encrypt: () => { throw new Error("No secret storage"); }, decrypt: () => { throw new Error("No secret storage"); } };
let file = "";
let box: SecretBox = noBox;

export const configureConnectionStore = (o: { file: string; box: SecretBox }) => { file = o.file; box = o.box; };
export const canStoreSecrets = () => box.available;

/** AES-256-GCM with a key derived from a passphrase. Without a passphrase, keys are simply not stored. */
export function passphraseBox(passphrase?: string): SecretBox {
  if (!passphrase) return noBox;
  const key = crypto.scryptSync(passphrase, "nosql-studio.v1", 32);
  return {
    available: true,
    encrypt(plain) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
    },
    decrypt(cipher) {
      const raw = Buffer.from(cipher, "base64");
      const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
  };
}

const read = (): StoredConnection[] => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")).connections ?? []; } catch { return []; }
};
const write = (connections: StoredConnection[]) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, connections }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
};

const toSaved = (r: StoredConnection): SavedConnection => ({
  id: r.id, name: r.name, engine: r.engine, region: r.region, auth: r.auth,
  database: r.database, host: r.host, port: r.port, tlsEnabled: r.tlsEnabled, redis: r.redis, cassandra: r.cassandra,
  profile: r.profile, endpoint: r.endpoint, environment: r.environment ?? "development", tlsCaCertificate: r.tlsCaCertificate,
  ssh: r.ssh, readOnly: r.readOnly ?? true, allowSchemaChanges: r.allowSchemaChanges ?? false, hasSecret: !!r.secrets,
  hasAccessKeySecret: r.hasAccessKeySecret ?? (r.auth === "keys" && !!r.secrets),
});

export const listSaved = (): SavedConnection[] => read().map(toSaved);

/** If the UI sent a saved connection without keys, fill them in from storage. */
export function withStoredSecrets(c: ConnectionConfig): ConnectionConfig {
  if (!c.id) return c;
  const stored = read().find((r) => r.id === c.id);
  if (!stored?.secrets || stored.engine !== c.engine) return c;
  try {
    const secrets = JSON.parse(box.decrypt(stored.secrets)) as ConnectionSecrets;
    return {
      ...c,
      ...((c.engine === "mongodb" || c.engine === "redis") && !c.connectionString && secrets.connectionString ? { connectionString: secrets.connectionString } : {}),
      ...(c.engine === "cassandra" && c.auth === "usernamePassword" && !c.cassandraCredentials && secrets.cassandraCredentials ? { cassandraCredentials: secrets.cassandraCredentials } : {}),
      ...(c.auth === "keys" && !c.accessKeyId ? {
        accessKeyId: secrets.accessKeyId, secretAccessKey: secrets.secretAccessKey, sessionToken: secrets.sessionToken,
      } : {}),
    };
  } catch { return c; }
}

export function saveConnection(c: ConnectionConfig): void {
  const list = read();
  const prev = list.find((r) => r.id === c.id);
  const { accessKeyId, secretAccessKey, sessionToken, connectionString, cassandraCredentials, ssh, allowProductionWrites: _sessionUnlock, ...rest } = c;
  const previous = prev?.engine === c.engine && prev.secrets && box.available ? JSON.parse(box.decrypt(prev.secrets)) as ConnectionSecrets : undefined;
  const secrets: ConnectionSecrets = { ...(previous ?? {}) };

  if (c.engine === "mongodb" || c.engine === "redis") {
    delete secrets.accessKeyId; delete secrets.secretAccessKey; delete secrets.sessionToken;
    delete secrets.cassandraCredentials;
    if (connectionString) secrets.connectionString = connectionString;
  } else if (c.engine === "cassandra") {
    delete secrets.connectionString;
    delete secrets.accessKeyId; delete secrets.secretAccessKey; delete secrets.sessionToken;
    if (c.auth !== "usernamePassword") delete secrets.cassandraCredentials;
    else if (cassandraCredentials?.username && cassandraCredentials.password) secrets.cassandraCredentials = cassandraCredentials;
  } else {
    delete secrets.connectionString;
    delete secrets.cassandraCredentials;
    if (c.auth !== "keys") {
      delete secrets.accessKeyId; delete secrets.secretAccessKey; delete secrets.sessionToken;
    } else if (accessKeyId && secretAccessKey) {
      secrets.accessKeyId = accessKeyId;
      secrets.secretAccessKey = secretAccessKey;
      if (sessionToken) secrets.sessionToken = sessionToken; else delete secrets.sessionToken;
    }
  }

  let encrypted = prev?.engine === c.engine && prev.secrets && !box.available ? prev.secrets : undefined;
  if (box.available && Object.keys(secrets).length) encrypted = box.encrypt(JSON.stringify(secrets));
  if (box.available && !Object.keys(secrets).length) encrypted = undefined;
  const storedSsh = ssh;
  const rec: StoredConnection = {
    ...rest, ...(storedSsh ? { ssh: storedSsh } : {}),
    ...(encrypted ? { secrets: encrypted } : {}),
    hasAccessKeySecret: rest.auth === "keys" && (box.available ? !!secrets.accessKeyId && !!secrets.secretAccessKey : !!prev?.hasAccessKeySecret),
  };
  write(prev ? list.map((r) => (r.id === c.id ? rec : r)) : [...list, rec]);
}

export function duplicateSaved(id: string, newId: string, name: string): void {
  const list = read();
  const source = list.find((r) => r.id === id);
  if (!source) throw new Error("Saved connection not found.");
  if (list.some((r) => r.id === newId)) throw new Error("A connection with that ID already exists.");
  write([...list, { ...source, id: newId, name }]);
}

export const deleteSaved = (id: string) => write(read().filter((r) => r.id !== id));
