import { useApp } from "../stores/app";

export function StatusBar() {
  const { connection, activeTab, stats } = useApp();
  const s = activeTab ? stats[activeTab] : undefined;
  const engine = connection?.engine === "redis" ? "Redis" : connection?.engine === "mongodb" ? "MongoDB" : connection?.engine === "cassandra" ? "Cassandra" : "DynamoDB";
  return (
    <footer className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border bg-panel px-3.5 text-[11px]">
      <span className={`flex min-w-0 items-center gap-2 ${connection ? "text-ok" : "text-muted"}`}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${connection ? "bg-ok" : "bg-muted"}`} />
        <span className="truncate">{connection ? `${connection.name} · ${engine} · ${connection.environment ?? "development"}` : "Disconnected"}</span>
      </span>
      <span className="shrink-0 font-mono text-muted">{s ? `${s.rows.toLocaleString()} rows · ${s.ms} ms${s.cu != null ? ` · ${s.cu} RCU` : ""}` : "Ready"}</span>
    </footer>
  );
}
