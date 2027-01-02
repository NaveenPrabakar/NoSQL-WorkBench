import { useMemo, useState } from "react";
import { ArrowUp, ArrowDown, KeyRound } from "lucide-react";
import type { Item } from "@nosql-studio/shared-types";

const show = (v: unknown) => (v === undefined ? "" : v === null ? "NULL" : typeof v === "object" ? JSON.stringify(v) : String(v));
const cmp = (a: unknown, b: unknown) => {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return show(a).localeCompare(show(b), undefined, { numeric: true });
};

interface Props { items: Item[]; keyNames: string[]; scores?: number[]; selected: number | null; onSelect: (i: number) => void; onOpen: (i: number) => void; columns?: string[]; columnTypes?: Record<string, string> }

export function DataGrid({ items, keyNames, scores, selected, onSelect, onOpen, columns: ordered, columnTypes }: Props) {
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);

  const columns = useMemo(() => {
    if (ordered) return ordered;
    const all = new Set<string>();
    items.forEach((i) => Object.keys(i).forEach((k) => all.add(k)));
    return [...keyNames, ...[...all].filter((k) => !keyNames.includes(k)).sort()];
  }, [items, keyNames, ordered]);

  const order = useMemo(() => {
    const idx = items.map((_, i) => i);
    if (sort && !scores) idx.sort((a, b) => cmp(items[a][sort.col], items[b][sort.col]) * sort.dir);
    return idx;
  }, [items, scores, sort]);

  const toggleSort = (col: string) => setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));

  if (items.length === 0) return <div className="grid h-full place-items-center text-muted">No items</div>;

  return (
    <table className="result-grid w-max min-w-full border-collapse font-mono text-[12px]">
      <thead className="sticky top-0 z-10 bg-raised">
        <tr>
          <th className="w-10 border-b border-border px-2 py-2 text-right font-normal text-muted">#</th>
          {columns.map((c) => (
            <th key={c} onClick={scores ? undefined : () => toggleSort(c)} className={`${scores ? "" : "cursor-pointer hover:bg-border/50"} select-none whitespace-nowrap border-b border-border px-3 py-2 text-left font-sans font-semibold text-muted`}>
              <span className="inline-flex items-center gap-1">
                {keyNames.includes(c) && <KeyRound size={11} className="text-amber-500" />}{c}
                {columnTypes && <span className="font-normal text-muted">{columnTypes[c]}</span>}
                {sort?.col === c && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
              </span>
            </th>
          ))}
          {scores && <th className="border-b border-border px-2 py-2 text-right font-medium">Score</th>}
        </tr>
      </thead>
      <tbody>
        {order.map((i, row) => (
          <tr key={i} onClick={() => onSelect(i)} onDoubleClick={() => onOpen(i)} className={`cursor-default border-b border-border/70 ${selected === i ? "bg-accent/15" : "hover:bg-raised/60"}`}>
            <td className="px-2 py-2 text-right text-muted">{row + 1}</td>
            {columns.map((c) => {
              const v = items[i][c];
              return (
                <td key={c} title={show(v)} className={`max-w-[340px] truncate whitespace-nowrap px-3 py-2 ${v === null ? "italic text-muted" : typeof v === "number" ? "text-right" : ""}`}>{show(v)}</td>
              );
            })}
            {scores && <td className="px-3 py-2 text-right" title={String(scores[i])}>{scores[i]}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
