import { useEffect, useState } from "react";
import type { MongoIndex, MongoIndexSpec } from "@nosql-studio/shared-types";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";

export function MongoIndexes({ collection }: { collection: string }) {
  const allowed = useApp((s) => !!s.connection?.allowSchemaChanges && !s.connection.readOnly);
  const [indexes, setIndexes] = useState<MongoIndex[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [keys, setKeys] = useState('[{"field":"field","direction":1}]');
  const [unique, setUnique] = useState(false);
  const [sparse, setSparse] = useState(false);
  const [ttl, setTtl] = useState("");
  const [partial, setPartial] = useState("");

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const result = await studio.mongoIndexes(collection);
      if (!result.ok) throw new Error(result.error);
      setIndexes(result.data);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, [collection]);

  async function create() {
    setError(null);
    setNotice(null);
    try {
      const fields: unknown = JSON.parse(keys);
      if (!Array.isArray(fields) || !fields.length) throw new Error("Enter an array of index fields.");
      const spec: MongoIndexSpec = {
        name: name.trim(), keys: fields as MongoIndexSpec["keys"], unique, sparse,
        ...(ttl.trim() ? { expireAfterSeconds: Number(ttl) } : {}),
        ...(partial.trim() ? { partialFilter: partial } : {}),
      };
      setBusy(true);
      const result = await studio.mongoCreateIndex(collection, spec);
      if (!result.ok) throw new Error(result.error);
      setCreating(false);
      setNotice(`Created index ${spec.name}.`);
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await load();
      setError(`${message} Check the index list for the current state.`);
    }
    finally { setBusy(false); }
  }
  async function drop(index: string) {
    const confirmation = prompt(`Type ${index} to delete this index.`);
    if (confirmation !== index) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await studio.mongoDropIndex(collection, index, confirmation);
      if (!result.ok) throw new Error(result.error);
      setNotice(`Deleted index ${index}.`);
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await load();
      setError(`${message} Check the index list for the current state.`);
    }
    finally { setBusy(false); }
  }

  return <div className="min-h-0 flex-1 overflow-auto bg-panel p-3">
    <div className="mb-3 flex items-center gap-2">
      <h2 className="font-medium">Collection indexes</h2>
      <button disabled={busy || !allowed} onClick={() => { setCreating(true); setError(null); setNotice(null); }}
        className="flex items-center gap-1 rounded border border-border px-2 py-1"><Plus size={13} /> Create index</button>
      <button disabled={busy} onClick={() => void load()} title="Refresh indexes" className="ml-auto p-1"><RefreshCw size={14} className={busy ? "animate-spin" : ""} /></button>
    </div>
    {!allowed && <p className="mb-2 text-[12px] text-muted">Enable schema changes on a read/write connection to manage indexes.</p>}
    {error && <p role="alert" className="mb-2 text-danger">{error}</p>}
    {notice && <p role="status" className="mb-2 text-ok">{notice}</p>}
    {creating && <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="mb-4 space-y-2 rounded border border-border p-3">
      <label className="flex flex-col gap-1">Index name<input required value={name} onChange={(e) => setName(e.target.value)} className="border border-border bg-bg p-1" /></label>
      <label className="flex flex-col gap-1">Fields in index order · JSON array
        <textarea value={keys} onChange={(e) => setKeys(e.target.value)} rows={3} spellCheck={false} className="border border-border bg-bg p-2 font-mono" />
      </label>
      <p className="text-[11px] text-muted">Directions can be 1, -1, "text", or "hashed".</p>
      <div className="flex gap-4">
        <label><input type="checkbox" checked={unique} onChange={(e) => setUnique(e.target.checked)} /> Unique</label>
        <label><input type="checkbox" checked={sparse} onChange={(e) => setSparse(e.target.checked)} /> Sparse</label>
      </div>
      <label className="flex flex-col gap-1">TTL seconds (optional)
        <input type="number" min={0} max={2147483647} value={ttl} onChange={(e) => setTtl(e.target.value)} className="border border-border bg-bg p-1" />
      </label>
      <label className="flex flex-col gap-1">Partial filter · JSON (optional)
        <textarea value={partial} onChange={(e) => setPartial(e.target.value)} rows={2} className="border border-border bg-bg p-2 font-mono" />
      </label>
      <div className="flex gap-2">
        <button disabled={busy} className="rounded bg-accent px-3 py-1 text-on-accent">{busy ? "Working…" : "Create"}</button>
        <button type="button" disabled={busy} onClick={() => setCreating(false)} className="rounded border border-border px-3 py-1">Cancel</button>
      </div>
    </form>}
    {!busy && !indexes.length && !error && <p className="text-muted">No indexes returned.</p>}
    {indexes.map((index) => <div key={index.name} className="mb-2 rounded border border-border p-3">
      <div className="flex items-center gap-2">
        <span className="font-medium">{index.name}</span>
        <button disabled={!allowed || busy || index.name === "_id_"} onClick={() => void drop(index.name)}
          title="Delete index" className="ml-auto flex items-center gap-1 rounded border border-border px-2 py-1"><Trash2 size={13} /> Delete</button>
      </div>
      <div className="mt-1 font-mono text-[12px]">{index.keys.map((k) => `${k.field}: ${k.direction}`).join(", ")}</div>
      <details className="mt-1 text-[12px] text-muted"><summary className="cursor-pointer">Options</summary>
        <pre className="overflow-auto p-1">{JSON.stringify(index.options, null, 2)}</pre>
      </details>
    </div>)}
  </div>;
}
