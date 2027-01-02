import type { ReactNode } from "react";
import { X } from "lucide-react";

export const btn = "btn";
export const btnPrimary = "btn-primary";
export const btnDanger = "btn-danger";

export function Modal({ title, onClose, width = 520, children, footer }: { title: string; onClose: () => void; width?: number; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50">
      <div role="dialog" aria-label={title} className="flex max-h-[88vh] flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-2xl" style={{ width }}>
        <div className="flex items-center justify-between border-b border-border px-4 py-3 text-[14px] font-semibold">
          {title}
          <button onClick={onClose} aria-label="Close dialog" className="rounded-sm p-0.5 hover:bg-border"><X size={14} /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-border px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
