import { useState } from "react";

export function MongoDocumentEditor({ initial, isNew, readOnly, onSave, onClose }: {
  initial: string; isNew: boolean; readOnly: boolean;
  onSave: (text: string) => Promise<string | null>; onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    try {
      const doc: unknown = JSON.parse(text);
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("Enter a JSON document.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    if (!isNew && !confirm("Replace this document with the edited version?")) return;
    setBusy(true);
    try { setError(await onSave(text)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <div className="fixed inset-0 z-30 grid place-items-center bg-black/50">
    <div className="flex h-[70vh] w-[640px] max-w-[95vw] flex-col border border-border bg-panel shadow-xl">
      <div className="border-b border-border bg-raised px-3 py-2 font-medium">
        {isNew ? "New document" : readOnly ? "View document" : "Edit document"}
      </div>
      <textarea aria-label="Document JSON" spellCheck={false} readOnly={readOnly} value={text}
        onChange={(e) => setText(e.target.value)} className="min-h-0 flex-1 resize-none p-3 font-mono text-[12px]" />
      <div className="px-3 py-1 text-[11px] text-muted">Extended JSON preserves MongoDB types. Existing identifiers cannot be changed.</div>
      {error && <div role="alert" className="px-3 py-1 text-danger">{error}</div>}
      <div className="flex justify-end gap-2 border-t border-border p-2">
        <button disabled={busy} onClick={onClose} className="rounded border border-border px-3 py-1">{readOnly ? "Close" : "Cancel"}</button>
        {!readOnly && <button disabled={busy} onClick={() => void save()} className="rounded bg-accent px-3 py-1 text-on-accent">{busy ? "Saving…" : "Save"}</button>}
      </div>
    </div>
  </div>;
}
