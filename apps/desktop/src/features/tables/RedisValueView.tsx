import { useEffect, useRef, useState } from "react";
import type { RedisBytes, RedisKeyType, RedisValuePage } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";

const display = (value: RedisBytes) => value.encoding === "base64" ? `base64: ${value.data}` : value.data;
type Page = { number: number; value: RedisValuePage };

export function RedisValueView({ keyBytes, type, refresh }: { keyBytes: RedisBytes; type: RedisKeyType; refresh: number }) {
  const [pages, setPages] = useState<Page[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setPages([]); setIndex(0); setError(null); setMissing(false); setLoading(true);
    void studio.redisReadValue({ key: keyBytes, type, cursor: "0", count: type === "string" ? 500 : 100 })
      .then((result) => {
        if (current !== generation.current) return;
        if (!result.ok) setError(result.error);
        else if (!result.data) setMissing(true);
        else setPages([{ number: 1, value: result.data }]);
      }).catch((e: unknown) => { if (current === generation.current) setError(String(e)); })
      .finally(() => { if (current === generation.current) setLoading(false); });
    return () => { generation.current++; };
  }, [keyBytes, type, refresh]);

  const page = pages[index];
  async function next() {
    if (!page?.value.nextCursor || loading) return;
    if (index + 1 < pages.length) { setIndex(index + 1); return; }
    const current = generation.current;
    setLoading(true); setError(null);
    try {
      const result = await studio.redisReadValue({ key: keyBytes, type, cursor: page.value.nextCursor, count: type === "string" ? 500 : 100 });
      if (current !== generation.current) return;
      if (!result.ok) setError(result.error);
      else if (!result.data) setMissing(true);
      else {
        const updated = [...pages, { number: page.number + 1, value: result.data }];
        if (updated.length > 20) updated.shift();
        setPages(updated); setIndex(updated.length - 1);
      }
    } catch (e) { if (current === generation.current) setError(String(e)); }
    finally { if (current === generation.current) setLoading(false); }
  }
  return <section className="mt-5 space-y-3" aria-label="Redis value">
    <h2 className="text-sm font-semibold">Value · Read only</h2>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {missing && <p className="text-muted">This key no longer exists. Refresh the key details.</p>}
    {loading && !page && <p className="text-muted">Loading value…</p>}
    {page && !missing && <>
      {page.value.entries.length === 0 && <p className="text-muted">No entries on this page.</p>}
      <div className="overflow-auto rounded border border-border">
        {page.value.entries.map((entry, i) => {
          if (entry.kind === "bytes") return <pre key={i} className="whitespace-pre-wrap break-all border-b border-border p-2 font-mono text-xs">{display(entry.value) || "(empty)"}</pre>;
          if (entry.kind === "field") return <div key={i} className="grid grid-cols-2 gap-3 border-b border-border p-2 font-mono text-xs"><span className="break-all">{display(entry.field)}</span><span className="break-all">{display(entry.value)}</span></div>;
          if (entry.kind === "score") return <div key={i} className="grid grid-cols-[1fr_auto] gap-3 border-b border-border p-2 font-mono text-xs"><span className="break-all">{display(entry.member)}</span><span>Score {entry.score}</span></div>;
          return <div key={i} className="border-b border-border p-2 font-mono text-xs"><div className="mb-1 text-muted">{entry.id}</div>{entry.fields.map((field, j) => <div key={j} className="grid grid-cols-2 gap-3"><span className="break-all">{display(field.field)}</span><span className="break-all">{display(field.value)}</span></div>)}</div>;
        })}
      </div>
      <div className="flex items-center gap-3 text-xs">
        <button className="rounded border border-border px-2 py-1 disabled:opacity-40" disabled={index === 0 || loading} onClick={() => setIndex(index - 1)}>Previous</button>
        <span className="text-muted">Page {page.number}</span>
        <button className="rounded border border-border px-2 py-1 disabled:opacity-40" disabled={!page.value.nextCursor || loading} onClick={() => void next()}>Next</button>
      </div>
    </>}
  </section>;
}
