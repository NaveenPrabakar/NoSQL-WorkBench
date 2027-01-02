import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Database, Folder, RefreshCw, Table2 } from "lucide-react";
import type { Result } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { cassandraTabId, filterCassandraKeyspace, isSystemKeyspace } from "./cassandraBrowserState";

const unwrap = async <T,>(request: Promise<Result<T>>): Promise<T> => {
  const res = await request;
  if (!res.ok) throw new Error(res.error);
  return res.data;
};

function LoadError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div role="alert" className="break-words py-1 text-danger">
      {error.message} <button onClick={retry} className="text-accent underline">Retry</button>
    </div>
  );
}

function KeyspaceNode({ session, name, filter, initiallyOpen }: { session: number; name: string; filter: string; initiallyOpen: boolean }) {
  const { openCassandraTable, activeTab } = useApp();
  const [expanded, setExpanded] = useState(initiallyOpen);
  const { data, error, refetch } = useQuery({
    queryKey: ["cassandra", session, "tables", name],
    enabled: expanded,
    queryFn: () => unwrap(studio.cassandraTables(name)),
  });
  const tables = filterCassandraKeyspace(name, data, filter);
  if (!tables) return null;
  return (
    <div>
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-1 rounded px-1 py-1 text-left hover:bg-border/40">
        {expanded ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />}
        <Folder size={13} className="shrink-0 text-amber-500" />
        <span className="truncate">{name}</span>
      </button>
      {expanded && <div className="ml-5">
        {error ? <LoadError error={error} retry={() => void refetch()} />
          : !data ? <p className="text-muted">Loading…</p>
          : !data.length ? <p className="text-muted">No tables in this keyspace.</p>
          : tables.map((table) => <button key={table} onClick={() => openCassandraTable({ keyspace: name, table })}
            className={`flex w-full items-center gap-1 rounded px-1 py-1 text-left hover:bg-border/40 ${activeTab === cassandraTabId({ keyspace: name, table }) ? "bg-accent/25" : ""}`}>
            <Table2 size={13} className="shrink-0 text-accent" />
            <span className="truncate">{table}</span>
          </button>)}
      </div>}
    </div>
  );
}

export function CassandraBrowser({ filter }: { filter: string }) {
  const { connection, cassandraSession } = useApp();
  const queryClient = useQueryClient();
  const [showSystem, setShowSystem] = useState(false);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["cassandra", cassandraSession, "keyspaces"],
    queryFn: () => unwrap(studio.cassandraKeyspaces()),
  });
  const configured = connection?.cassandra?.keyspace?.trim();
  const keyspaces = data?.filter((name) => showSystem || name === configured || !isSystemKeyspace(name));

  return (
    <div role="group" aria-label="Cassandra objects" className="px-2 py-1">
      <div className="flex items-center gap-1">
        <Database size={14} className="text-accent" /> Keyspaces
        <button onClick={() => void queryClient.invalidateQueries({ queryKey: ["cassandra"] })} title="Refresh keyspaces and tables" aria-label="Refresh keyspaces and tables" className="ml-auto rounded p-1 hover:bg-border">
          <RefreshCw size={13} className={isFetching ? "animate-spin" : ""} />
        </button>
      </div>
      <label className="flex items-center gap-1.5 py-1 text-[11px] text-muted">
        <input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} />Show system keyspaces
      </label>
      {error ? <LoadError error={error} retry={() => void refetch()} />
        : !keyspaces ? <p className="text-muted">Loading…</p>
        : !keyspaces.length ? <p className="text-muted">No keyspaces.</p>
        : keyspaces.map((name) => <KeyspaceNode key={name} session={cassandraSession} name={name} filter={filter} initiallyOpen={name === configured} />)}
    </div>
  );
}
