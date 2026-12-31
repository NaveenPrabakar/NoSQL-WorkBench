import { useEffect, useRef, useState } from "react";
import type { RedisBytes, RedisPendingEntry, RedisStreamInspection } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";

const display = (b: RedisBytes) => b.encoding === "base64" ? `base64:${b.data}` : b.data || "(empty)";
const LIMIT = 1000;

export function RedisStreamInspector({ keyBytes, refresh }: { keyBytes: RedisBytes; refresh: number }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [range, setRange] = useState({ start: "", end: "" });
  const [inspection, setInspection] = useState<RedisStreamInspection | null>(null);
  const [group, setGroup] = useState("");
  const [pending, setPending] = useState<RedisPendingEntry[]>([]);
  const [pendingNext, setPendingNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingBusy, setPendingBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const generation = useRef(0);
  const pendingGeneration = useRef(0);

  async function loadRange(append: boolean, bounds = range) {
    const version = ++generation.current;
    setBusy(true); setError(null);
    if (!append) {
      pendingGeneration.current++;
      setInspection(null); setGroup(""); setPending([]); setPendingNext(null); setPendingError(null); setPendingBusy(false);
    }
    try {
      const result = await studio.redisInspectStream({ key: keyBytes, start: bounds.start || undefined, end: bounds.end || undefined,
        afterId: append ? inspection?.nextId ?? undefined : undefined, count: 100 });
      if (version !== generation.current) return;
      if (!result.ok) { setError(result.error); return; }
      setInspection((previous) => append && previous ? { ...result.data, entries: [...previous.entries, ...result.data.entries] } : result.data);
    } catch (e) { if (version === generation.current) setError(String(e)); }
    finally { if (version === generation.current) setBusy(false); }
  }

  useEffect(() => {
    void loadRange(false, range);
    return () => { generation.current++; pendingGeneration.current++; };
    // Reload when the selected key or its details are refreshed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyBytes, refresh]);

  async function loadPending(index: string, append = false) {
    const selected = inspection?.groups?.find((g) => JSON.stringify(g.name) === index);
    const version = ++pendingGeneration.current;
    setGroup(index); setPendingError(null); setPendingBusy(false);
    if (!append) { setPending([]); setPendingNext(null); }
    if (!index || !selected) return;
    setPendingBusy(true);
    try {
      const result = await studio.redisStreamPending({ key: keyBytes, group: selected.name, afterId: append ? pendingNext ?? undefined : undefined, count: 100 });
      if (version !== pendingGeneration.current) return;
      if (!result.ok) { setPendingError(result.error); return; }
      setPending((previous) => append ? [...previous, ...result.data.entries] : result.data.entries);
      setPendingNext(result.data.nextId);
    } catch (e) { if (version === pendingGeneration.current) setPendingError(String(e)); }
    finally { if (version === pendingGeneration.current) setPendingBusy(false); }
  }

  return <section aria-label="Stream inspection" className="mt-5 space-y-3">
    <h2 className="text-sm font-semibold">Stream inspector · Read only</h2>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault(); const bounds = { start: start.trim(), end: end.trim() }; setRange(bounds); void loadRange(false, bounds);
    }}>
      {([[ "Start ID", start, setStart ], [ "End ID", end, setEnd ]] as const).map(([label, value, setter]) =>
        <label key={label} className="flex flex-col gap-1 text-xs text-muted">{label}
          <input placeholder="Unbounded" value={value} onChange={(e) => setter(e.target.value)} className="rounded border border-border bg-bg px-2 py-1 font-mono text-xs" />
        </label>)}
      <button disabled={busy} className="rounded border border-border px-2 py-1">Read range</button>
    </form>
    <p className="text-xs text-muted">Use complete IDs such as 1700000000000-0. Both bounds are inclusive.</p>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {busy && <p className="text-muted">Reading stream…</p>}
    {inspection && <>
      {inspection.entries.length === 0 && <p className="text-muted">No entries in this range.</p>}
      <div className="space-y-1">
        {inspection.entries.map((entry) => <div key={entry.id} className="rounded border border-border p-2 font-mono text-xs">
          <div className="mb-1 text-accent">{entry.id}</div>
          {entry.fields.map((field, i) => <div key={i} className="grid grid-cols-2 gap-2"><span className="break-all">{display(field.field)}</span><span className="break-all">{display(field.value)}</span></div>)}
        </div>)}
      </div>
      {inspection.nextId && (inspection.entries.length >= LIMIT ? <p className="text-xs text-muted">Display limit reached. Narrow the ID range.</p> :
        <button disabled={busy} onClick={() => void loadRange(true)} className="rounded border border-border px-2 py-1 text-xs">Load more entries</button>)}
      <h3 className="border-t border-border pt-3 text-sm font-semibold">Consumer groups</h3>
      {inspection.groupWarning && <p className="text-xs text-muted">{inspection.groupWarning}</p>}
      {inspection.groups?.length === 0 && <p className="text-xs text-muted">No consumer groups.</p>}
      {inspection.groups && inspection.groups.length > 0 && <>
        <select aria-label="Consumer group" value={group} onChange={(e) => void loadPending(e.target.value)} className="max-w-full">
          <option value="">Select a group</option>
          {inspection.groups.map((g, i) => <option key={i} value={JSON.stringify(g.name)}>{display(g.name)} · {g.pending} pending</option>)}
        </select>
        {group && (() => { const g = inspection.groups?.find((groupInfo) => JSON.stringify(groupInfo.name) === group); return g && <p className="text-xs text-muted">
          {g.consumers} consumers · Last delivered {g.lastDeliveredId} · {g.pending} pending{g.lag !== undefined ? ` · Lag ${g.lag}` : ""}{g.entriesRead !== undefined ? ` · Entries read ${g.entriesRead}` : ""}
        </p>; })()}
        {pendingBusy && <p className="text-xs text-muted">Reading pending entries…</p>}
        {pendingError && <p role="alert" className="text-danger">{pendingError}</p>}
        {group && !pendingBusy && !pendingError && pending.length === 0 && <p className="text-xs text-muted">No pending entries.</p>}
        {pending.map((entry) => <div key={entry.id} className="border-b border-border py-1 font-mono text-xs">
          {entry.id} · {display(entry.consumer)} · idle {entry.idleMs} ms · {entry.deliveries} deliveries
        </div>)}
        {pendingNext && pending.length < LIMIT && <button disabled={pendingBusy} onClick={() => void loadPending(group, true)} className="rounded border border-border px-2 py-1 text-xs">Load more pending</button>}
        {pendingNext && pending.length >= LIMIT && <p className="text-xs text-muted">Pending display limit reached.</p>}
      </>}
    </>}
  </section>;
}
