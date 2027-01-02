import { lazy, Suspense, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTableDetails } from "../../hooks/useTableDetails";
import { useApp } from "../../stores/app";

const ItemsPanel = lazy(() => import("../items/ItemsPanel").then(({ ItemsPanel }) => ({ default: ItemsPanel })));
const IndexesPanel = lazy(() => import("../schema/IndexesPanel").then(({ IndexesPanel }) => ({ default: IndexesPanel })));
const DetailsPanel = lazy(() => import("../schema/DetailsPanel").then(({ DetailsPanel }) => ({ default: DetailsPanel })));

const SUBTABS = [["data", "Data"], ["indexes", "Indexes"], ["details", "Details"]] as const;

export function TableTab({ table }: { table: string }) {
  const [sub, setSub] = useState<(typeof SUBTABS)[number][0]>("data");
  const connectionName = useApp((s) => s.connection?.name);
  const { data, error, isLoading, isFetching, refetch } = useTableDetails(table);
  const settling = data && ((data.status && data.status !== "ACTIVE") || data.indexes.some((i) => i.status && i.status !== "ACTIVE"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="page-header">
        <div className="min-w-0">
          <div className="truncate text-[11px] text-muted">{connectionName} / Tables</div>
          <h1 className="truncate text-[20px] font-semibold leading-tight">{table}</h1>
        </div>
        {data?.status && <span className={`badge ${data.status === "ACTIVE" ? "bg-accent/15 text-accent" : "bg-warn/15 text-warn"}`}>{data.status}</span>}
        {data && <span className="badge bg-raised text-muted">{data.provisioned ? "Provisioned" : "On-demand"}</span>}
        <div className="ml-auto flex items-center gap-2 text-[12px] text-muted">
          {settling && <span className="text-accent">Table is updating, checking every few seconds…</span>}
          {sub !== "data" && <button onClick={() => refetch()} title="Refresh" aria-label="Refresh table details" className="icon-btn"><RefreshCw size={13} className={isFetching ? "animate-spin" : ""} /></button>}
          <div className="segmented">
            {SUBTABS.map(([id, label]) => (
              <button key={id} aria-pressed={sub === id} onClick={() => setSub(id)} className={`segment ${sub === id ? "segment-on" : ""}`}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      <Suspense fallback={<div className="grid min-h-0 flex-1 place-items-center text-muted">Loading…</div>}>
        {sub === "data" && <ItemsPanel table={table} />}
        {sub !== "data" && (
          <div className="min-h-0 flex-1 overflow-auto px-5 pb-4">
            {isLoading && <div className="text-muted">Loading…</div>}
            {error && <div className="text-danger">{(error as Error).message}</div>}
            {data && sub === "indexes" && <IndexesPanel table={table} details={data} />}
            {data && sub === "details" && <DetailsPanel table={table} details={data} />}
          </div>
        )}
      </Suspense>
    </div>
  );
}
