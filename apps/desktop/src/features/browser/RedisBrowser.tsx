import { useEffect, useRef, useState } from "react";
import { RedisKeyEditor } from "../tables/RedisKeyEditor";
import { ImportDialog } from "../transfer/ImportDialog";
import { ExportDialog } from "../transfer/ExportDialog";
import { Database, KeyRound, RefreshCw } from "lucide-react";
import type { RedisDatabaseCatalog, RedisKeyRef } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { mergeRedisKeys, REDIS_BROWSER_LIMIT, redisKeyLabel, redisTabId } from "./redisBrowserState";

export function RedisBrowser({ filter }: { filter: string }) {
  const { connection, activeTab, openRedisKey, selectRedisDatabase } = useApp();
  const [creating, setCreating] = useState(false);
  const [transfer, setTransfer] = useState<"import" | "export" | null>(null);
  const database = connection?.redis?.database ?? 0;
  const [catalog, setCatalog] = useState<RedisDatabaseCatalog | null>(null);
  const [keys, setKeys] = useState<RedisKeyRef[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [patternInput, setPatternInput] = useState("*");
  const [pattern, setPattern] = useState("*");
  const [databaseInput, setDatabaseInput] = useState(String(database));
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);

  useEffect(() => { setDatabaseInput(String(database)); }, [database]);
  useEffect(() => {
    const version = ++generation.current;
    setBusy(true); setError(null); setKeys([]); setCursor(null); setCatalog(null);
    void Promise.all([
      studio.redisCatalog(),
      studio.redisScan({ cursor: "0", pattern: { encoding: "utf8", data: pattern }, count: 100 }),
    ]).then(([info, page]) => {
      if (generation.current !== version) return;
      if (info.ok) setCatalog(info.data); else setError(info.error);
      if (page.ok) { setKeys(mergeRedisKeys([], page.data.keys)); setCursor(page.data.nextCursor); }
      else setError(page.error);
    }).catch((e: unknown) => {
      if (generation.current === version) setError(e instanceof Error ? e.message : String(e));
    }).finally(() => { if (generation.current === version) setBusy(false); });
    return () => { generation.current++; };
  }, [connection?.id, database, pattern, refresh]);

  async function selectDatabase(number: number) {
    if (!Number.isSafeInteger(number) || number < 0 || number > 2147483647) {
      setError("Enter a valid database number."); return;
    }
    if (number === database) return;
    setSwitching(true); setError(null);
    const failure = await selectRedisDatabase(number);
    setSwitching(false);
    if (failure) setError(failure);
  }

  async function loadMore() {
    if (!cursor || cursor === "0" || busy || keys.length >= REDIS_BROWSER_LIMIT) return;
    const version = generation.current;
    setBusy(true); setError(null);
    try {
      const page = await studio.redisScan({ cursor, pattern: { encoding: "utf8", data: pattern }, count: 100 });
      if (generation.current !== version) return;
      if (!page.ok) setError(page.error);
      else { setKeys((previous) => mergeRedisKeys(previous, page.data.keys)); setCursor(page.data.nextCursor); }
    } catch (e) {
      if (generation.current === version) setError(e instanceof Error ? e.message : String(e));
    } finally { if (generation.current === version) setBusy(false); }
  }

  const visible = keys.filter((key) => redisKeyLabel(key).toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="space-y-2 px-3 py-2">
      <div className="flex items-center gap-1 text-xs font-semibold text-muted"><Database size={14} /> Databases</div>
      <select aria-label="Redis database" className="w-full" value={database} disabled={switching}
        onChange={(e) => void selectDatabase(Number(e.target.value))}>
        {(catalog?.databases ?? [{ number: database }]).map((db) =>
          <option key={db.number} value={db.number}>DB {db.number}{db.keys !== undefined ? ` · ${db.keys} keys` : ""}</option>)}
      </select>
      <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); if (databaseInput.trim()) void selectDatabase(Number(databaseInput)); }}>
        <input aria-label="Redis database number" type="number" min={0} max={2147483647} step={1} value={databaseInput}
          onChange={(e) => setDatabaseInput(e.target.value)} className="min-w-0 flex-1" />
        <button disabled={switching || !databaseInput.trim()} className="rounded border border-border px-2">Go</button>
      </form>
      {catalog?.warning && <p className="text-xs text-muted">{catalog.warning}</p>}
      <div className="flex items-center justify-between border-t border-border pt-2">
        <span className="text-xs font-semibold text-muted">Keys</span>
        <button aria-label="Refresh Redis keys" title="Refresh keys" onClick={() => setRefresh((n) => n + 1)} className="rounded p-1 hover:bg-raised"><RefreshCw size={13} /></button>
      </div>
      <button disabled={connection?.readOnly !== false} onClick={() => setCreating(true)} className="w-full rounded border border-border py-1 text-xs disabled:opacity-40">Create key</button>
      <div className="flex gap-1">
        <button disabled={connection?.readOnly !== false} onClick={() => setTransfer("import")} className="flex-1 rounded border border-border py-1 text-xs disabled:opacity-40">Import</button>
        <button onClick={() => setTransfer("export")} className="flex-1 rounded border border-border py-1 text-xs">Export</button>
      </div>
      {transfer === "import" && <ImportDialog table={`Redis DB ${database}`} onClose={() => setTransfer(null)} onDone={() => setRefresh((n) => n + 1)} />}
      {transfer === "export" && <ExportDialog source={{ kind: "redis", pattern: { encoding: "utf8", data: pattern } }} name={`redis-db-${database}`} onClose={() => setTransfer(null)} />}
      {creating && <RedisKeyEditor mode="create" onClose={() => setCreating(false)} onChanged={(key) => { setRefresh((n) => n + 1); openRedisKey({ key, type: "unsupported" }); }} />}
      <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); setPattern(patternInput || "*"); setRefresh((n) => n + 1); }}>
        <input aria-label="Redis key pattern" placeholder="Key pattern" value={patternInput} onChange={(e) => setPatternInput(e.target.value)} className="min-w-0 flex-1 font-mono" />
        <button className="rounded border border-border px-2">Find</button>
      </form>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {busy && <p className="text-xs text-muted">Loading keys…</p>}
      {!busy && !error && keys.length === 0 && cursor === "0" && <p className="text-xs text-muted">No matching keys.</p>}
      {!busy && keys.length > 0 && visible.length === 0 && <p className="text-xs text-muted">No loaded keys match the object filter.</p>}
      <div className="space-y-0.5">
        {visible.map((key) => <button key={redisTabId(key)} onClick={() => openRedisKey(key)} title={redisKeyLabel(key)}
          className={`flex w-full items-center gap-1.5 rounded px-1 py-1 text-left ${activeTab === redisTabId(key) ? "bg-accent/15 text-accent" : "hover:bg-raised"}`}>
          <KeyRound size={13} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{redisKeyLabel(key)}</span>
          <span className="shrink-0 text-[10px] text-muted">{key.type}</span>
        </button>)}
      </div>
      {keys.length >= REDIS_BROWSER_LIMIT ? <p className="text-xs text-muted">Display limit reached. Narrow the key pattern to continue.</p> :
        cursor && cursor !== "0" && <button disabled={busy} onClick={() => void loadMore()} className="w-full rounded border border-border py-1 text-xs hover:bg-raised">Load more</button>}
    </div>
  );
}
