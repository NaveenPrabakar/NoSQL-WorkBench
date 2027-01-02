import { useEffect, useRef, useState } from "react";
import type { Item } from "@nosql-studio/shared-types";
import { Play, RefreshCw, Plus, Pencil, Trash2, Upload, Download } from "lucide-react";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { ResultViewer, type ResultView } from "../items/ResultViewer";
import { MongoDocumentEditor } from "../items/MongoDocumentEditor";
import { MongoAggregation } from "./MongoAggregation";
import { MongoIndexes } from "./MongoIndexes";
import { ImportDialog } from "../transfer/ImportDialog";
import { ExportDialog } from "../transfer/ExportDialog";

export function MongoCollectionTab({ collection }: { collection: string }) {
  const [mode, setMode] = useState<"documents" | "aggregation" | "indexes">("documents");
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex gap-3 border-b border-border px-3">
      {(["documents", "aggregation", "indexes"] as const).map((m) => <button key={m} onClick={() => setMode(m)}
        className={`border-b-2 py-2 ${mode === m ? "border-accent text-accent" : "border-transparent text-muted"}`}>
        {m === "documents" ? "Documents" : m === "aggregation" ? "Aggregation" : "Indexes"}
      </button>)}
    </div>
    {mode === "documents" ? <MongoDocuments collection={collection} /> : mode === "aggregation" ? <MongoAggregation collection={collection} /> : <MongoIndexes collection={collection} />}
  </div>;
}

function MongoDocuments({ collection }: { collection: string }) {
  const info = useApp((s) => s.mongoCatalog?.collections.find((c) => c.name === collection));
  const readOnly = useApp((s) => s.connection?.readOnly ?? true);
  const [items, setItems] = useState<Item[]>([]);
  const [view, setView] = useState<ResultView>("documents");
  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState("{}");
  const [sort, setSort] = useState('{"_id": 1}');
  const [projection, setProjection] = useState("{}");
  const [limit, setLimit] = useState(500);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [ms, setMs] = useState(0);
  const [editor, setEditor] = useState<{ original: string; isNew: boolean } | null>(null);
  const [changing, setChanging] = useState(false);
  const [transfer, setTransfer] = useState<"import" | "export" | null>(null);
  const cursor = useRef<string | null>(null);
  const generation = useRef(0);

  function release() {
    if (cursor.current) void studio.mongoCloseCursor(cursor.current);
    cursor.current = null;
  }

  async function run(more = false) {
    const current = ++generation.current;
    const next = cursor.current;
    if (more && !next) return;
    if (!more) {
      release();
      setToken(null);
      setItems([]);
      setSelected(null);
      setTruncated(false);
    }
    cursor.current = null;
    setBusy(true);
    setError(null);
    try {
      const res = await studio.mongoFind(more ? { token: next! } : {
        collection, filter, sort, projection, limit, pageSize: 50,
      });
      if (!res.ok) throw new Error(res.error);
      if (current !== generation.current) {
        if (res.data.nextToken) void studio.mongoCloseCursor(res.data.nextToken);
        return;
      }
      cursor.current = res.data.nextToken;
      setToken(res.data.nextToken);
      setItems((previous) => more ? [...previous, ...res.data.items] : res.data.items);
      if (!more) setSelected(res.data.items.length ? 0 : null);
      setTruncated(res.data.truncated);
      setMs(res.data.ms);
    } catch (e) {
      if (current === generation.current) {
        setError(e instanceof Error ? e.message : String(e));
        setToken(null);
      }
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    void run();
    return () => { generation.current++; release(); };
  }, [collection]);

  const selectedId = selected === null ? undefined : items[selected]?._id;
  async function openDocument(remove = false) {
    if (selectedId === undefined) return;
    setChanging(true);
    setError(null);
    try {
      const res = await studio.mongoGetDocument(collection, JSON.stringify(selectedId));
      if (!res.ok) throw new Error(res.error);
      if (remove) {
        if (!confirm("Delete this document? This cannot be undone from the operation log.")) return;
        const result = await studio.mongoChangeDocument({ kind: "delete", collection, original: res.data });
        if (!result.ok) throw new Error(result.error);
        await run();
      } else setEditor({ original: res.data, isNew: false });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setChanging(false); }
  }
  async function saveDocument(document: string): Promise<string | null> {
    if (!editor) return "No document is open.";
    const result = await studio.mongoChangeDocument(editor.isNew
      ? { kind: "create", collection, document }
      : { kind: "replace", collection, original: editor.original, document });
    if (!result.ok) return result.error;
    setEditor(null);
    await run();
    return null;
  }

  return <div className="flex min-h-0 flex-1 flex-col bg-panel">
    <form onSubmit={(e) => { e.preventDefault(); void run(); }} className="space-y-2 border-b border-border p-3">
      <div className="grid grid-cols-3 gap-2">
        {([["Filter", filter, setFilter], ["Sort", sort, setSort], ["Projection", projection, setProjection]] as const).map(([label, value, change]) =>
          <label key={label} className="flex min-w-0 flex-col gap-1 text-[12px] text-muted">
            {label} · JSON
            <textarea value={value} onChange={(e) => change(e.target.value)} rows={3}
              spellCheck={false} className="resize-y rounded border border-border bg-bg p-2 font-mono text-fg" />
          </label>)}
      </div>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-[12px] text-muted">Result limit
          <input type="number" min={1} max={10000} required value={limit} onChange={(e) => setLimit(Number(e.target.value))}
            className="w-24 rounded border border-border bg-bg px-2 py-1 text-fg" />
        </label>
        <button disabled={busy} className="flex items-center gap-1 rounded bg-accent px-3 py-1 text-on-accent"><Play size={13} /> Run</button>
        <button type="button" disabled={busy} onClick={() => void run()} title="Refresh results" className="p-1"><RefreshCw size={14} /></button>
      </div>
      <p className="text-[11px] text-muted">Use JSON documents such as {"{\"status\": \"active\"}"}. Sort directions are 1 or -1. Results use a live cursor, so concurrent changes may affect pages.</p>
    </form>
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2">
      {(["documents", "table", "json", "tree"] as const).map((v) => <button key={v} onClick={() => setView(v)}
        className={view === v ? "text-accent" : "text-muted hover:text-fg"}>{v}</button>)}
      <span className="ml-auto text-[12px] text-muted">{info?.type ?? "Collection"} · {items.length} shown · {ms} ms{truncated ? " · Result limit reached" : ""}</span>
      {token && <button disabled={busy} onClick={() => void run(true)} className="rounded border border-border px-2 py-1">Load more</button>}
    </div>
    <div className="flex items-center gap-2 border-b border-border px-3 py-1">
      <button disabled={readOnly || changing} onClick={() => setEditor({ original: "{}", isNew: true })}
        className="flex items-center gap-1 rounded border border-border px-2 py-1"><Plus size={13} /> Add</button>
      <button disabled={selectedId === undefined || changing} onClick={() => void openDocument()}
        className="flex items-center gap-1 rounded border border-border px-2 py-1"><Pencil size={13} /> {readOnly ? "View" : "Edit"}</button>
      <button disabled={readOnly || selectedId === undefined || changing} onClick={() => void openDocument(true)}
        className="flex items-center gap-1 rounded border border-border px-2 py-1"><Trash2 size={13} /> Delete</button>
      <button disabled={readOnly} onClick={() => setTransfer("import")} className="flex items-center gap-1 rounded border border-border px-2 py-1"><Upload size={13} /> Import</button>
      <button onClick={() => setTransfer("export")} className="flex items-center gap-1 rounded border border-border px-2 py-1"><Download size={13} /> Export</button>
      {selectedId === undefined && <span className="text-[11px] text-muted">Include _id in the projection to edit a document.</span>}
    </div>
    {error && <div role="alert" className="p-3 text-danger">{error}</div>}
    <div className="min-h-0 flex-1 overflow-auto">
      <ResultViewer view={view} items={items} keyNames={["_id"]} selected={selected} onSelect={setSelected}
        onOpen={(i) => { setSelected(i); setView("documents"); }} />
    </div>
    {editor && <MongoDocumentEditor initial={editor.original} isNew={editor.isNew} readOnly={readOnly}
      onSave={saveDocument} onClose={() => setEditor(null)} />}
    {transfer === "import" && <ImportDialog table={collection} onClose={() => setTransfer(null)} onDone={() => void run()} />}
    {transfer === "export" && <ExportDialog name={collection}
      source={{ kind: "mongo", collection, filter, sort, projection }} onClose={() => setTransfer(null)} />}
  </div>;
}
