import { useCallback, useEffect, useMemo, useState } from "react";
import { RotateCcw, Trash2, Search } from "lucide-react";
import type { OpEntry, OpKind, OpList } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";

const LABEL: Record<OpKind, string> = {
  "connection.open": "Connect", "connection.close": "Disconnect", "log.clear": "Log cleared",
  "item.put": "Write item", "item.delete": "Delete item", "item.restore": "Restore item", "statement.write": "PartiQL write", import: "Import",
  "schema.createTable": "Create table", "schema.alterTable": "Alter table", "schema.deleteTable": "Delete table",
  "schema.backup": "Manage backup", "schema.restore": "Restore table", "schema.pitr": "Change PITR",
};
const GROUPS = [["all", "All"], ["data", "Data changes"], ["schema", "Schema changes"], ["import", "Imports"], ["connection", "Connections"], ["failed", "Failures"]] as const;
type Group = (typeof GROUPS)[number][0];
const DATA_KINDS: OpKind[] = ["item.put", "item.delete", "item.restore", "statement.write"];
const inGroup = (e: OpEntry, g: Group) =>
  g === "all" ? true : g === "failed" ? !e.ok : g === "data" ? DATA_KINDS.includes(e.kind) : g === "schema" ? e.kind.startsWith("schema.") : g === "import" ? e.kind === "import" : e.kind.startsWith("connection.") || e.kind === "log.clear";

const th = "sticky top-0 border-b border-border bg-raised px-3 py-2 text-left text-[11px] font-semibold text-muted";
const td = "max-w-[280px] truncate whitespace-nowrap border-b border-border px-3 py-2";
const fmtTime = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" });

export function OperationLog({ active }: { active: boolean }) {
  const connection = useApp((s) => s.connection);
  const [data, setData] = useState<OpList | null>(null);
  const [group, setGroup] = useState<Group>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(300);
  const [selId, setSelId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await studio.listOperations(limit);
    if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
  }, [limit]);
  // Tabs stay mounted while hidden, so only poll while this one is showing.
  useEffect(() => {
    if (!active) return;
    load();
    const t = window.setInterval(load, 2500);
    return () => window.clearInterval(t);
  }, [active, load]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.entries ?? []).filter((e) => inGroup(e, group) && (!needle || [e.summary, e.table, e.connection.name, e.kind, e.error].some((v) => v?.toLowerCase().includes(needle))));
  }, [data, group, q]);
  const sel = data?.entries.find((e) => e.id === selId) ?? null;

  const restored = !!sel && !!data?.entries.some((x) => x.ok && x.details?.restoredFrom === sel.id);
  const sameConn = !!connection && !!sel && (connection.id === sel.connection.id || (connection.name === sel.connection.name && connection.region === sel.connection.region));
  const blocked = !connection ? "Connect first." : connection.readOnly ? "This connection is read-only." : sel && !sameConn ? `Connect to “${sel.connection.name}” (${sel.connection.region}) first.` : null;

  async function restore() {
    if (!sel?.restorable) return;
    const key = JSON.stringify(sel.details?.key);
    const msg = sel.restorable === "put"
      ? `Write the previous version of ${key} back into “${sel.table}”?\n\nThis replaces whatever the item contains now.`
      : `Delete ${key} from “${sel.table}”?\n\nThis undoes the write that created it.`;
    if (!confirm(msg)) return;
    setError(null); setNotice(null);
    const r = await studio.restoreOperation(sel.id);
    if (!r.ok) return setError(r.error);
    setNotice("Done. The restore itself is now in the log.");
    load();
  }
  async function clear() {
    if (!confirm("Clear the whole operation log?\n\nIt is your record of what was changed, and it also holds the copies used for restoring items. This can't be undone.")) return;
    const r = await studio.clearOperations();
    if (!r.ok) return setError(r.error);
    setSelId(null); load();
  }

  const { before, after, ...rest } = sel?.details ?? {};
  const block = (label: string, value: unknown, tone: string) => value == null ? null : (
    <div>
      <div className="section-label mb-1">{label}</div>
      <pre className={`overflow-auto rounded-lg p-2.5 font-mono text-[12px] ${tone}`}>{JSON.stringify(value, null, 2)}</pre>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="page-header">
        <div className="mr-auto">
          <div className="text-[11px] text-muted">{connection?.name ?? "NoSQL Studio"}</div>
          <h1 className="text-[20px] font-semibold leading-tight">Operation log</h1>
        </div>
        <span className="text-[12px] text-muted">{rows.length.toLocaleString()} shown{data ? ` of ${data.total.toLocaleString()}` : ""}</span>
        <button onClick={clear} className="btn-ghost"><Trash2 size={13} />Clear log…</button>
      </div>

      <div className="flex min-h-0 flex-1 gap-3.5 px-5 pb-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter" className="segmented flex-wrap">
              {GROUPS.map(([v, l]) => <button key={v} aria-pressed={group === v} onClick={() => setGroup(v)} className={`segment ${group === v ? "segment-on" : ""}`}>{l}</button>)}
            </div>
            <div className="relative min-w-[160px] flex-1"><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" /><input aria-label="Search the log" className="w-full pl-8" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </div>
          {data?.logError && <div className="rounded-lg bg-danger/15 px-3 py-1.5 text-danger">The log could not be written ({data.logError}). Changes are still going through, but they are not being recorded.</div>}
          {error && <div className="rounded-lg bg-danger/15 px-3 py-1.5 text-danger">{error}</div>}

          <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-auto">
              {rows.length === 0 ? <div className="grid h-full place-items-center p-6 text-muted">{data?.total ? "Nothing matches that filter." : "Nothing recorded yet. Changes you make to data or schema will show up here."}</div> : (
                <table className="w-full border-collapse text-[12px]">
                  <thead><tr><th className={th}>Time</th><th className={th}>Action</th><th className={th}>What happened</th><th className={th}>Table</th><th className={th}>Result</th></tr></thead>
                  <tbody>{rows.map((e) => (
                    <tr key={e.id} onClick={() => { setSelId(e.id); setNotice(null); }} className={`cursor-default ${e.id === selId ? "bg-accent/15" : "hover:bg-raised/60"}`}>
                      <td className={td}>{fmtTime(e.at)}</td><td className={td}>{LABEL[e.kind]}</td>
                      <td className={td} title={e.summary}>{e.summary}</td><td className={td}>{e.table ?? ""}</td>
                      <td className={td}><span className={`badge ${e.ok ? "bg-ok/15 text-ok" : "bg-danger/15 text-danger"}`}>{e.ok ? "OK" : "FAILED"}</span></td>
                    </tr>))}</tbody>
                </table>
              )}
            </div>
            {data && data.total > data.entries.length && <button onClick={() => setLimit(limit + 300)} className="border-t border-border py-1.5 text-muted hover:text-fg">Show older entries ({(data.total - data.entries.length).toLocaleString()} more)</button>}
          </div>
        </div>

        {sel && (
          <div role="region" aria-label="Log entry" className="card flex w-[360px] max-w-[40%] shrink-0 flex-col gap-3 overflow-auto p-4">
            <div>
              <div className="break-words text-[14px] font-semibold">{sel.summary}</div>
              <div className="mt-0.5 text-[11px] text-muted">{fmtTime(sel.at)} · {sel.connection.name} ({sel.connection.region}) · {LABEL[sel.kind]}{sel.table ? ` · ${sel.table}` : ""}{sel.ms != null ? ` · ${sel.ms} ms` : ""}</div>
              {sel.error && <div className="mt-1 text-danger">{sel.error}</div>}
              {typeof sel.details?.note === "string" && <div className="mt-1 text-[12px] text-warn">{sel.details.note}</div>}
            </div>
            {sel.details && (
              <div data-testid="log-details" className="space-y-3">
                {block("Before", before, "bg-danger/10")}
                {block("After", after, "bg-accent/10")}
                {Object.keys(rest).length > 0 && block("Details", rest, "bg-bg")}
              </div>
            )}
            {sel.restorable && sel.ok && (restored
              ? <span className="self-start rounded-md bg-ok/15 px-2 py-1 text-ok">Restored</span>
              : <button onClick={restore} disabled={!!blocked} title={blocked ?? undefined} className="btn-primary self-start"><RotateCcw size={13} />{sel.restorable === "put" ? "Restore previous version" : "Undo (remove this item)"}</button>)}
            {sel.restorable && sel.ok && !restored && blocked && <div className="text-[12px] text-muted">{blocked}</div>}
            {notice && <div className="rounded-md bg-ok/15 p-2 text-ok">{notice}</div>}
          </div>
        )}
      </div>
      <div className="border-t border-border px-5 py-1.5 text-[11px] text-muted">Kept on this computer (in Docker: the data volume). It includes item contents so changes can be restored, and keeps the most recent entries only.</div>
    </div>
  );
}
