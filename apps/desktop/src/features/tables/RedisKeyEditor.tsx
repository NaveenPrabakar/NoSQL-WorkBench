import { useEffect, useState } from "react";
import type { RedisBytes, RedisEditableValue, RedisEditSnapshot, RedisKeyType } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";

const byte = (data: string): RedisBytes => ({ encoding: "utf8", data });
const templates: Record<RedisKeyType, RedisEditableValue> = {
  string: { type: "string", value: byte("") },
  hash: { type: "hash", fields: [{ field: byte("field"), value: byte("value") }] },
  list: { type: "list", values: [byte("value")] },
  set: { type: "set", members: [byte("member")] },
  "sorted-set": { type: "sorted-set", members: [{ member: byte("member"), score: 1 }] },
  stream: { type: "stream", fields: [{ field: byte("field"), value: byte("value") }] },
};

export function RedisKeyEditor({ itemKey, mode, onClose, onChanged }: {
  itemKey?: RedisBytes; mode: "create" | "edit" | "delete"; onClose: () => void; onChanged: (key: RedisBytes) => void;
}) {
  const [keyText, setKeyText] = useState(JSON.stringify(itemKey ?? byte(""), null, 2));
  const [type, setType] = useState<RedisKeyType>("string");
  const [text, setText] = useState(JSON.stringify(templates.string, null, 2));
  const [snapshot, setSnapshot] = useState<RedisEditSnapshot | null>(null);
  const [busy, setBusy] = useState(mode !== "create");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (mode === "create" || !itemKey) return;
    let cancelled = false;
    void studio.redisEditSnapshot(itemKey).then((r) => {
      if (cancelled) return;
      if (!r.ok) setError(r.error);
      else if (!r.data) setError("This key no longer exists.");
      else {
        setSnapshot(r.data); setType(r.data.type);
        if (r.data.value) setText(JSON.stringify(r.data.value, null, 2));
        else if (mode === "edit") setError("Streams and values with infinite scores cannot be edited here.");
      }
    }).catch((e: unknown) => { if (!cancelled) setError(String(e)); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [itemKey, mode]);

  async function save() {
    setError(null);
    try {
      const key = mode === "create" ? JSON.parse(keyText) as RedisBytes : itemKey!;
      const value = mode === "delete" ? undefined : JSON.parse(text) as RedisEditableValue;
      if (value && value.type !== type) throw new Error("The value type must match the selected type.");
      if (mode === "edit" && (!snapshot?.value || value?.type === "stream")) throw new Error("This value cannot be edited.");
      if (mode !== "create" && !snapshot) throw new Error("Refresh the key first.");
      setBusy(true);
      const result = await studio.redisChangeKey(mode === "create" ? { kind: "create", key, value: value! }
        : mode === "delete" ? { kind: "delete", key, version: snapshot!.version }
        : { kind: "replace", key, version: snapshot!.version, value: value as Exclude<RedisEditableValue, { type: "stream" }> });
      if (!result.ok) { setError(result.error); return; }
      onChanged(key); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <div className="fixed inset-0 z-30 grid place-items-center bg-black/50">
    <div role="dialog" aria-modal="true" aria-label="Redis key editor" className="flex max-h-[85vh] w-[640px] max-w-[95vw] flex-col border border-border bg-panel shadow-xl">
      <h2 className="border-b border-border bg-raised px-3 py-2 font-medium">{mode === "create" ? "Create Redis key" : mode === "edit" ? "Edit Redis value" : "Delete Redis key"}</h2>
      {mode === "create" && <div className="space-y-2 p-3">
        <label className="flex items-center gap-2">Type
          <select value={type} onChange={(e) => { const t = e.target.value as RedisKeyType; setType(t); setText(JSON.stringify(templates[t], null, 2)); }}>
            {Object.keys(templates).map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="block text-xs text-muted">Key bytes (JSON)
          <textarea aria-label="Redis key bytes" value={keyText} onChange={(e) => setKeyText(e.target.value)} className="mt-1 block w-full rounded border border-border bg-bg p-2 font-mono" rows={4} />
        </label>
      </div>}
      {mode === "delete" ? <p className="p-3">Delete this key and all its data? This cannot be restored from operation history.</p> :
        <textarea aria-label="Redis value JSON" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} className="min-h-48 flex-1 resize-y border-y border-border bg-bg p-3 font-mono text-xs" rows={12} />}
      {mode !== "delete" && <p className="px-3 py-2 text-xs text-muted">Use utf8 or base64 byte objects. Updating replaces the complete value and preserves its current expiration. Streams are created with one entry.</p>}
      {error && <p role="alert" className="px-3 py-1 text-danger">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-border p-2">
        <button disabled={busy} onClick={onClose} className="rounded border border-border px-3 py-1">Cancel</button>
        <button disabled={busy || (mode !== "create" && !snapshot) || (mode === "edit" && !snapshot?.value)} onClick={() => void save()} className="rounded bg-accent px-3 py-1 text-on-accent">{busy ? "Working…" : mode === "delete" ? "Confirm delete" : mode === "edit" ? "Confirm replacement" : "Create key"}</button>
      </div>
    </div>
  </div>;
}
