import { lazy, Suspense, useRef, useState } from "react";
import {
  CASSANDRA_READ_CONSISTENCIES, quoteCqlIdentifier,
  type CassandraColumn, type CassandraQueryPage, type CassandraReadConsistency, type CassandraSelectRequest,
} from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { DataGrid } from "../items/DataGrid";
import type { CassandraTableRef } from "../browser/cassandraBrowserState";

const SqlEditor = lazy(() => import("../query/SqlEditor").then(({ SqlEditor }) => ({ default: SqlEditor })));

const PAGE_SIZES = [25, 50, 100, 500];
const MAX_KEPT_PAGES = 20;
type Page = { number: number; value: CassandraQueryPage };

const button = "rounded border border-border px-2 py-1 hover:bg-raised disabled:opacity-40";
const field = "rounded border border-border bg-panel px-2 py-1";

export function CassandraRows({ item, columns }: { item: CassandraTableRef; columns: CassandraColumn[] }) {
  const partition = columns.filter((column) => column.kind === "partition-key");
  const keyNames = columns.filter((column) => column.kind === "partition-key" || column.kind === "clustering-key").map((column) => column.name);

  const [mode, setMode] = useState<"browse" | "cql">("browse");
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [statement, setStatement] = useState(() => `SELECT * FROM ${quoteCqlIdentifier(item.keyspace)}.${quoteCqlIdentifier(item.table)}`);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [consistency, setConsistency] = useState<CassandraReadConsistency>(CASSANDRA_READ_CONSISTENCIES[0]);
  // The request that produced the pages: paging states are only valid for it, whatever the form says now.
  const [run, setRun] = useState<CassandraSelectRequest | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const generation = useRef(0); // a response for an older form is ignored

  // Only uses setters and the ref, so the editor may keep the copy from its first render.
  function reset() {
    generation.current++;
    setRun(null); setPages([]); setIndex(0); setError(null); setLoading(false); setSelected(null);
  }

  async function fetchPage(request: CassandraSelectRequest, number: number, previous: Page[]) {
    const current = generation.current;
    setLoading(true); setError(null);
    try {
      const result = await studio.cassandraSelect(request);
      if (current !== generation.current) return;
      if (!result.ok) setError(result.error);
      else {
        const updated = [...previous, { number, value: result.data }].slice(-MAX_KEPT_PAGES);
        setPages(updated); setIndex(updated.length - 1); setSelected(null);
      }
    } catch (e) { if (current === generation.current) setError(String(e)); }
    finally { if (current === generation.current) setLoading(false); }
  }

  const given = Object.fromEntries(partition.flatMap(({ name }) => (keys[name] ? [[name, keys[name]]] : [])));
  const browsing = Object.keys(given).length > 0;

  function execute() {
    reset();
    const request: CassandraSelectRequest = {
      ...item, consistency, pageSize,
      ...(mode === "cql" ? { statement } : browsing ? { partitionKey: given } : {}),
    };
    setRun(request);
    void fetchPage(request, 1, []);
  }

  const page = pages[index];
  function next() {
    if (!run || !page?.value.pagingState || loading) return;
    if (index + 1 < pages.length) { setIndex(index + 1); setSelected(null); return; }
    void fetchPage({ ...run, pagingState: page.value.pagingState }, page.number + 1, pages);
  }

  return (
    <div className="mt-3 space-y-3 text-xs">
      <div role="tablist" aria-label="Row query mode" className="flex gap-1">
        {(["browse", "cql"] as const).map((value) => (
          <button key={value} role="tab" aria-selected={mode === value} onClick={() => { if (mode !== value) { reset(); setMode(value); } }}
            className={`${button} ${mode === value ? "bg-raised font-medium" : "text-muted"}`}>{value === "cql" ? "CQL" : "Browse"}</button>
        ))}
      </div>

      {mode === "browse" ? (
        <form aria-label="Partition key" className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); execute(); }}>
          {partition.map(({ name, type }) => (
            <label key={name} className="flex flex-col gap-1">
              <span className="font-mono">{name} <span className="text-muted">{type}</span></span>
              <input value={keys[name] ?? ""} onChange={(e) => { reset(); setKeys({ ...keys, [name]: e.target.value }); }} className={`${field} font-mono`} />
            </label>
          ))}
          <button type="submit" disabled={loading} className={button}>{browsing ? "Read partition" : "First rows across partitions"}</button>
        </form>
      ) : (
        <div className="space-y-2">
          <div className="h-32 overflow-hidden rounded border border-border">
            <Suspense fallback={<p className="p-2 text-muted">Loading editor…</p>}>
              <SqlEditor value={statement} onChange={(value) => { reset(); setStatement(value); }} onRun={execute} />
            </Suspense>
          </div>
          <div className="flex items-center gap-3">
            <button disabled={loading || !statement.trim()} onClick={execute} className={button}>Run query</button>
            <span className="text-muted">One SELECT on this table · Ctrl+Enter runs · ALLOW FILTERING is not supported.</span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1">Page size
          <select value={pageSize} onChange={(e) => { reset(); setPageSize(Number(e.target.value)); }} className={field}>
            {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">Read consistency
          <select value={consistency} onChange={(e) => { reset(); setConsistency(e.target.value as CassandraReadConsistency); }} className={field}>
            {CASSANDRA_READ_CONSISTENCIES.map((level) => <option key={level} value={level}>{level}</option>)}
          </select>
        </label>
      </div>

      {error && <p role="alert" className="break-words text-danger">{error}</p>}
      {loading && <p className="text-muted">Loading rows…</p>}
      {page && <>
        <div className="max-h-[60vh] overflow-auto rounded border border-border" data-testid="cassandra-rows">
          {page.value.rows.length ? (
            <DataGrid items={page.value.rows} keyNames={keyNames.filter((name) => page.value.columns.some((column) => column.name === name))}
              columns={page.value.columns.map((column) => column.name)}
              columnTypes={Object.fromEntries(page.value.columns.map((column) => [column.name, column.type]))}
              selected={selected} onSelect={setSelected} onOpen={setSelected} />
          ) : <p className="p-3 text-muted">{page.value.pagingState ? "No rows on this page. There may be more on the next one." : "No rows."}</p>}
        </div>
        <div className="flex items-center gap-3">
          <button disabled={index === 0 || loading} onClick={() => { setIndex(index - 1); setSelected(null); }} className={button}>Previous</button>
          <span className="text-muted">Page {page.number}</span>
          <button disabled={!page.value.pagingState || loading} onClick={next} className={button}>Next</button>
          <span className="text-muted">{page.value.rowCount} rows · {page.value.ms} ms · sorting applies to this page only</span>
        </div>
      </>}
    </div>
  );
}
