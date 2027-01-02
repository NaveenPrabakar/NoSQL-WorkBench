import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { TableDetails } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { refreshTable } from "../../lib/queryClient";
import { useApp } from "../../stores/app";
import { AddIndexDialog } from "./AddIndexDialog";
import { ConfirmByTyping } from "./ConfirmByTyping";

const badge = (status?: string) => (
  <span className={`rounded-sm px-1.5 py-0.5 text-[11px] ${!status || status === "ACTIVE" ? "bg-ok/15 text-ok" : "bg-accent/15 text-accent"}`}>{status ?? "ACTIVE"}</span>
);
const th = "border-b border-border bg-raised px-3.5 py-2 text-left text-[11px] font-semibold text-muted";
const td = "border-b border-border px-3.5 py-2.5";

export function IndexesPanel({ table, details }: { table: string; details: TableDetails }) {
  const allow = useApp((s) => s.connection?.allowSchemaChanges ?? false);
  const [adding, setAdding] = useState(false);
  const [dropping, setDropping] = useState<string | null>(null);
  const why = 'Turn on "Allow schema changes" for this connection to edit indexes.';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-semibold">Secondary indexes</h2>
        {!allow && <span className="text-[12px] text-muted">{why}</span>}
        <button onClick={() => setAdding(true)} disabled={!allow} title={allow ? "Add a global secondary index" : why} className="btn-primary"><Plus size={13} />Add index…</button>
      </div>
      {details.indexes.length === 0 ? <div className="text-muted">No secondary indexes.</div> : (
        <div className="card overflow-x-auto"><table className="w-full border-collapse text-[12px]">
          <thead><tr><th className={th}>Name</th><th className={th}>Type</th><th className={th}>Keys</th><th className={th}>Projection</th><th className={th}>Status</th><th className={`${th} w-10`} /></tr></thead>
          <tbody>{details.indexes.map((i) => (
            <tr key={i.name}>
              <td className={td}>{i.name}</td><td className={td}>{i.kind}</td>
              <td className={td}>{i.keys.map((k) => `${k.name} (${k.type === "HASH" ? "PK" : "SK"})`).join(", ")}</td>
              <td className={td}>{i.projection ?? "—"}</td>
              <td className={td}>{badge(i.status)}{i.backfilling && <span className="ml-1 text-[11px] text-muted">backfilling</span>}</td>
              <td className={`${td} text-center`}>{i.kind === "GSI" && allow && (
                <button aria-label={`Delete index ${i.name}`} title="Delete this index" onClick={() => setDropping(i.name)} className="rounded-sm p-1 text-muted hover:bg-border hover:text-danger"><Trash2 size={13} /></button>)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      <div className="text-[12px] text-muted">Local secondary indexes are fixed when a table is created. They can't be added or removed afterwards.</div>

      {adding && <AddIndexDialog table={table} details={details} onClose={() => setAdding(false)} />}
      {dropping && (
        <ConfirmByTyping title={`Delete index ${dropping}`} expected={dropping} action="Delete index" onClose={() => setDropping(null)}
          message={<>Queries that use <b>{dropping}</b> will stop working. Your items are not affected, but rebuilding the index later takes time on a big table.</>}
          onRun={async (typed) => {
            const res = await studio.alterTable(table, { kind: "deleteGsi", indexName: dropping, confirmName: typed });
            if (!res.ok) return res.error;
            refreshTable(table);
            return null;
          }} />
      )}
    </div>
  );
}
