import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CassandraColumn } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { cassandraPrimaryKey, cassandraTableLabel, type CassandraTableRef } from "../browser/cassandraBrowserState";
import { CassandraRows } from "./CassandraRows";

const KIND: Record<CassandraColumn["kind"], string> = { "partition-key": "Partition key", "clustering-key": "Clustering key", static: "Static", regular: "Regular" };

export function CassandraTableTab({ item }: { item: CassandraTableRef }) {
  const session = useApp((s) => s.cassandraSession);
  const [view, setView] = useState<"schema" | "rows">("schema");
  const [openedRows, setOpenedRows] = useState(false); // the editor is created on first use, then kept with its results
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["cassandra", session, "schema", item.keyspace, item.table],
    queryFn: async () => {
      const res = await studio.cassandraDescribeTable(item.keyspace, item.table);
      if (!res.ok) throw new Error(res.error);
      return res.data;
    },
  });

  return (
    <div className="min-h-0 flex-1 overflow-auto p-4">
      <div className="flex items-center gap-3">
        <h2 className="text-base font-semibold">{cassandraTableLabel(item)}</h2>
        <button disabled={isFetching} onClick={() => void refetch()} className="rounded-sm border border-border px-2 py-0.5 hover:bg-raised">Refresh schema</button>
      </div>
      <div role="tablist" aria-label="Table views" className="mt-3 flex gap-1 border-b border-border">
        {(["schema", "rows"] as const).map((value) => (
          <button key={value} role="tab" aria-selected={view === value} onClick={() => { setView(value); if (value === "rows") setOpenedRows(true); }}
            className={`px-3 py-1 ${view === value ? "border-b-2 border-accent font-medium" : "text-muted hover:bg-raised"}`}>{value === "schema" ? "Schema" : "Rows"}</button>
        ))}
      </div>
      {/* A failed refresh hides the old columns: the table may have been dropped or changed. */}
      {error ? <p role="alert" className="mt-3 text-danger">{error.message}</p> : !data ? <p className="mt-3 text-muted">Loading…</p> : <>
        <div className={view === "schema" ? "" : "hidden"}>
        <code data-testid="cassandra-primary-key" className="mt-3 block break-words rounded bg-raised px-2 py-1 font-mono">{cassandraPrimaryKey(data.columns)}</code>
        <table className="mt-3 w-full border-collapse text-left">
          <thead><tr className="border-b border-border text-muted">
            <th className="py-1 pr-4 font-medium">Column</th><th className="pr-4 font-medium">Type</th><th className="pr-4 font-medium">Kind</th><th className="font-medium">Clustering order</th>
          </tr></thead>
          <tbody>{data.columns.map((column) => <tr key={column.name} className="border-b border-border">
            <td className="py-1 pr-4 font-mono">{column.name}</td>
            <td className="pr-4 font-mono">{column.type}</td>
            <td className="pr-4">{KIND[column.kind]}</td>
            <td>{column.kind === "clustering-key" ? column.order : ""}</td>
          </tr>)}</tbody>
        </table>
        </div>
        {openedRows && <div className={view === "rows" ? "" : "hidden"}><CassandraRows item={item} columns={data.columns} /></div>}
      </>}
    </div>
  );
}
