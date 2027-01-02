import { useCallback, useState } from "react";
import { TopBar } from "./TopBar";
import { NavRail } from "./NavRail";
import { StatusBar } from "./StatusBar";
import { useApp } from "../stores/app";
import { ServerBrowser } from "../features/browser/ServerBrowser";
import { Workspace } from "../features/tables/Workspace";

export function Shell() {
  const { browserWidth, setBrowserWidth } = useApp();
  const [explorer, setExplorer] = useState(true);

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const move = (ev: MouseEvent) => setBrowserWidth(browserWidth + ev.clientX - startX);
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, [browserWidth, setBrowserWidth]);

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <NavRail explorer={explorer} toggleExplorer={() => setExplorer((v) => !v)} />
        {/* Hidden rather than unmounted, so browser state survives collapsing. */}
        <div className={explorer ? "flex min-h-0 shrink-0" : "hidden"}>
          <div className="flex min-h-0 flex-col" style={{ width: browserWidth }}><ServerBrowser /></div>
          <div onMouseDown={startResize} role="separator" aria-label="Resize object explorer" aria-orientation="vertical" className="w-1 cursor-col-resize border-l border-border hover:bg-accent/40" />
        </div>
        <Workspace />
      </div>
      <StatusBar />
    </div>
  );
}
