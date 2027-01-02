import { useState } from "react";
import { Download, X } from "lucide-react";
import type { ExportFormat, ExportSource } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useTableDetails } from "../../hooks/useTableDetails";
import { estimateReadCapacity } from "../../lib/readEstimate";
import { fmtBytes, useJob } from "./useJob";

const FORMATS: [ExportFormat, string][] = [
  ["json", "JSON (one array)"],
  ["jsonl", "JSON Lines (one item per line)"],
  ["csv", "CSV (nested values become JSON text)"],
  ["bson", "BSON (concatenated documents)"],
  ["sql", "DynamoDB PartiQL INSERT script"],
];

export function ExportDialog({ source, name, onClose }: { source: ExportSource; name: string; onClose: () => void }) {
  const mongo = source.kind === "mongo";
  const redis = source.kind === "redis";
  const { data: tableDetails } = useTableDetails(source.kind === "query" ? source.request.table : null);
  const [format, setFormat] = useState<ExportFormat>("json");
  const [maxRows, setMaxRows] = useState(redis ? "1000" : mongo ? "10000" : "");
  const [saved, setSaved] = useState(false);
  const { job, error, setError, track, cancel, reset } = useJob();
  const running = job?.state === "running";
  const scanEstimate = source.kind === "query" && source.request.mode === "scan" ? estimateReadCapacity(tableDetails?.sizeBytes) : null;

  async function start() {
    setError(null); setSaved(false);
    const n = maxRows.trim() ? Number(maxRows) : undefined;
    if (redis && (n === undefined || n > 100_000)) return setError("Set a limit of at most 100,000 keys.");
    if (mongo && (n === undefined || n > 1_000_000)) return setError("Set a limit of at most 1,000,000 documents.");
    if (n !== undefined && (!Number.isInteger(n) || n < 1)) return setError("Max rows must be a whole number, or blank for everything.");
    if (n === undefined) {
      const estimate = scanEstimate
        ? `Rough whole-table baseline: ${scanEstimate.toLocaleString()} RCU at eventual consistency.`
        : "A reliable capacity estimate is unavailable for this export.";
      if (!confirm(`This export reads every page until all matching rows are read. It can consume substantial read capacity.\n\n${estimate}\nFilters don't reduce capacity; table size may be stale and item-level rounding can increase actual usage. Continue?`)) return;
    }
    const r = await studio.startExport({ source, format, name, maxRows: n });
    if (!r.ok) return setError(r.error);
    track(r.data.jobId);
  }
  async function save() {
    if (!job) return;
    const r = await studio.saveExport(job.id);
    if (!r.ok) setError(r.error); else if (r.data.saved) setSaved(true);
  }

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50">
      <div className="w-[520px] border border-border bg-panel shadow-xl">
        <div className="flex items-center justify-between border-b border-border bg-raised px-3 py-1.5 font-medium">
          Export {source.kind === "query" || mongo || redis ? `“${name}”` : "query results"}
          <button onClick={onClose} disabled={running} className="rounded-sm p-0.5 hover:bg-border"><X size={14} /></button>
        </div>
        <div className="space-y-3 p-4">
          <div className="text-muted">
            {redis ? "Exports keys matching the current pattern as typed records. Stream entries retain IDs, but consumer groups and pending state are not included. Oversized or changing keys are reported as failed."
              : mongo ? "Exports documents matching the current filter, sort, and projection. Extended JSON preserves BSON types."
              : <>{source.kind === "query" ? "Exports every item matching the current scan or query, across all pages." : "Exports every row this SELECT returns, across all pages."}{" "}
                A large export uses read capacity. Max rows caps exported results, not total items evaluated or capacity consumed.</>}
          </div>
          {source.kind === "query" && source.request.mode === "scan" && (
            <div className="rounded-sm bg-amber-500/10 p-2 text-[12px] text-amber-500">
              This export scans evaluated items; filters don't reduce reads. Approximate whole-table size: {tableDetails?.sizeBytes == null ? "unknown" : `${(tableDetails.sizeBytes / 1024 / 1024).toFixed(1)} MB`}
              {scanEstimate != null && <> · rough baseline {scanEstimate.toLocaleString()} RCU at eventual consistency</>}
              . AWS table statistics can be about 6 hours old; actual usage may be higher due to per-item rounding.
            </div>
          )}
          {format === "sql" && <div className="rounded-sm bg-amber-500/10 p-2 text-[12px] text-amber-500">PartiQL cannot represent DynamoDB binary attributes. This format exports INSERT statements for the selected table; unsupported values stop the export with an error.</div>}
          <div className="grid grid-cols-[1fr_130px] gap-3">
            <label><span className="text-muted">Format</span>
              <select className="mt-0.5 w-full" value={format} disabled={running} onChange={(e) => setFormat(e.target.value as ExportFormat)}>{FORMATS.filter(([v]) => redis ? ["json", "jsonl"].includes(v) : !mongo || ["json", "jsonl", "bson"].includes(v)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </label>
            <label><span className="text-muted">{redis ? "Max keys" : "Max rows"}</span><input className="mt-0.5 w-full" placeholder="all" disabled={running} value={maxRows} onChange={(e) => setMaxRows(e.target.value)} /></label>
          </div>

          {job && (
            <div className="space-y-1.5 rounded-sm border border-border bg-bg/40 p-3">
              <div>{job.state === "running" ? "Exporting…" : job.state === "done" ? "Export complete" : job.state === "cancelled" ? "Cancelled" : "Export failed"}
                {" "}<span className="text-muted">{job.rows.toLocaleString()} {redis ? "keys" : "rows"} · {fmtBytes(job.bytes)}{job.failed ? ` · ${job.failed.toLocaleString()} failed` : ""}{job.scanned != null && job.scanned > 0 ? ` · ${job.scanned.toLocaleString()} scanned` : ""}{job.capacity ? ` · ${job.capacity.toFixed(1)} RCU` : ""}</span></div>
              {running && <div className="h-1.5 overflow-hidden rounded-sm bg-border"><div className="h-full w-1/3 animate-pulse bg-accent" /></div>}
              {job.error && <div className="text-danger">{job.error}</div>}
              {job.note && <div className="text-muted">{job.note}</div>}
            </div>
          )}
          {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
          {saved && <div className="rounded-sm bg-ok/15 p-2 text-ok">Saved.</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-border p-2">
          {running && <button onClick={cancel} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">Cancel export</button>}
          {job?.state === "done" && <button onClick={save} className="flex items-center gap-1 rounded-sm bg-accent px-4 py-1.5 text-on-accent"><Download size={13} />Save file…</button>}
          {!running && <button onClick={() => { reset(); start(); }} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">{job ? "Export again" : "Start export"}</button>}
          {!running && <button onClick={onClose} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">Close</button>}
        </div>
      </div>
    </div>
  );
}
