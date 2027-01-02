import { Database, History, Plug, SquareTerminal } from "lucide-react";
import { useApp, isQueryTab, LOG_TAB } from "../stores/app";

function Item({ icon: Icon, text, label, active, disabled, onClick }: { icon: typeof Plug; text: string; label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}
      className={`flex w-14 flex-col items-center gap-1 rounded-lg py-2 text-[10px] font-medium ${active ? "bg-accent/15 text-accent" : "text-muted hover:bg-raised hover:text-fg"}`}>
      <Icon size={19} />{text}
    </button>
  );
}

export function NavRail({ explorer, toggleExplorer }: { explorer: boolean; toggleExplorer: () => void }) {
  const { connection, activeTab, newQuery, openLog, setShowConnect } = useApp();
  return (
    <nav aria-label="Main" className="flex w-[68px] shrink-0 flex-col items-center gap-1 border-r border-border bg-panel py-2.5">
      <Item icon={Database} text="Explore" label="Object explorer" active={explorer} onClick={toggleExplorer} />
      <Item icon={SquareTerminal} text="Query" label="New query" active={!!activeTab && isQueryTab(activeTab)} disabled={!connection || connection.engine !== "dynamodb"} onClick={() => newQuery()} />
      <Item icon={History} text="History" label="Operation log" active={activeTab === LOG_TAB} onClick={openLog} />
      <Item icon={Plug} text="Connect" label="Connections" onClick={() => setShowConnect(true)} />
    </nav>
  );
}
