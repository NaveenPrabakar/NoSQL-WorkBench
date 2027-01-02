import { useEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import type { ImportPreview, UploadInfo } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { DataGrid } from "../items/DataGrid";
import { fmtBytes, useJob } from "./useJob";
import { useApp } from "../../stores/app";

export function ImportDialog({ table, onClose, onDone }: { table: string; onClose: () => void; onDone: () => void }) {
  const mongo = useApp((s) => s.connection?.engine === "mongodb");
  const redis = useApp((s) => s.connection?.engine === "redis");
  const [file, setFile] = useState<UploadInfo | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const { job, error, setError, track, cancel } = useJob();
  const running = job?.state === "running";
  const notified = useRef(false);
  useEffect(() => { if (job && job.state !== "running" && !notified.current) { notified.current = true; onDone(); } }, [job, onDone]);

  async function choose() {
    setError(null); setBusy(true); setPreview(null);
    const r = await studio.pickImportFile();
    if (!r.ok) { setBusy(false); return setError(r.error); }
    if (!r.data) return setBusy(false);
    setFile(r.data);
    const p = await studio.previewImport(r.data.uploadId, table);
    setBusy(false);
    if (!p.ok) return setError(p.error);
    setPreview(p.data);
  }
  async function start() {
    if (!file || !preview) return;
    const n = preview.checked - preview.invalid;
    const collision = redis ? "Existing Redis keys are skipped. Expiration durations start when each key is imported." : mongo ? "Existing identifiers are skipped. New documents receive an identifier when needed." : preview.format === "sql"
      ? "PartiQL INSERT rejects items whose key already exists."
      : "Items whose key already exists will be OVERWRITTEN.";
    if (!confirm(`Write ${preview.truncated ? "at least " : ""}${n.toLocaleString()} items into "${table}"?\n\n${collision}`)) return;
    const r = await studio.startImport(file.uploadId, table);
    if (!r.ok) return setError(r.error);
    notified.current = false;
    track(r.data.jobId);
  }

  const valid = preview ? preview.checked - preview.invalid : 0;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50">
      <div className="flex max-h-[85vh] w-[680px] flex-col border border-border bg-panel shadow-xl">
        <div className="flex items-center justify-between border-b border-border bg-raised px-3 py-1.5 font-medium">
          Import into “{table}”
          <button onClick={onClose} disabled={running} className="rounded-sm p-0.5 hover:bg-border"><X size={14} /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
          <div className="text-muted">{redis ? "Accepts Redis transfer records in JSON or JSON Lines. Existing keys are skipped. Each record is limited to 1 MiB and 5,000 entries."
            : mongo
            ? "Accepts JSON, JSON Lines, or concatenated BSON documents. Extended JSON preserves MongoDB types. Imports insert new documents and skip duplicate identifiers."
            : "Accepts JSON, JSON Lines, concatenated BSON documents, or one DynamoDB PartiQL INSERT INTO … VALUE statement per line. Each record must include this table's key attributes. SQL imports are restricted to INSERT statements for this table."}</div>
          <div className="flex items-center gap-3">
            <button onClick={choose} disabled={busy || running} className="flex items-center gap-1 rounded-sm border border-border bg-raised px-3 py-1.5 hover:bg-border/60"><Upload size={13} />{file ? "Choose a different file…" : "Choose file…"}</button>
            {file && <span>{file.name} <span className="text-muted">({fmtBytes(file.size)})</span></span>}
            {busy && <span className="text-muted">Reading…</span>}
          </div>

          {preview && (
            <div className="space-y-2">
              <div>
                <span className="text-ok">{valid.toLocaleString()}{preview.truncated ? "+" : ""} valid</span>
                {preview.invalid > 0 && <span className="text-danger"> · {preview.invalid.toLocaleString()} will be skipped</span>}
                <span className="text-muted"> · {preview.format.toUpperCase()}{preview.truncated ? " · checked the first 10,000 items" : ""}</span>
              </div>
              {preview.problems.length > 0 && <ul className="list-disc rounded-sm bg-danger/10 p-2 pl-6 text-[12px] text-danger">{preview.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
              {preview.sample.length > 0 && <div className="max-h-[200px] overflow-auto border border-border"><DataGrid items={preview.sample} keyNames={[]} selected={null} onSelect={() => {}} onOpen={() => {}} /></div>}
            </div>
          )}

          {job && (
            <div className="space-y-1.5 rounded-sm border border-border bg-bg/40 p-3">
              <div>{job.state === "running" ? "Importing…" : job.state === "done" ? "Import complete" : job.state === "cancelled" ? "Cancelled" : "Import failed"}
                {" "}<span className="text-muted">{job.rows.toLocaleString()} written{job.skipped ? ` · ${job.skipped.toLocaleString()} skipped` : ""}{job.failed ? ` · ${job.failed.toLocaleString()} failed` : ""}</span></div>
              {running && <div className="h-1.5 overflow-hidden rounded-sm bg-border"><div className="h-full w-1/3 animate-pulse bg-accent" /></div>}
              {job.note && <div className="text-[12px] text-muted">First problem: {job.note}</div>}
              {job.error && <div className="text-danger">{job.error}</div>}
            </div>
          )}
          {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-border p-2">
          {running && <button onClick={cancel} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">Cancel import</button>}
          {!running && !job && <button onClick={start} disabled={!preview || valid === 0} className="rounded-sm bg-accent px-4 py-1.5 text-on-accent">Import {valid ? valid.toLocaleString() + (preview?.truncated ? "+" : "") : ""} items</button>}
          {!running && <button onClick={onClose} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">Close</button>}
        </div>
      </div>
    </div>
  );
}
