import { lazy, Suspense, useRef, useState } from "react";
import { Play, Eraser, ChevronsDown, Table, Braces, Download, Bookmark, ListTree, FileText, Sparkles } from "lucide-react";
import type { ExportSource, Item } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { ResultViewer, type ResultView } from "../items/ResultViewer";
import { ItemEditor } from "../items/ItemEditor";
import { explainSelect, hasPartitionKeyEquality, statementTable, type QueryPlanHint } from "./safety";

const SqlEditor = lazy(() => import("./SqlEditor").then(({ SqlEditor }) => ({ default: SqlEditor })));
const ExportDialog = lazy(() => import("../transfer/ExportDialog").then(({ ExportDialog }) => ({ default: ExportDialog })));
const SaveQueryDialog = lazy(() => import("./SaveQueryDialog").then(({ SaveQueryDialog }) => ({ default: SaveQueryDialog })));
const DyanoPilot = lazy(() => import("./DyanoPilot").then(({ DyanoPilot }) => ({ default: DyanoPilot })));

const HISTORY_KEY = "nosql-studio.history";
const PAGE_SIZE_KEY = "nosql-studio.query-page-size";
const PAGE_SIZES = [25, 50, 100, 500] as const;
const partitionKeyCache = new Map<string, string>();
type HistoryEntry = { statement: string; parameters: string };
const loadHistory = (): HistoryEntry[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((entry): HistoryEntry[] => {
      if (typeof entry === "string") return [{ statement: entry, parameters: "" }];
      if (entry && typeof entry === "object" && typeof entry.statement === "string" && typeof entry.parameters === "string") {
        return [{ statement: entry.statement, parameters: entry.parameters }];
      }
      return [];
    });
  } catch { return []; }
};
const loadPageSize = (): number => {
  try {
    const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(saved as (typeof PAGE_SIZES)[number]) ? saved : 100;
  } catch { return 100; }
};
const remember = (statement: string, parameters: string): HistoryEntry[] => {
  const next = [{ statement, parameters }, ...loadHistory().filter((h) => h.statement !== statement || h.parameters !== parameters)].slice(0, 50);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  return next;
};
const isSelect = (s: string) => /^\s*select\b/i.test(s);

export function QueryTab({ id }: { id: string }) {
  const splitHost = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState(240);
  const resizeEditor = (height: number) => {
    const available = splitHost.current?.clientHeight ?? 500;
    setEditorHeight(Math.max(90, Math.min(height, Math.max(90, available - 220))));
  };
  const draft = useApp((s) => s.drafts[id] ?? "");
  const readOnly = useApp((s) => s.connection?.readOnly ?? true);
  const connection = useApp((s) => s.connection);
  const setStats = useApp((s) => s.setStats);
  const storedParams = useApp((s) => s.queryParams[id] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const setQueryParams = useApp((s) => s.setQueryParams);
  const queries = useApp((s) => s.queries);
  const saveQuery = useApp((s) => s.saveQuery);

  const [text, setText] = useState(draft);
  const [paramsText, setParamsText] = useState(storedParams);
  const [saving, setSaving] = useState(false);
  const [pilotLoaded, setPilotLoaded] = useState(false);
  const [limit, setLimit] = useState(loadPageSize);
  const [items, setItems] = useState<Item[]>([]);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [view, setView] = useState<ResultView>("table");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<QueryPlanHint | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const [exportSrc, setExportSrc] = useState<ExportSource | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [pilotOpen, setPilotOpen] = useState(false);
  const tables = useApp((s) => s.tables);
  const savedId = id.startsWith("query:saved:") ? id.slice("query:saved:".length) : undefined;
  const existing = queries.find((q) => q.id === savedId);

  const parseParams = (): unknown[] | undefined => {
    if (!paramsText.trim()) return undefined;
    let v: unknown;
    try { v = JSON.parse(paramsText); } catch { throw new Error('Parameters must be a JSON array for the ? placeholders, e.g. ["abc", 42]'); }
    if (!Array.isArray(v)) throw new Error('Parameters must be a JSON array, e.g. ["abc", 42]');
    return v;
  };
  const openExport = () => {
    try { setError(null); setExportSrc({ kind: "statement", statement: text.trim(), parameters: parseParams() }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  async function explain() {
    const statement = text.trim();
    const table = statementTable(statement);
    if (!table) {
      setAnalysis({ table: "(not identified)", accessPath: null, partitionKey: null, likelyScan: true });
      return;
    }
    setAnalyzing(true); setError(null); setAnalysis(null);
    try {
      const described = await studio.describeTable(table);
      if (!described.ok) throw new Error(described.error);
      const candidates = [
        ...described.data.keys.filter((key) => key.type === "HASH").map((key) => ({ source: `table partition key "${key.name}"`, partitionKey: key.name })),
        ...described.data.indexes.flatMap((index) => index.keys.filter((key) => key.type === "HASH").map((key) => ({ source: `${index.kind} "${index.name}" partition key "${key.name}"`, partitionKey: key.name }))),
      ];
      setAnalysis(explainSelect(statement, table, candidates));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAnalyzing(false);
    }
  }

  async function run(more = false) {
    const statement = text.trim();
    if (!statement || busy) return;
    const select = isSelect(statement);
    if (!more && !select && !confirm(`This is a write statement and can modify data:\n\n${statement}\n\nRun it?`)) return;
    let safetyNote: string | null = null;
    if (!more && select) {
      const table = statementTable(statement);
      if (!table) {
        safetyNote = "Could not identify the target table; the scan warning may be unavailable.";
      } else {
        const cacheKey = `${connection?.id}:${connection?.region}:${connection?.endpoint ?? ""}:${table}`;
        let partitionKey = partitionKeyCache.get(cacheKey);
        if (!partitionKey) {
          try {
            const schema = await studio.describeTable(table);
            if (schema.ok) {
              partitionKey = schema.data.keys.find((key) => key.type === "HASH")?.name;
              if (partitionKey) partitionKeyCache.set(cacheKey, partitionKey);
              else safetyNote = `Could not identify the partition key for "${table}"; the scan warning may be unavailable.`;
            } else {
              safetyNote = `Could not verify the partition key for "${table}": ${schema.error}`;
            }
          } catch (e) {
            safetyNote = `Could not verify the partition key for "${table}": ${e instanceof Error ? e.message : String(e)}`;
          }
        }
        if (partitionKey && !hasPartitionKeyEquality(statement, partitionKey)) {
          if (!confirm(`This SELECT has no recognized equality condition on partition key "${partitionKey}" for "${table}". It may scan the full table and consume substantial read capacity.\n\nPage size limits each request's returned results; it does not guarantee a cap on total read capacity. Continue?`)) return;
          safetyNote = `Potential full-table scan on "${table}". Page size is per request, not a total capacity limit.`;
        }
      }
    }
    setBusy(true); setError(null); setMessage(null);
    try {
      const parameters = parseParams();
      const res = await studio.executeStatement({ statement, parameters, limit, nextToken: more ? (nextToken ?? undefined) : undefined });
      if (!res.ok) throw new Error(res.error);
      const d = res.data;
      setItems((prev) => (more ? [...prev, ...d.items] : d.items));
      setNextToken(d.nextToken);
      if (!more) setSelected(null);
      setStats(id, { rows: (more ? items.length : 0) + d.items.length, ms: d.ms, cu: d.consumedCapacity });
      if (select) {
        const capacity = d.consumedCapacity == null ? "capacity unavailable" : `${d.consumedCapacity} capacity units`;
        setMessage(`${d.items.length} rows returned in ${d.ms} ms · ${capacity}${more ? " · additional page" : ""}${safetyNote ? ` · ${safetyNote}` : ""}`);
      } else if (d.items.length === 0) setMessage(`Statement executed in ${d.ms} ms.`);
      setHistory(remember(statement, paramsText));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="page-header">
        <div className="mr-auto min-w-0">
          <div className="truncate text-[11px] text-muted">{connection?.name} / Queries</div>
          <h1 className="truncate text-[20px] font-semibold leading-tight">{existing?.name ?? `Query ${id.split(":")[1]}`}</h1>
        </div>
        <span className="badge bg-raised text-muted">PartiQL · {readOnly ? "SELECT only" : "Read / write"}</span>
        <button onClick={() => { setPilotLoaded(true); setPilotOpen((open) => !open); }} aria-pressed={pilotOpen} title="Toggle DyanoPilot" className={pilotOpen ? "btn-primary" : "btn"}><Sparkles size={13} />DyanoPilot</button>
        <button onClick={explain} disabled={busy || analyzing || !isSelect(text.trim())} title="Analyze likely DynamoDB access path without running the query" className="btn">{analyzing ? "Analyzing…" : "Explain (estimate)"}</button>
        <button onClick={() => { setText(""); setDraft(id, ""); }} className="btn"><Eraser size={13} />Clear</button>
        <button onClick={openExport} disabled={!isSelect(text.trim())} title="Export every row this SELECT returns" className="btn"><Download size={13} />Export</button>
        <button onClick={() => setSaving(true)} disabled={!text.trim()} className="btn"><Bookmark size={13} />{existing ? "Update" : "Save"}</button>
        <select value="" onChange={(e) => {
          if (!e.target.value) return;
          const entry = history[Number(e.target.value)];
          if (!entry) return;
          setText(entry.statement); setDraft(id, entry.statement);
          setParamsText(entry.parameters); setQueryParams(id, entry.parameters);
        }} className="max-w-[260px]">
          <option value="">History ({history.length})…</option>
          {history.map((h, i) => <option key={i} value={String(i)}>{h.statement.replace(/\s+/g, " ").slice(0, 80)}{h.parameters ? ` · ${h.parameters}` : ""}</option>)}
        </select>
        <button onClick={() => run()} disabled={busy} title="Run (Ctrl+Enter)" className="btn-primary"><Play size={13} />Run</button>
      </div>
      <div className="flex min-h-0 flex-1 gap-3.5 px-5 pb-4">
      <div ref={splitHost} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="card flex shrink-0 flex-col overflow-hidden">
      <div style={{ height: editorHeight }} className="min-h-[90px] shrink-0 overflow-hidden">
        <Suspense fallback={<div className="p-2 text-muted">Loading editor…</div>}>
          <SqlEditor value={text} onChange={(v) => { setText(v); setDraft(id, v); setAnalysis(null); }} onRun={() => run()} />
        </Suspense>
      </div>
      <div role="separator" aria-label="Resize query editor" aria-orientation="horizontal" tabIndex={0}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          resizeEditor(editorHeight + e.movementY);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); resizeEditor(editorHeight + (e.key === "ArrowUp" ? -20 : 20)); }
        }}
        className="h-1.5 shrink-0 cursor-row-resize touch-none border-y border-border bg-raised hover:bg-accent/30 focus:bg-accent/30" />
      <div className="flex items-center gap-2.5 px-3 py-2">
        <span className="section-label">Parameters</span>
        <input className="min-w-[160px] flex-1 font-mono text-[12px]" placeholder='Parameters for ? placeholders, e.g. ["abc", 42]' value={paramsText} onChange={(e) => { setParamsText(e.target.value); setQueryParams(id, e.target.value); }} />
        <label className="flex items-center gap-1.5 text-muted" title="Applies to each request; Load more may issue more requests. This is not a total capacity cap.">Page size
          <select value={limit} onChange={(e) => {
            const size = Number(e.target.value);
            setLimit(size);
            try { localStorage.setItem(PAGE_SIZE_KEY, String(size)); } catch { /* storage unavailable */ }
          }}>{PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}</select>
        </label>
      </div>
      </div>

      {error && <div className="rounded-md bg-danger/15 px-3 py-1.5 text-danger">{error}</div>}
      {message && <div className={`${message.includes("Potential full-table scan") || message.includes("Could not ") ? "bg-warn/15 text-warn" : "bg-accent/15 text-accent"} rounded-md px-3 py-1.5`}>{message}</div>}
      {analysis && (
        <div className={`rounded-md px-3 py-2 text-[12px] ${analysis.likelyScan ? "bg-warn/15 text-warn" : "bg-accent/15 text-accent"}`} aria-live="polite">
          <div className="font-semibold">Best-effort local analysis · not a DynamoDB EXPLAIN plan · query was not executed</div>
          <div>Table: {analysis.table} · {analysis.accessPath ? `Likely keyed access via ${analysis.accessPath}.` : "No partition-key equality recognized; a scan is likely."}</div>
          {analysis.likelyScan && <div>Inspect the key condition before running; page size is per request and does not cap total read capacity.</div>}
        </div>
      )}

      <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1.5">
        <span className="text-[12px] font-semibold">Results</span>
        <div className="segmented">
          {([["table", Table], ["json", Braces], ["tree", ListTree], ["documents", FileText]] as const).map(([v, Icon]) => (
            <button key={v} title={`${v[0].toUpperCase()}${v.slice(1)} view`} aria-label={`${v} result view`} aria-pressed={view === v} onClick={() => setView(v)} className={`segment ${view === v ? "segment-on" : ""}`}><Icon size={13} /></button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <ResultViewer view={view} items={items} keyNames={[]} selected={selected} onSelect={setSelected} onOpen={(i) => setViewing(items[i])} />
      </div>

      <div className="flex items-center justify-between border-t border-border px-3 py-1.5 text-[11px]">
        <span className="text-muted">{items.length.toLocaleString()} row{items.length === 1 ? "" : "s"}{nextToken ? " · more available" : ""} · page size {limit} per request · Ctrl+Enter to run</span>
        <button onClick={() => run(true)} disabled={!nextToken || busy} className="btn-ghost"><ChevronsDown size={13} />Load more</button>
      </div>
      </div>

      <Suspense fallback={null}>
        {exportSrc && <ExportDialog source={exportSrc} name="query-results" onClose={() => setExportSrc(null)} />}
        {saving && <SaveQueryDialog statement={text} parameters={(() => {
          try {
            if (!paramsText.trim()) return undefined;
            const parsed = JSON.parse(paramsText);
            return Array.isArray(parsed) ? parsed : undefined;
          } catch { return undefined; }
        })()} existing={existing} onSave={saveQuery} onClose={() => setSaving(false)} />}
      </Suspense>
      {viewing && <ItemEditor initial={viewing} isNew={false} readOnly onSave={async () => null} onClose={() => setViewing(null)} />}
      </div>
      <aside className={`${pilotOpen ? "flex" : "hidden"} card min-h-0 w-[340px] max-w-[45vw] shrink-0 flex-col overflow-hidden`} aria-label="DyanoPilot assistant">
        {pilotLoaded && <Suspense fallback={<div className="p-3 text-muted">Loading DyanoPilot…</div>}>
          <DyanoPilot
            query={text}
            tables={tables}
            connectionName={connection?.name}
            region={connection?.region}
            onApply={(suggestion) => { setText(suggestion); setDraft(id, suggestion); setAnalysis(null); }}
          />
        </Suspense>}
      </aside>
      </div>
    </div>
  );
}
