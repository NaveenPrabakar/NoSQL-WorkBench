import { RedisKeyEditor } from "./RedisKeyEditor";
import { RedisValueView } from "./RedisValueView";
import { useEffect, useState } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import type { RedisKeyDetails, RedisKeyRef } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { redisKeyLabel } from "../browser/redisBrowserState";

export function RedisKeyTab({ item }: { item: RedisKeyRef }) {
  const readOnly = useApp((s) => s.connection?.readOnly ?? true);
  const [editor, setEditor] = useState<"edit" | "delete" | null>(null);
  const database = useApp((s) => s.connection?.redis?.database);
  const [details, setDetails] = useState<RedisKeyDetails | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setDetails(undefined); setError(null);
    void studio.redisDescribe(item.key).then((result) => {
      if (cancelled) return;
      if (result.ok) setDetails(result.data); else setError(result.error);
    }).catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [item, database, refresh]);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-4">
      <div className="mb-4 flex items-center gap-2">
        <KeyRound size={18} className="text-accent" />
        <h1 className="min-w-0 flex-1 break-all font-mono text-base font-semibold">{redisKeyLabel(item)}</h1>
        <button aria-label="Refresh key details" title="Refresh key details" onClick={() => setRefresh((n) => n + 1)} className="rounded border border-border p-1.5 hover:bg-raised"><RefreshCw size={14} /></button>
      </div>
      {error ? <p role="alert" className="text-danger">{error}</p> : details === undefined ? <p className="text-muted">Loading key details…</p> :
        details === null ? <p className="text-muted">This key no longer exists. Refresh the key list to continue.</p> :
          <dl className="grid max-w-lg grid-cols-[120px_1fr] gap-x-3 gap-y-2 rounded border border-border bg-raised p-3">
            <dt className="text-muted">Database</dt><dd>{database ?? 0}</dd>
            <dt className="text-muted">Type</dt><dd>{details.type}</dd>
            <dt className="text-muted">Size</dt><dd>{details.size === undefined ? "Unavailable" : `${details.size.toLocaleString()} ${details.type === "string" ? "bytes" : "entries"}`}</dd>
            <dt className="text-muted">Expiration</dt><dd>{details.expiration.kind === "persistent" ? "No expiration" : `${details.expiration.ttlMs.toLocaleString()} ms remaining`}</dd>
          </dl>}
      {details && details.type !== "unsupported" && !readOnly && <div className="mt-3 flex gap-2">
        <button onClick={() => setEditor("edit")} className="rounded border border-border px-3 py-1">Edit value</button>
        <button onClick={() => setEditor("delete")} className="rounded border border-border px-3 py-1 text-danger">Delete key</button>
      </div>}
      {editor && <RedisKeyEditor itemKey={item.key} mode={editor} onClose={() => setEditor(null)} onChanged={() => setRefresh((n) => n + 1)} />}
      {details && (details.type === "unsupported" ? <p className="mt-4 text-muted">This Redis key type is not supported.</p> : <RedisValueView keyBytes={item.key} type={details.type} refresh={refresh} />)}
    </div>
  );
}
