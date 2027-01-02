import { useEffect, useRef, useState } from "react";
import type { Item } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { ResultViewer, type ResultView } from "../items/ResultViewer";

export function MongoAggregation({ collection }: { collection: string }) {
  const [pipeline, setPipeline] = useState('[\n  { "$limit": 100 }\n]');
  const [limit, setLimit] = useState(500);
  const [items, setItems] = useState<Item[]>([]);
  const [view, setView] = useState<ResultView>("documents");
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [ms, setMs] = useState(0);
  const request = useRef<string | null>(null);

  useEffect(() => () => {
    if (request.current) void studio.mongoCancelAggregate(request.current);
    request.current = null;
  }, [collection]);

  async function run() {
    if (request.current) return;
    try {
      const parsed: unknown = JSON.parse(pipeline);
      if (!Array.isArray(parsed)) throw new Error("Pipeline must be a JSON array.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    const id = globalThis.crypto?.randomUUID?.() ?? `aggregate-${Date.now()}-${Math.random()}`;
    request.current = id;
    setBusy(true);
    setCancelling(false);
    setError(null);
    setItems([]);
    setSelected(null);
    setTruncated(false);
    try {
      const result = await studio.mongoAggregate({ collection, pipeline, limit, requestId: id });
      if (request.current !== id) return;
      if (!result.ok) throw new Error(result.error);
      setItems(result.data.items);
      setSelected(result.data.items.length ? 0 : null);
      setTruncated(result.data.truncated);
      setMs(result.data.ms);
    } catch (e) {
      if (request.current === id) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request.current === id) { request.current = null; setBusy(false); setCancelling(false); }
    }
  }

  async function cancel() {
    if (!request.current) return;
    setCancelling(true);
    const result = await studio.mongoCancelAggregate(request.current);
    if (!result.ok) { setError(result.error); setCancelling(false); }
  }

  return <div className="flex min-h-0 flex-1 flex-col bg-panel">
    <form onSubmit={(e) => { e.preventDefault(); void run(); }} className="space-y-2 border-b border-border p-3">
      <label className="flex flex-col gap-1 text-[12px] text-muted">Aggregation pipeline · JSON / Extended JSON
        <textarea value={pipeline} onChange={(e) => setPipeline(e.target.value)} spellCheck={false} rows={9}
          className="resize-y rounded border border-border bg-bg p-2 font-mono text-fg" />
      </label>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-[12px] text-muted">Result limit
          <input type="number" min={1} max={10000} required value={limit} onChange={(e) => setLimit(Number(e.target.value))}
            className="w-24 rounded border border-border bg-bg px-2 py-1 text-fg" />
        </label>
        <button disabled={busy} className="rounded bg-accent px-3 py-1 text-on-accent">Run pipeline</button>
        {busy && <button type="button" disabled={cancelling} onClick={() => void cancel()}
          className="rounded border border-border px-3 py-1">{cancelling ? "Cancelling…" : "Cancel"}</button>}
      </div>
      <p className="text-[11px] text-muted">Runs against {collection}. Output stages $out and $merge are unavailable. Queries have a 30-second server time limit.</p>
    </form>
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2">
      {(["documents", "table", "json", "tree"] as const).map((v) => <button key={v} onClick={() => setView(v)}
        className={view === v ? "text-accent" : "text-muted hover:text-fg"}>{v}</button>)}
      <span className="ml-auto text-[12px] text-muted">{items.length} shown · {ms} ms{truncated ? " · Result limit reached" : ""}</span>
    </div>
    {error && <div role="alert" className="p-3 text-danger">{error}</div>}
    <div className="min-h-0 flex-1 overflow-auto">
      <ResultViewer view={view} items={items} keyNames={["_id"]} selected={selected} onSelect={setSelected}
        onOpen={(i) => { setSelected(i); setView("documents"); }} />
    </div>
  </div>;
}
