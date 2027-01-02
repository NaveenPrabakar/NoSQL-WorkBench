import { lazy, Suspense, useState, type ReactNode } from "react";
import { ChevronRight, ChevronDown, Server, Folder, Table2, KeyRound, ListTree, Plus, Trash2, Bookmark, Star, SquareTerminal, Search, RefreshCw } from "lucide-react";
import { useApp } from "../../stores/app";
import { MongoBrowser } from "./MongoBrowser";
import { RedisBrowser } from "./RedisBrowser";
import { CassandraBrowser } from "./CassandraBrowser";
import { useTableDetails } from "../../hooks/useTableDetails";

const CreateTableDialog = lazy(() => import("../schema/CreateTableDialog").then(({ CreateTableDialog }) => ({ default: CreateTableDialog })));
const DeleteTableDialog = lazy(() => import("../schema/DeleteTableDialog").then(({ DeleteTableDialog }) => ({ default: DeleteTableDialog })));

function Row({ depth, caret, icon, label, hint, active, onClick, onDoubleClick, actions }: {
  depth: number; caret?: boolean | null; icon: ReactNode; label: string; hint?: string; active?: boolean; onClick?: () => void; onDoubleClick?: () => void; actions?: ReactNode;
}) {
  return (
    <div onClick={onClick} onDoubleClick={onDoubleClick} style={{ paddingLeft: 6 + depth * 14 }}
      className={`group flex h-[30px] cursor-default items-center gap-1.5 whitespace-nowrap rounded-md pr-1.5 ${active ? "bg-accent/15 font-medium text-accent" : "hover:bg-raised"}`}>
      <span className="w-3.5 text-muted">{caret === null || caret === undefined ? null : caret ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
      {icon}
      <span className="truncate">{label}</span>
      {hint && <span className="ml-1 text-[11px] text-muted">{hint}</span>}
      {actions && <span className="ml-auto flex">{actions}</span>}
    </div>
  );
}

function TableNode({ name, canEdit, onDelete }: { name: string; canEdit: boolean; onDelete: () => void }) {
  const { activeTab, openTable } = useApp();
  const [expanded, setExpanded] = useState(false);
  const { data } = useTableDetails(expanded ? name : null);
  return (
    <>
      <div onClick={() => setExpanded(!expanded)}>
        <Row depth={2} caret={expanded} icon={<Table2 size={14} className="text-accent" />} label={name} active={activeTab === name} onDoubleClick={() => openTable(name)}
          actions={canEdit && <button aria-label={`Delete table ${name}`} title="Delete table…" onClick={(e) => { e.stopPropagation(); onDelete(); }} className="rounded-sm p-0.5 text-muted opacity-0 hover:bg-border hover:text-danger group-hover:opacity-100 focus:opacity-100"><Trash2 size={12} /></button>} />
      </div>
      {expanded && !data && <Row depth={3} icon={null} label="Loading…" />}
      {expanded && data && (
        <>
          {data.keys.map((k) => (
            <Row key={k.name} depth={3} icon={<KeyRound size={13} className="text-amber-500" />} label={k.name} hint={`${k.type === "HASH" ? "PK" : "SK"} · ${k.attrType ?? ""}`} />
          ))}
          {data.indexes.map((i) => (
            <Row key={i.name} depth={3} icon={<ListTree size={13} className="text-muted" />} label={i.name} hint={i.kind} />
          ))}
        </>
      )}
    </>
  );
}

export function ServerBrowser() {
  const { connection, tables, queries, openSavedQuery, deleteQuery, cassandraSession, refreshTables } = useApp();
  const [open, setOpen] = useState({ conn: true, tables: true });
  const [savedOpen, setSavedOpen] = useState(true);
  const [folders, setFolders] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const matches = (name: string) => name.toLowerCase().includes(filter.trim().toLowerCase());
  const allow = connection?.allowSchemaChanges ?? false;
  return (
    <aside className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
      <div className="relative p-2.5">
        <Search size={14} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-muted" />
        <input aria-label="Filter objects" placeholder="Filter objects…" value={filter} onChange={(e) => { setFilter(e.target.value); setOpen({ conn: true, tables: true }); setSavedOpen(true); }} className="w-full rounded-md bg-raised py-2 pl-8 text-[12px]" />
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
        {!connection && <div className="px-3 py-2 text-muted">No connection. Use Connect in the left bar.</div>}
        {connection && (
          <>
            <div onClick={() => setOpen({ ...open, conn: !open.conn })}>
              <Row depth={0} caret={open.conn} icon={<Server size={14} className="text-ok" />} label={connection.name} hint={connection.engine === "redis" ? "Redis" : connection.engine === "mongodb" ? "MongoDB" : connection.engine === "cassandra" ? "Cassandra" : connection.region} />
            </div>
            {open.conn && connection.engine === "mongodb" && <MongoBrowser filter={filter} />}
            {open.conn && connection.engine === "redis" && <RedisBrowser filter={filter} />}
            {open.conn && connection.engine === "cassandra" && <CassandraBrowser key={cassandraSession} filter={filter} />}
            {open.conn && connection.engine === "dynamodb" && (
              <>
                <div onClick={() => setOpen({ ...open, tables: !open.tables })}>
                  <Row depth={1} caret={open.tables} icon={<Folder size={14} className="text-amber-500" />} label="Tables" hint={`(${tables.length})`}
                    actions={<><button aria-label="Refresh tables" title="Refresh tables" onClick={(e) => { e.stopPropagation(); void refreshTables(); }} className="rounded-sm p-0.5 text-muted hover:bg-border hover:text-fg"><RefreshCw size={13} /></button><button aria-label="Create table" disabled={!allow} title={allow ? "Create table…" : 'Turn on "Allow schema changes" for this connection to create tables'}
                      onClick={(e) => { e.stopPropagation(); setCreating(true); }} className="rounded-sm p-0.5 text-muted hover:bg-border hover:text-fg"><Plus size={13} /></button></>} />
                </div>
                {open.tables && tables.filter(matches).map((t) => <TableNode key={t} name={t} canEdit={allow} onDelete={() => setDeleting(t)} />)}
              </>
            )}
          </>
        )}
        <div onClick={() => setSavedOpen(!savedOpen)}>
          <Row depth={0} caret={savedOpen} icon={<Bookmark size={14} className="text-ok" />} label="Saved Queries" hint={`(${queries.length})`} />
        </div>
        {savedOpen && (
          <>
            {Array.from(new Set(queries.map((q) => q.folder || "Unfiled"))).sort((a, b) => a.localeCompare(b)).map((folder) => (
              <div key={folder}>
                <div onClick={() => setFolders((v) => ({ ...v, [folder]: !v[folder] }))}>
                  <Row depth={1} caret={folders[folder] !== false} icon={<Folder size={13} className="text-amber-500" />} label={folder}
                    hint={`(${queries.filter((q) => (q.folder || "Unfiled") === folder).length})`} />
                </div>
                {folders[folder] !== false && queries.filter((q) => (q.folder || "Unfiled") === folder && matches(q.name)).map((q) => (
                  <Row key={q.id} depth={2} icon={q.favorite ? <Star size={12} className="fill-amber-500 text-amber-500" /> : <SquareTerminal size={12} className="text-ok" />} label={q.name}
                    onDoubleClick={() => openSavedQuery(q)}
                    actions={<button aria-label={`Delete saved query ${q.name}`} title="Delete saved query" onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Delete saved query "${q.name}"?`)) void deleteQuery(q.id);
                    }} className="rounded-sm p-0.5 text-muted opacity-0 hover:bg-border hover:text-danger group-hover:opacity-100 focus:opacity-100"><Trash2 size={12} /></button>} />
                ))}
              </div>
            ))}
            {queries.length === 0 && <Row depth={1} icon={null} label="No saved queries" />}
          </>
        )}
      </div>
      <div className="border-t border-border px-3 py-1.5 text-[11px] text-muted">{connection?.engine === "redis" ? "Redis connection active" : connection?.engine === "cassandra" ? "Click a table to view its schema" : `Double-click a ${connection?.engine === "mongodb" ? "collection" : "table"} to open it`}</div>
      <Suspense fallback={null}>
        {creating && <CreateTableDialog onClose={() => setCreating(false)} />}
        {deleting && <DeleteTableDialog table={deleting} onClose={() => setDeleting(null)} />}
      </Suspense>
    </aside>
  );
}
