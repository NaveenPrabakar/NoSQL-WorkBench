import { useState } from "react";
import type { Item } from "@nosql-studio/shared-types";

interface Props { initial: Item; isNew: boolean; readOnly: boolean; onSave: (item: Item) => Promise<string | null>; onClose: () => void }

export function ItemEditor({ initial, isNew, readOnly, onSave, onClose }: Props) {
  const [text, setText] = useState(JSON.stringify(initial, null, 2));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    let item: unknown;
    try { item = JSON.parse(text); } catch (e) { return setError(`Invalid JSON: ${(e as Error).message}`); }
    if (!item || typeof item !== "object" || Array.isArray(item)) return setError("An item must be a JSON object.");
    setBusy(true);
    const err = await onSave(item as Item);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-black/50">
      <div className="flex h-[70vh] w-[640px] flex-col border border-border bg-panel shadow-xl">
        <div className="border-b border-border bg-raised px-3 py-1.5 font-medium">{readOnly ? "View item" : isNew ? "New item" : "Edit item"}</div>
        <textarea spellCheck={false} readOnly={readOnly} value={text} onChange={(e) => setText(e.target.value)} className="min-h-0 flex-1 resize-none rounded-none border-0 p-3 font-mono text-[12px] leading-5" />
        <div className="border-t border-border px-3 py-1 text-[11px] text-muted">Sets are written as {`{"$set": [...]}`} and binary as {`{"$binary": "<base64>"}`}.</div>
        {error && <div className="bg-danger/15 px-3 py-1.5 text-danger">{error}</div>}
        <div className="flex justify-end gap-2 border-t border-border p-2">
          <button onClick={onClose} className="rounded-sm border border-border px-3 py-1 hover:bg-raised">{readOnly ? "Close" : "Cancel"}</button>
          {!readOnly && <button onClick={save} disabled={busy} className="rounded-sm bg-accent px-3 py-1 text-on-accent">{busy ? "Saving…" : "Save"}</button>}
        </div>
      </div>
    </div>
  );
}
