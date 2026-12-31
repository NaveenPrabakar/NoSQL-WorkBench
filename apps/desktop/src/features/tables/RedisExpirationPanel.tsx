import { useEffect, useState } from "react";
import type { RedisBytes, RedisExpiration } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { formatRedisTtl, parseRedisTtl, TTL_UNITS, type TtlUnit } from "./redisTtl";

export function RedisExpirationPanel({ keyBytes, expiration, readOnly, onRefresh, onNotice }: {
  keyBytes: RedisBytes; expiration: RedisExpiration; readOnly: boolean;
  onRefresh: () => void; onNotice: (message: string) => void;
}) {
  const [remaining, setRemaining] = useState(expiration.kind === "expires" ? expiration.ttlMs : 0);
  const [duration, setDuration] = useState("60");
  const [unit, setUnit] = useState<TtlUnit>("seconds");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (expiration.kind !== "expires") { setRemaining(0); return; }
    const end = Date.now() + expiration.ttlMs;
    const tick = () => {
      const next = Math.max(0, end - Date.now());
      setRemaining(next);
      if (next === 0) { clearInterval(timer); onRefresh(); }
    };
    setRemaining(expiration.ttlMs);
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiration, onRefresh]);

  async function apply(remove: boolean) {
    let change: RedisExpiration;
    try { change = remove ? { kind: "persistent" } : parseRedisTtl(duration, unit); }
    catch (e) { onNotice(e instanceof Error ? e.message : String(e)); return; }
    if (!confirm(remove ? "Remove this key's expiration?" : `Set this key to expire in ${duration} ${unit}?`)) return;
    setBusy(true);
    try {
      const result = await studio.redisSetExpiration(keyBytes, change);
      if (!result.ok) onNotice(result.error);
      else if (!result.data) onNotice("This key no longer exists.");
      else onNotice(result.data.kind === "persistent" ? "Key is persistent." : "Expiration updated.");
    } catch (e) { onNotice(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); onRefresh(); }
  }

  return <section aria-label="Key expiration" className="mt-4 max-w-lg space-y-2 rounded border border-border bg-raised p-3">
    <h2 className="text-sm font-semibold">Expiration</h2>
    <p className="text-xs text-muted">{expiration.kind === "persistent" ? "Persistent · No expiration" : `Expiring · ${formatRedisTtl(remaining)} remaining`}</p>
    {!readOnly && <div className="space-y-2">
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void apply(false); }}>
        <input aria-label="Expiration duration" value={duration} onChange={(e) => setDuration(e.target.value)} className="w-24 rounded border border-border bg-bg px-2 py-1" />
        <select aria-label="Expiration unit" value={unit} onChange={(e) => setUnit(e.target.value as TtlUnit)}>
          {Object.keys(TTL_UNITS).map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <button disabled={busy} className="rounded border border-border px-2 py-1">Set expiration</button>
      </form>
      <button disabled={busy || expiration.kind === "persistent"} onClick={() => void apply(true)} className="rounded border border-border px-2 py-1 disabled:opacity-40">Remove expiration</button>
    </div>}
  </section>;
}
