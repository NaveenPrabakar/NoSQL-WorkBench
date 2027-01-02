import { useEffect, useRef, useState } from "react";
import { Server, Plus, Trash2, Lock, Unlock, Copy, Download, Upload } from "lucide-react";
import type { AuthMethod, ConnectionConfig, Engine, Environment, PortableConnection, PortableConnections, SavedConnection, SavedSshTunnel } from "@nosql-studio/shared-types";
import { useApp } from "../../stores/app";
import { studio } from "../../lib/studio";

const REGIONS = ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "eu-west-1", "eu-central-1", "ap-southeast-1", "ap-northeast-1"];
const DYNAMODB_AUTH_METHODS: AuthMethod[] = ["default", "profile", "keys", "local", "uri"];
const ENGINES: [Engine, string, string][] = [["dynamodb", "DynamoDB", "AWS or local"], ["mongodb", "MongoDB", "URI or host"], ["redis", "Redis", "Standalone"], ["cassandra", "Cassandra", "CQL cluster"]];
const AUTH_LABEL: Record<AuthMethod, string> = {
  default: "Default AWS credentials", profile: "AWS profile", keys: "Access keys", local: "DynamoDB Local",
  uri: "Database URI", none: "No authentication", usernamePassword: "Username and password",
};

const blank = () => ({
  id: crypto.randomUUID() as string, name: "AWS Development", engine: "dynamodb" as Engine, connectionString: "", database: "", redisDatabase: "0", host: "", port: 27017, tlsEnabled: true, region: "us-east-1", auth: "default" as AuthMethod,
  cassandraContactPoints: "127.0.0.1", cassandraLocalDataCenter: "datacenter1", cassandraKeyspace: "", cassandraUsername: "", cassandraPassword: "",
  profile: "default", accessKeyId: "", secretAccessKey: "", sessionToken: "", endpoint: "",
  environment: "development" as Environment, tlsCaCertificate: "", allowProductionWrites: false,
  sshEnabled: false, sshHost: "", sshPort: 22, sshUsername: "", sshTargetHost: "127.0.0.1",
  sshTargetPort: 8000, sshHostFingerprint: "", sshAuth: "agent" as "agent" | "identityFile",
  sshIdentityFile: "", sshTls: false, sshTlsServerName: "",
  readOnly: true, allowSchemaChanges: false,
});
type Form = ReturnType<typeof blank>;
const fromSaved = (c: SavedConnection): Form => ({
  ...blank(), id: c.id, name: c.name, engine: c.engine, database: c.database ?? "", redisDatabase: String(c.redis?.database ?? 0), host: c.host ?? "", port: c.port ?? (c.engine === "redis" ? 6379 : c.engine === "cassandra" ? 9042 : 27017), tlsEnabled: c.tlsEnabled ?? c.engine !== "cassandra", region: c.region, auth: c.auth, profile: c.profile ?? "default",
  cassandraContactPoints: c.cassandra?.contactPoints.join(", ") ?? "127.0.0.1",
  cassandraLocalDataCenter: c.cassandra?.localDataCenter ?? "datacenter1",
  cassandraKeyspace: c.cassandra?.keyspace ?? "",
  endpoint: c.endpoint ?? "", environment: c.environment, tlsCaCertificate: c.tlsCaCertificate ?? "",
  sshEnabled: !!c.ssh, sshHost: c.ssh?.host ?? "", sshPort: c.ssh?.port ?? 22,
  sshUsername: c.ssh?.username ?? "", sshTargetHost: c.ssh?.targetHost ?? "127.0.0.1",
  sshTargetPort: c.ssh?.targetPort ?? 8000, sshHostFingerprint: c.ssh?.hostFingerprint ?? "",
  sshAuth: c.ssh?.auth ?? "agent", sshIdentityFile: c.ssh?.identityFile ?? "", sshTls: c.ssh?.tls ?? false,
  sshTlsServerName: c.ssh?.tlsServerName ?? "", readOnly: c.readOnly,
  allowSchemaChanges: c.allowSchemaChanges,
});
const configFromSaved = (c: SavedConnection): ConnectionConfig => ({
  id: c.id, name: c.name, engine: c.engine, region: c.region, auth: c.auth,
  database: c.database, host: c.host, port: c.port, tlsEnabled: c.tlsEnabled, redis: c.redis, cassandra: c.cassandra,
  profile: c.profile, endpoint: c.endpoint, environment: c.environment, tlsCaCertificate: c.tlsCaCertificate,
  ssh: c.ssh, readOnly: c.readOnly, allowSchemaChanges: c.allowSchemaChanges,
});

const portableSsh = (ssh: SavedSshTunnel): SavedSshTunnel => ({
  host: ssh.host, port: ssh.port, username: ssh.username, targetHost: ssh.targetHost,
  targetPort: ssh.targetPort, hostFingerprint: ssh.hostFingerprint, auth: ssh.auth, identityFile: ssh.identityFile,
  tls: ssh.tls, tlsServerName: ssh.tlsServerName,
});

function parsePortableConnections(value: unknown): PortableConnections {
  if (!value || typeof value !== "object") throw new Error("The file must contain a NoSQL Studio connections export.");
  const document = value as Record<string, unknown>;
  if (document.version !== 1 || !Array.isArray(document.connections)) throw new Error("Unsupported connections file format or version.");
  const connections = document.connections.map((value, index): PortableConnection => {
    if (!value || typeof value !== "object") throw new Error(`Connection ${index + 1} is invalid.`);
    const c = value as Record<string, unknown>;
    if (typeof c.name !== "string" || !c.name.trim() || (c.engine !== "dynamodb" && c.engine !== "mongodb" && c.engine !== "redis" && c.engine !== "cassandra") || typeof c.region !== "string" || !c.region.trim()) {
      throw new Error(`Connection ${index + 1} needs a name, supported engine, and region.`);
    }
    const auth = c.auth;
    if (auth !== "default" && auth !== "profile" && auth !== "keys" && auth !== "local" && auth !== "uri" && auth !== "none" && auth !== "usernamePassword") throw new Error(`Connection ${index + 1} has an unsupported authentication method.`);
    if ((c.engine === "mongodb" || c.engine === "redis") !== (auth === "uri")) throw new Error(`Connection ${index + 1} has an authentication method that does not match its engine.`);
    if ((c.engine === "cassandra") !== (auth === "none" || auth === "usernamePassword")) throw new Error(`Connection ${index + 1} has an authentication method that does not match its engine.`);
    const redis = c.redis as Record<string, unknown> | undefined;
    if (c.engine === "redis" && (!redis || redis.topology !== "standalone" || typeof redis.database !== "number" || !Number.isSafeInteger(redis.database) || redis.database < 0 || redis.database > 2147483647)) {
      throw new Error(`Connection ${index + 1} has an invalid Redis database.`);
    }
    const cassandra = c.cassandra as Record<string, unknown> | undefined;
    if (c.engine === "cassandra" && (
      !cassandra || !Array.isArray(cassandra.contactPoints) || !cassandra.contactPoints.length ||
      cassandra.contactPoints.length > 64 || !cassandra.contactPoints.every((point) => typeof point === "string" && !!point.trim()) ||
      typeof cassandra.localDataCenter !== "string" || !cassandra.localDataCenter.trim() ||
      (cassandra.keyspace !== undefined && typeof cassandra.keyspace !== "string")
    )) {
      throw new Error(`Connection ${index + 1} has invalid Cassandra contact points, data center, or keyspace.`);
    }
    if (typeof c.readOnly !== "boolean" || typeof c.allowSchemaChanges !== "boolean") throw new Error(`Connection ${index + 1} has invalid access settings.`);
    if (c.profile !== undefined && typeof c.profile !== "string") throw new Error(`Connection ${index + 1} has an invalid profile.`);
    if (c.endpoint !== undefined && typeof c.endpoint !== "string") throw new Error(`Connection ${index + 1} has an invalid endpoint.`);
    const environment = c.environment ?? "development";
    if (environment !== "development" && environment !== "staging" && environment !== "production") throw new Error(`Connection ${index + 1} has an invalid environment.`);
    if (c.tlsCaCertificate !== undefined && typeof c.tlsCaCertificate !== "string") throw new Error(`Connection ${index + 1} has an invalid TLS certificate.`);
    let ssh: SavedSshTunnel | undefined;
    if (c.ssh !== undefined) {
      if (!c.ssh || typeof c.ssh !== "object") throw new Error(`Connection ${index + 1} has an invalid SSH tunnel.`);
      const tunnel = c.ssh as Record<string, unknown>;
      if (
        typeof tunnel.host !== "string" || typeof tunnel.port !== "number" ||
        typeof tunnel.username !== "string" || typeof tunnel.targetHost !== "string" ||
        typeof tunnel.targetPort !== "number" || typeof tunnel.hostFingerprint !== "string" ||
        (tunnel.auth !== "agent" && tunnel.auth !== "identityFile")
      ) throw new Error(`Connection ${index + 1} has incomplete SSH tunnel settings.`);
      if (tunnel.identityFile !== undefined && typeof tunnel.identityFile !== "string") throw new Error(`Connection ${index + 1} has an invalid SSH identity file path.`);
      if (tunnel.tls !== undefined && typeof tunnel.tls !== "boolean") throw new Error(`Connection ${index + 1} has invalid SSH tunnel TLS settings.`);
      if (tunnel.tlsServerName !== undefined && typeof tunnel.tlsServerName !== "string") throw new Error(`Connection ${index + 1} has an invalid TLS server name.`);
      ssh = {
        host: tunnel.host,
        port: tunnel.port,
        username: tunnel.username,
        targetHost: tunnel.targetHost,
        targetPort: tunnel.targetPort,
        hostFingerprint: tunnel.hostFingerprint,
        auth: tunnel.auth,
        ...(typeof tunnel.identityFile === "string" ? { identityFile: tunnel.identityFile } : {}),
        ...(typeof tunnel.tls === "boolean" ? { tls: tunnel.tls } : {}),
        ...(typeof tunnel.tlsServerName === "string" ? { tlsServerName: tunnel.tlsServerName } : {}),
      };
    }
    return {
      name: c.name.trim(), engine: c.engine, region: c.region, auth, environment,
      ...(typeof c.database === "string" ? { database: c.database } : {}),
      ...(c.engine === "redis" && redis ? { redis: { database: redis.database as number, topology: "standalone" as const } } : {}),
      ...(c.engine === "cassandra" && cassandra ? { cassandra: {
        contactPoints: (cassandra.contactPoints as string[]).map((point) => point.trim()),
        localDataCenter: (cassandra.localDataCenter as string).trim(),
        ...(typeof cassandra.keyspace === "string" && cassandra.keyspace.trim() ? { keyspace: cassandra.keyspace.trim() } : {}),
      } } : {}),
      ...(typeof c.host === "string" ? { host: c.host } : {}),
      ...(typeof c.port === "number" ? { port: c.port } : {}),
      ...(typeof c.tlsEnabled === "boolean" ? { tlsEnabled: c.tlsEnabled } : {}),
      ...(typeof c.profile === "string" ? { profile: c.profile } : {}),
      ...(typeof c.endpoint === "string" ? { endpoint: c.endpoint } : {}),
      ...(typeof c.tlsCaCertificate === "string" ? { tlsCaCertificate: c.tlsCaCertificate } : {}),
      ...(ssh ? { ssh } : {}),
      readOnly: c.readOnly, allowSchemaChanges: c.allowSchemaChanges,
    };
  });
  return { version: 1, connections };
}

export function ConnectionDialog() {
  const { connect, saveConn, duplicateConn, removeSaved, setShowConnect, connection, saved, canStoreSecrets } = useApp();
  const [f, setF] = useState<Form>(blank);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const existing = saved.find((c) => c.id === f.id);

  // Open the first saved connection once the list arrives.
  const [picked, setPicked] = useState(false);
  useEffect(() => { if (!picked && saved.length) { setF(fromSaved(saved[0])); setPicked(true); } }, [saved, picked]);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const pick = (c: SavedConnection) => { setF(fromSaved(c)); setError(null); setNotice(null); setPicked(true); };
  const chooseEngine = (engine: Engine) => {
    setF({ ...f, engine, auth: engine === "dynamodb" ? "default" : engine === "cassandra" ? "none" : "uri",
      region: engine === "dynamodb" ? "us-east-1" : engine,
      name: engine === "redis" ? "Redis Development" : engine === "mongodb" ? "MongoDB Development" : engine === "cassandra" ? "Cassandra Development" : "AWS Development",
      host: engine === "redis" ? "127.0.0.1" : "", port: engine === "redis" ? 6379 : engine === "cassandra" ? 9042 : 27017,
      tlsEnabled: engine === "cassandra" ? false : true,
      cassandraContactPoints: "127.0.0.1", cassandraLocalDataCenter: "datacenter1", cassandraKeyspace: "", cassandraUsername: "", cassandraPassword: "",
      connectionString: "", redisDatabase: "0", sshEnabled: false, tlsCaCertificate: "",
      sshTargetPort: engine === "mongodb" ? 27017 : 8000, allowSchemaChanges: false });
  };
  const toConfig = (): ConnectionConfig => ({
    id: f.id, name: f.name, engine: f.engine, region: f.region, auth: f.engine === "mongodb" || f.engine === "redis" ? "uri" : f.auth,
    ...(f.engine === "mongodb" ? { connectionString: f.connectionString || undefined, database: f.database || undefined, host: f.host || undefined, port: f.port, tlsEnabled: f.tlsEnabled } : {}),
    ...(f.engine === "redis" ? { connectionString: f.connectionString.trim() || undefined, host: f.host.trim() || undefined, port: f.port, redis: { database: f.redisDatabase.trim() ? Number(f.redisDatabase) : -1, topology: "standalone" as const } } : {}),
    ...(f.engine === "cassandra" ? {
      cassandra: {
        contactPoints: f.cassandraContactPoints.split(",").map((point) => point.trim()).filter(Boolean),
        localDataCenter: f.cassandraLocalDataCenter.trim(),
        ...(f.cassandraKeyspace.trim() ? { keyspace: f.cassandraKeyspace.trim() } : {}),
      },
      ...(f.auth === "usernamePassword" && (f.cassandraUsername || f.cassandraPassword) ? {
        cassandraCredentials: { username: f.cassandraUsername.trim(), password: f.cassandraPassword },
      } : {}),
      port: f.port, tlsEnabled: f.tlsEnabled,
    } : {}),
    profile: f.profile, accessKeyId: f.accessKeyId, secretAccessKey: f.secretAccessKey,
    sessionToken: f.sessionToken, endpoint: f.sshEnabled ? undefined : f.endpoint, environment: f.environment,
    tlsCaCertificate: f.tlsCaCertificate || undefined, allowProductionWrites: f.allowProductionWrites,
    ssh: f.sshEnabled ? {
      host: f.sshHost, port: f.sshPort, username: f.sshUsername,
      targetHost: f.sshTargetHost, targetPort: f.sshTargetPort, hostFingerprint: f.sshHostFingerprint,
      auth: f.sshAuth, identityFile: f.sshAuth === "identityFile" ? f.sshIdentityFile || undefined : undefined,
      tls: f.sshTls, tlsServerName: f.sshTlsServerName || undefined,
    } : undefined,
    readOnly: f.readOnly, allowSchemaChanges: f.allowSchemaChanges,
  });

  const doConnect = async (form?: ConnectionConfig) => {
    if (!form && (f.engine === "mongodb" || f.engine === "redis") && f.connectionString && !canStoreSecrets && remember) { setError("Secure storage is unavailable. Uncheck Remember this connection to connect without persisting the URI."); return; }
    if (!form && f.engine === "cassandra" && f.auth === "usernamePassword" && (f.cassandraUsername || f.cassandraPassword) && !canStoreSecrets && remember) { setError("Secure storage is unavailable. Uncheck Remember this connection to connect without persisting Cassandra credentials."); return; }
    setBusy(true); setError(null); setNotice(null);
    const err = await connect(form ?? toConfig(), remember);
    setBusy(false);
    if (err) setError(err);
  };
  const doSave = async () => {
    if ((f.engine === "mongodb" || f.engine === "redis") && f.connectionString && !canStoreSecrets) { setError("Secure storage is unavailable, so this URI cannot be saved. Connect without remembering the profile."); return; }
    if (f.engine === "cassandra" && f.auth === "usernamePassword" && (f.cassandraUsername || f.cassandraPassword) && !canStoreSecrets) { setError("Secure storage is unavailable, so Cassandra credentials cannot be saved. Connect without remembering the profile."); return; }
    setBusy(true); setError(null);
    const err = await saveConn(toConfig());
    setBusy(false);
    if (err) setError(err); else setNotice("Saved.");
  };
  const doTest = async () => {
    setBusy(true); setError(null); setNotice(null);
    const result = await studio.testConnection(toConfig());
    setBusy(false);
    if (result.ok) setNotice("Connection test succeeded."); else setError(result.error);
  };
  const doDelete = async () => {
    if (!existing || !confirm(`Delete saved connection "${existing.name}"?`)) return;
    await removeSaved(existing.id);
    setF(blank());
  };
  const doDuplicate = async () => {
    if (!existing) return;
    setBusy(true); setError(null); setNotice(null);
    const names = new Set(saved.map((c) => c.name.toLocaleLowerCase()));
    const base = `${existing.name} copy`;
    let name = base, suffix = 2;
    while (names.has(name.toLocaleLowerCase())) name = `${base} ${suffix++}`;
    const id = crypto.randomUUID();
    const err = await duplicateConn(existing.id, id, name);
    setBusy(false);
    if (err) { setError(err); return; }
    setF({ ...fromSaved(existing), id, name });
    setPicked(true);
    setNotice("Connection duplicated. Stored credentials were kept encrypted.");
  };
  const doExport = () => {
    const connections: PortableConnection[] = saved.map(({ name, engine, region, auth, profile, endpoint, database, host, port, tlsEnabled, redis, cassandra, environment, tlsCaCertificate, ssh, readOnly, allowSchemaChanges }) => ({
      name, engine, region, auth, database, host, port, tlsEnabled, redis, cassandra, environment, ...(profile ? { profile } : {}), ...(endpoint ? { endpoint } : {}),
      ...(tlsCaCertificate ? { tlsCaCertificate } : {}), ...(ssh ? { ssh: portableSsh(ssh) } : {}),
      readOnly, allowSchemaChanges,
    }));
    const blob = new Blob([JSON.stringify({ version: 1, connections }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nosql-studio-connections.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    setNotice("Connections exported. Access keys, session tokens, database URIs, and Cassandra credentials are not included.");
    setError(null);
  };
  const doImport = async (file: File) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const imported = parsePortableConnections(JSON.parse(await file.text()));
      const names = new Set(saved.map((c) => c.name.toLocaleLowerCase()));
      let added = 0;
      for (const c of imported.connections) {
        const base = c.name;
        let name = base, suffix = 2;
        while (names.has(name.toLocaleLowerCase())) name = `${base} (imported ${suffix++})`;
        names.add(name.toLocaleLowerCase());
        const err = await saveConn({ ...c, id: crypto.randomUUID(), name });
        if (err) {
          setError(`Imported ${added} of ${imported.connections.length} connections. ${err}`);
          return;
        }
        added++;
      }
      const needsKeys = imported.connections.some((c) => c.auth === "keys");
      const needsMongoUri = imported.connections.some((c) => c.engine === "mongodb");
      const needsRedisUri = imported.connections.some((c) => c.engine === "redis");
      const needsCassandraCredentials = imported.connections.some((c) => c.engine === "cassandra" && c.auth === "usernamePassword");
      setNotice(`Imported ${added} connection${added === 1 ? "" : "s"}${needsKeys ? ". Access-key credentials are not in the file; enter them before connecting." : ""}${needsMongoUri || needsRedisUri ? ". Connection URIs are excluded from exports; re-enter them if needed." : ""}${needsCassandraCredentials ? ". Cassandra credentials are excluded from exports; re-enter them before connecting." : "."}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (importInput.current) importInput.current.value = "";
    }
  };

  const keysNeeded = f.engine === "dynamodb" && f.auth === "keys" && !(existing?.hasAccessKeySecret && canStoreSecrets);
  const cassandraCredentialsNeeded = f.engine === "cassandra" && f.auth === "usernamePassword" && !(existing?.hasSecret && canStoreSecrets);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg">
      <div className="page-header border-b border-border bg-panel">
        <div className="mr-auto">
          <div className="text-[11px] text-muted">NoSQL Studio</div>
          <h1 className="text-[20px] font-semibold leading-tight">Connections</h1>
        </div>
        <input ref={importInput} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) void doImport(file); }} />
        <button onClick={() => importInput.current?.click()} disabled={busy} className="btn"><Upload size={13} />Import</button>
        <button onClick={doExport} disabled={busy || saved.length === 0} className="btn"><Download size={13} />Export</button>
        <button onClick={() => { setF(blank()); setError(null); setNotice(null); setPicked(true); }} className="btn-primary"><Plus size={13} />New connection</button>
        {connection && <button type="button" onClick={() => setShowConnect(false)} className="btn">Close</button>}
      </div>

      <div className="flex min-h-0 flex-1 gap-3.5 p-4">
        <div className="card flex w-80 max-w-[34%] shrink-0 flex-col overflow-hidden">
          <div className="section-label px-4 py-3">Saved</div>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-auto px-2 pb-2">
            {saved.length === 0 && <div className="px-2 py-1 text-muted">No saved connections yet.</div>}
            {saved.map((c) => (
              <div key={c.id} onClick={() => pick(c)} onDoubleClick={() => doConnect(configFromSaved(c))}
                className={`flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 ${c.id === f.id ? "bg-accent/15" : "hover:bg-raised"}`}>
                <Server size={15} className={`shrink-0 ${c.id === f.id ? "text-accent" : "text-muted"}`} />
                <div className="min-w-0 flex-1">
                  <div className={`truncate ${c.id === f.id ? "font-medium text-accent" : ""}`}>{c.name}</div>
                  <div className="truncate text-[11px] text-muted">{c.environment} · {c.region} · {AUTH_LABEL[c.auth]}</div>
                </div>
                {c.readOnly ? <Lock size={12} className="text-ok" /> : <Unlock size={12} className={c.allowSchemaChanges ? "text-danger" : "text-warn"} />}
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); doConnect(); }} className="card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="max-w-3xl space-y-3 p-5">
              <div className="section-label">Database engine</div>
              <div role="radiogroup" aria-label="Database engine" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                {ENGINES.map(([engine, title, hint]) => (
                  <button key={engine} type="button" role="radio" aria-checked={f.engine === engine} onClick={() => { if (f.engine !== engine) chooseEngine(engine); }}
                    className={`rounded-lg border px-3.5 py-3 text-left ${f.engine === engine ? "border-accent bg-accent/15" : "border-border bg-bg hover:bg-raised"}`}>
                    <span className={`block font-semibold ${f.engine === engine ? "text-accent" : ""}`}>{title}</span>
                    <span className="block text-[11px] text-muted">{hint}</span>
                  </button>
                ))}
              </div>

              <div className="section-label pt-2">Connection</div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="text-muted">Name</span><input className="mt-0.5 w-full" value={f.name} onChange={set("name")} /></label>
              <label className="block"><span className="text-muted">Environment</span>
                <select className="mt-0.5 w-full" value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value as Environment, allowProductionWrites: false })}>
                  <option value="development">Development</option><option value="staging">Staging</option><option value="production">Production</option>
                </select>
              </label>
              </div>
              {f.engine === "redis" ? (
                <div className="space-y-2 rounded-lg border border-border bg-raised/40 p-3">
                  <label className="block"><span className="text-muted">Redis connection URI</span><input type="password" autoComplete="off" className="mt-0.5 w-full font-mono text-[11px]" placeholder={existing?.hasSecret && canStoreSecrets ? "Stored securely. Leave blank to keep" : "redis://host:6379/0"} value={f.connectionString} onChange={set("connectionString")} /></label>
                  <div className="text-[11px] text-muted">Use a redis:// or rediss:// URI, or enter a host and port. The database number below takes precedence over the URI path.</div>
                  <div className="grid grid-cols-3 gap-3">
                    <label><span className="text-muted">Host</span><input className="mt-0.5 w-full" value={f.host} onChange={set("host")} /></label>
                    <label><span className="text-muted">Port</span><input type="number" min={1} max={65535} className="mt-0.5 w-full" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></label>
                    <label><span className="text-muted">Database number</span><input type="number" min={0} max={2147483647} step={1} className="mt-0.5 w-full" value={f.redisDatabase} onChange={set("redisDatabase")} /></label>
                  </div>
                </div>
              ) : f.engine === "cassandra" ? (
                <div className="space-y-2 rounded-lg border border-border bg-raised/40 p-3">
                  <label className="block"><span className="text-muted">Contact points</span><input className="mt-0.5 w-full" value={f.cassandraContactPoints} onChange={set("cassandraContactPoints")} placeholder="node1.example.com, node2.example.com" /></label>
                  <div className="grid grid-cols-2 gap-3">
                    <label><span className="text-muted">Port</span><input type="number" min={1} max={65535} className="mt-0.5 w-full" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></label>
                    <label><span className="text-muted">Local data center</span><input className="mt-0.5 w-full" value={f.cassandraLocalDataCenter} onChange={set("cassandraLocalDataCenter")} /></label>
                  </div>
                  <label className="block"><span className="text-muted">Keyspace (optional)</span><input className="mt-0.5 w-full" value={f.cassandraKeyspace} onChange={set("cassandraKeyspace")} /></label>
                  <label className="block"><span className="text-muted">Authentication</span><select className="mt-0.5 w-full" value={f.auth} onChange={set("auth")}><option value="none">No authentication</option><option value="usernamePassword">Username and password</option></select></label>
                  {f.auth === "usernamePassword" && (
                    <>
                      <label className="block"><span className="text-muted">Username</span><input autoComplete="off" className="mt-0.5 w-full" placeholder={existing?.hasSecret && canStoreSecrets ? "Stored securely. Leave blank to keep" : ""} value={f.cassandraUsername} onChange={set("cassandraUsername")} /></label>
                      <label className="block"><span className="text-muted">Password</span><input type="password" autoComplete="new-password" className="mt-0.5 w-full" placeholder={existing?.hasSecret && canStoreSecrets ? "Stored securely. Leave blank to keep" : ""} value={f.cassandraPassword} onChange={set("cassandraPassword")} /></label>
                      {!canStoreSecrets && <div className="text-[11px] text-muted">Cassandra credentials cannot be saved on this system. You can connect without remembering this profile.</div>}
                    </>
                  )}
                  <label className="flex items-center gap-2"><input type="checkbox" checked={f.tlsEnabled} onChange={(e) => setF({ ...f, tlsEnabled: e.target.checked })} />Use TLS</label>
                </div>
              ) : f.engine === "mongodb" ? (
                <div className="space-y-2 rounded-lg border border-border bg-raised/40 p-3">
                  <label className="block"><span className="text-muted">MongoDB connection URI</span><input type="password" autoComplete="off" className="mt-0.5 w-full font-mono text-[11px]" placeholder={existing?.hasSecret && canStoreSecrets ? "Stored securely. Leave blank to keep" : "mongodb://host:27017/database"} value={f.connectionString} onChange={set("connectionString")} /></label>
                  <div className="text-[11px] text-muted">Credentials embedded in the URI are encrypted by the backend and never returned to the renderer. { !canStoreSecrets ? "Secure storage is unavailable; the URI will not be persisted when you save this profile." : ""}</div>
                  <div className="grid grid-cols-2 gap-3"><label><span className="text-muted">Host (optional when URI supplied)</span><input className="mt-0.5 w-full" value={f.host} onChange={set("host")} placeholder="localhost" /></label><label><span className="text-muted">Port</span><input type="number" min={1} max={65535} className="mt-0.5 w-full" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></label></div>
                  <label className="block"><span className="text-muted">Database</span><input className="mt-0.5 w-full" value={f.database} onChange={set("database")} placeholder="myDatabase" /></label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={f.tlsEnabled} onChange={(e) => setF({ ...f, tlsEnabled: e.target.checked })} />Require TLS</label>
                </div>
              ) : (<div className="grid grid-cols-2 gap-3">
                <label><span className="text-muted">Region</span><select className="mt-0.5 w-full" value={f.region} onChange={set("region")}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></label>
                <label><span className="text-muted">Authentication</span>
                  <select className="mt-0.5 w-full" value={f.auth} onChange={set("auth")}>{DYNAMODB_AUTH_METHODS.map((a) => <option key={a} value={a}>{AUTH_LABEL[a]}</option>)}</select>
                </label>
              </div>)}
              {f.engine === "dynamodb" && f.auth === "profile" && <label className="block"><span className="text-muted">Profile name</span><input className="mt-0.5 w-full" value={f.profile} onChange={set("profile")} /></label>}
              {f.engine === "dynamodb" && f.auth === "keys" && (
                <>
                  <label className="block"><span className="text-muted">Access key ID</span><input className="mt-0.5 w-full" autoComplete="off" placeholder={existing?.hasSecret ? "Stored. Leave blank to keep" : ""} value={f.accessKeyId} onChange={set("accessKeyId")} /></label>
                  <label className="block"><span className="text-muted">Secret access key</span><input className="mt-0.5 w-full" type="password" autoComplete="off" placeholder={existing?.hasSecret ? "Stored. Leave blank to keep" : ""} value={f.secretAccessKey} onChange={set("secretAccessKey")} /></label>
                  <label className="block"><span className="text-muted">Session token (optional)</span><input className="mt-0.5 w-full" type="password" autoComplete="off" value={f.sessionToken} onChange={set("sessionToken")} /></label>
                  {!canStoreSecrets && <div className="rounded-sm bg-raised px-2 py-1 text-[12px] text-muted">Keys can't be stored on this system, so you'll re-enter them each time. In Docker, set STUDIO_SECRET to enable encrypted storage.</div>}
                </>
              )}
              {f.engine === "dynamodb" && !f.sshEnabled && (f.auth === "local" || f.endpoint) && <label className="block"><span className="text-muted">Endpoint</span><input className="mt-0.5 w-full" placeholder="http://localhost:8000 or https://…" value={f.endpoint} onChange={set("endpoint")} /></label>}
              {f.engine === "dynamodb" && !f.sshEnabled && f.auth !== "local" && !f.endpoint && <button type="button" className="text-[12px] text-accent" onClick={() => setF({ ...f, endpoint: "http://localhost:8000" })}>Use custom endpoint</button>}
              <div className="section-label pt-2">Security</div>
              {f.engine !== "redis" && <div className="space-y-1">
                <label className="block"><span className="text-muted">Custom TLS CA certificate <span className="text-[11px]">(optional PEM)</span></span>
                  <textarea rows={3} className="mt-0.5 w-full font-mono text-[11px]" placeholder="-----BEGIN CERTIFICATE-----" value={f.tlsCaCertificate} onChange={(e) => setF({ ...f, tlsCaCertificate: e.target.value })} />
                </label>
                <div className="text-[11px] text-muted">TLS connections are certificate-verified by default. A custom CA replaces the system CA set for this connection; certificate verification cannot be disabled.</div>
              </div>}
              {f.engine !== "redis" && f.engine !== "cassandra" && <>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.sshEnabled} onChange={(e) => setF({ ...f, sshEnabled: e.target.checked })} />Use an SSH tunnel</label>
              {f.sshEnabled && (
                <div className="space-y-2 rounded-lg border border-border bg-raised/40 p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <label><span className="text-muted">SSH host</span><input className="mt-0.5 w-full" value={f.sshHost} onChange={(e) => setF({ ...f, sshHost: e.target.value })} /></label>
                    <label><span className="text-muted">SSH port</span><input type="number" min={1} max={65535} className="mt-0.5 w-full" value={f.sshPort} onChange={(e) => setF({ ...f, sshPort: Number(e.target.value) })} /></label>
                    <label><span className="text-muted">SSH username</span><input className="mt-0.5 w-full" value={f.sshUsername} onChange={(e) => setF({ ...f, sshUsername: e.target.value })} /></label>
                    <label><span className="text-muted">Destination host</span><input className="mt-0.5 w-full" value={f.sshTargetHost} onChange={(e) => setF({ ...f, sshTargetHost: e.target.value })} /></label>
                    <label><span className="text-muted">Destination port</span><input type="number" min={1} max={65535} className="mt-0.5 w-full" value={f.sshTargetPort} onChange={(e) => setF({ ...f, sshTargetPort: Number(e.target.value) })} /></label>
                    <label><span className="text-muted">SSH authentication</span><select className="mt-0.5 w-full" value={f.sshAuth} onChange={(e) => setF({ ...f, sshAuth: e.target.value as Form["sshAuth"], sshIdentityFile: "" })}><option value="agent">System SSH agent / default key</option><option value="identityFile">Identity file path</option></select></label>
                  </div>
                  <label className="block"><span className="text-muted">SSH server SHA-256 fingerprint</span><input className="mt-0.5 w-full font-mono text-[11px]" placeholder="SHA256:…" value={f.sshHostFingerprint} onChange={(e) => setF({ ...f, sshHostFingerprint: e.target.value })} /></label>
                  <div className="text-[11px] text-muted">The host key is pinned and verified on every connection. Obtain it from your administrator or `ssh-keyscan -t ed25519 HOST | ssh-keygen -lf -`.</div>
                  {f.sshAuth === "identityFile" && <label className="block"><span className="text-muted">Identity file path</span><input className="mt-0.5 w-full font-mono text-[11px]" placeholder="~/.ssh/id_ed25519" value={f.sshIdentityFile} onChange={(e) => setF({ ...f, sshIdentityFile: e.target.value })} /></label>}
                  <div className="text-[11px] text-muted">Authentication is delegated to OpenSSH and your system agent. Passphrases are handled by your agent, not stored by the workbench.</div>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={f.sshTls} onChange={(e) => setF({ ...f, sshTls: e.target.checked })} />Use verified TLS through the tunnel</label>
                  {f.sshTls && <label className="block"><span className="text-muted">TLS server name</span><input className="mt-0.5 w-full" placeholder={f.sshTargetHost} value={f.sshTlsServerName} onChange={(e) => setF({ ...f, sshTlsServerName: e.target.value })} /></label>}
                </div>
              )}</>}
              <div className="section-label pt-2">Safety</div>
              {f.environment === "production" && (
                <label className="flex items-start gap-2 rounded-sm border border-danger/40 bg-danger/10 p-2 text-danger">
                  <input type="checkbox" className="mt-0.5" checked={f.allowProductionWrites} onChange={(e) => {
                    if (e.target.checked && !confirm(`Unlock writes to production for this session?\n\n${f.name}\n\nThis does not change the saved read-only setting.`)) return;
                    setF({ ...f, allowProductionWrites: e.target.checked });
                  }} />
                  <span>Unlock production writes for this session only <span className="block text-[11px]">Production stays read-only unless explicitly unlocked here. This unlock is never saved or exported.</span></span>
                </label>
              )}
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={f.readOnly} onChange={(e) => setF({ ...f, readOnly: e.target.checked, allowSchemaChanges: e.target.checked ? false : f.allowSchemaChanges })} />
                <span>Read-only <span className="text-muted">(adding, editing and deleting items is blocked)</span></span></label>
              {f.engine !== "redis" && <label className={`flex items-start gap-2 ${f.readOnly ? "opacity-50" : ""}`}><input type="checkbox" className="mt-0.5" disabled={f.readOnly} checked={f.allowSchemaChanges} onChange={(e) => setF({ ...f, allowSchemaChanges: e.target.checked })} />
                <span>Allow schema changes <span className="text-muted">(manage tables, indexes, backups, and recovery; needs read/write)</span></span></label>}
              <label className="flex items-center gap-2"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember this connection</label>
            </div>
          </div>
          <div className="border-t border-border px-5 py-3">
            {error && <div className="mb-2 max-h-24 overflow-auto rounded-lg bg-danger/15 p-2 text-danger">{error}</div>}
            {notice && <div className="mb-2 rounded-lg bg-ok/15 p-2 text-ok">{notice}</div>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={doDelete} disabled={!existing || busy} aria-label="Delete connection" className="btn-danger"><Trash2 size={13} />Delete</button>
              <button type="button" onClick={doDuplicate} disabled={!existing || busy} aria-label="Duplicate connection" className="btn"><Copy size={13} />Duplicate</button>
              <button type="button" onClick={doSave} disabled={busy || !f.name.trim()} className="btn ml-auto">Save</button>
              {(f.engine === "redis" || f.engine === "cassandra") && <button type="button" onClick={doTest} disabled={busy || !f.name.trim()} className="btn">Test connection</button>}
              <button disabled={busy || (keysNeeded && (!f.accessKeyId || !f.secretAccessKey)) || (cassandraCredentialsNeeded && (!f.cassandraUsername || !f.cassandraPassword)) || (f.engine === "mongodb" && !f.connectionString.trim() && (!f.host.trim() || !f.database.trim()))} className="btn-primary px-5">{busy ? "Connecting…" : "Connect"}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
