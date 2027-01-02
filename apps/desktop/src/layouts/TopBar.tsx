import { ChevronDown, Layers, Lock, Moon, Sun, Unlock, Unplug } from "lucide-react";
import { useApp } from "../stores/app";

export function TopBar() {
  const { connection, theme, toggleTheme, setShowConnect, disconnect } = useApp();
  const danger = connection?.environment === "production";
  return (
    <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-border bg-panel px-3.5">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-on-accent"><Layers size={17} aria-hidden="true" /></span>
      <span className="text-[14px] font-semibold">NoSQL Studio</span>
      <button onClick={() => setShowConnect(true)} className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-raised px-2.5 py-1.5 text-[12px] hover:bg-border/60">
        <span className={`h-2 w-2 shrink-0 rounded-full ${connection ? "bg-ok" : "bg-muted"}`} />
        <span className="truncate font-medium">{connection?.name ?? "No active connection"}</span>
        {connection?.engine === "dynamodb" && <span className="text-muted">{connection.region}</span>}
        <ChevronDown size={13} className="shrink-0 text-muted" />
      </button>
      {connection && (
        <span data-testid="connection-mode" className={`badge ${danger ? "bg-danger/15 text-danger" : connection.readOnly ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn"}`}>
          {connection.readOnly ? <Lock size={11} /> : <Unlock size={11} />}{danger ? "PRODUCTION · " : ""}{connection.readOnly ? "Read-only" : connection.allowSchemaChanges ? "Read / write + schema" : "Read / write"}
        </span>
      )}
      <div className="ml-auto flex items-center gap-2">
        <button onClick={toggleTheme} className="btn-ghost">{theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}{theme === "dark" ? "Light theme" : "Dark theme"}</button>
        {connection && <button onClick={() => void disconnect()} className="btn"><Unplug size={13} />Disconnect</button>}
      </div>
    </header>
  );
}
