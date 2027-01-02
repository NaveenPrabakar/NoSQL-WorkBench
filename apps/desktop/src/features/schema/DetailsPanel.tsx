import { useState, type ReactNode } from "react";
import type { TableDetails } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { refreshTable } from "../../lib/queryClient";
import { useApp } from "../../stores/app";
import { btn, btnDanger } from "../../components/Modal";
import { BillingDialog } from "./BillingDialog";
import { TtlDialog } from "./TtlDialog";
import { DeleteTableDialog } from "./DeleteTableDialog";
import { RecoveryPanel } from "./RecoveryPanel";

const fmtBytes = (n?: number) => (n == null ? "—" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtKey = (k?: { name: string; attrType?: string }) => (k ? `${k.name} (${k.attrType ?? "?"})` : "—");

export function DetailsPanel({ table, details: d }: { table: string; details: TableDetails }) {
  const allow = useApp((s) => s.connection?.allowSchemaChanges ?? false);
  const [dialog, setDialog] = useState<"billing" | "ttl" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const why = 'Turn on "Allow schema changes" for this connection to manage tables and recovery.';

  const Edit = ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button onClick={onClick} disabled={!allow || disabled} title={allow ? undefined : why} className={`${btn} !py-0.5`}>{label}</button>
  );
  const Row = ({ k, children }: { k: string; children: ReactNode }) => (<><dt className="py-1 text-muted">{k}</dt><dd className="flex flex-wrap items-center gap-2 py-1">{children}</dd></>);
  const Card = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="card p-4">
      <h2 className="mb-2 font-semibold">{title}</h2>
      <dl className="grid grid-cols-[140px_1fr] items-center">{children}</dl>
    </section>
  );

  async function toggleProtection() {
    const next = !d.deletionProtection;
    if (!confirm(next ? `Turn ON deletion protection for "${table}"?` : `Turn OFF deletion protection for "${table}"? The table can then be deleted.`)) return;
    setError(null);
    const res = await studio.alterTable(table, { kind: "deletionProtection", enabled: next });
    if (!res.ok) return setError(res.error);
    refreshTable(table);
  }

  return (
    <div className="max-w-5xl space-y-3.5">
      {!allow && <div className="rounded-lg bg-raised px-3 py-2 text-[12px] text-muted">{why}</div>}
      {error && <div className="rounded-lg bg-danger/15 p-2 text-danger">{error}</div>}
      <div className="grid gap-3.5 lg:grid-cols-2">
        <Card title="Overview">
          <Row k="Status">{d.status ?? "—"}</Row>
          <Row k="Partition key">{fmtKey(d.keys.find((k) => k.type === "HASH"))}</Row>
          <Row k="Sort key">{fmtKey(d.keys.find((k) => k.type === "RANGE"))}</Row>
          <Row k="Item count">{d.itemCount?.toLocaleString() ?? "—"} <span className="text-[11px] text-muted">(DynamoDB refreshes this about every 6 hours)</span></Row>
          <Row k="Size">{fmtBytes(d.sizeBytes)}</Row>
          {d.arn && <Row k="ARN"><span className="break-all font-mono text-[12px]">{d.arn}</span></Row>}
        </Card>
        <Card title="Settings">
          <Row k="Capacity">{d.provisioned ? `Provisioned · ${d.provisioned.read} read / ${d.provisioned.write} write units` : d.billingMode === "PAY_PER_REQUEST" ? "On-demand" : "—"}<Edit label="Edit capacity…" onClick={() => setDialog("billing")} /></Row>
          <Row k="Time to live">{d.ttl ? (d.ttl.enabled ? `On · ${d.ttl.attribute}` : "Off") : "Unknown (no permission to read it)"}<Edit label="Edit TTL…" onClick={() => setDialog("ttl")} /></Row>
          <Row k="Deletion protection">{d.deletionProtection ? "On" : "Off"}<Edit label={d.deletionProtection ? "Turn off" : "Turn on"} onClick={toggleProtection} /></Row>
          <Row k="Streams">{d.streams?.enabled ? `On · ${d.streams.viewType}` : "Off"}</Row>
        </Card>
      </div>

      <div className="card p-4"><RecoveryPanel table={table} allow={allow} /></div>

      <div className="card border-danger/50 p-4">
        <div className="mb-1 font-semibold text-danger">Danger zone</div>
        <div className="mb-3 text-muted">Deleting a table removes every item in it. Export first if you might need the data.</div>
        <button onClick={() => setDialog("delete")} disabled={!allow} title={allow ? undefined : why} className={btnDanger}>Delete table…</button>
      </div>

      {dialog === "billing" && <BillingDialog table={table} details={d} onClose={() => setDialog(null)} />}
      {dialog === "ttl" && <TtlDialog table={table} details={d} onClose={() => setDialog(null)} />}
      {dialog === "delete" && <DeleteTableDialog table={table} onClose={() => setDialog(null)} />}
    </div>
  );
}
