import { useEffect, useRef } from "react";
import { monaco, setupMonaco } from "./monaco";
import { useApp } from "../../stores/app";

interface Props { value: string; onChange: (v: string) => void; onRun: () => void }

export function SqlEditor({ value, onChange, onRun }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<import("monaco-editor").editor.IStandaloneCodeEditor | null>(null);
  const run = useRef(onRun);
  run.current = onRun;
  const theme = useApp((s) => s.theme);

  useEffect(() => {
    setupMonaco();
    for (const dark of [false, true]) {
      monaco.editor.defineTheme(dark ? "studio-dark" : "studio-light", {
        base: dark ? "vs-dark" : "vs", inherit: true, rules: [],
        colors: {
          "editor.background": dark ? "#141c25" : "#ffffff",
          "editor.foreground": dark ? "#e6edf3" : "#16202b",
          "editorLineNumber.foreground": dark ? "#8b9bac" : "#5b6979",
          "editorLineNumber.activeForeground": dark ? "#2dd4bf" : "#0f766e",
          "editor.lineHighlightBackground": dark ? "#22313e" : "#f3f7f9",
          "editor.selectionBackground": dark ? "#245b65" : "#c5e7eb",
        },
      });
    }
    const ed = monaco.editor.create(host.current!, {
      value, language: "sql", theme: theme === "dark" ? "studio-dark" : "studio-light",
      automaticLayout: true, minimap: { enabled: false }, fontSize: 13, fontFamily: "Cascadia Code, Consolas, monospace",
      scrollBeyondLastLine: false, tabSize: 2, wordWrap: "on", padding: { top: 12 },
      lineNumbersMinChars: 3, glyphMargin: false, renderLineHighlight: "line",
    });
    ed.onDidChangeModelContent(() => onChange(ed.getValue()));
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => run.current());
    editor.current = ed;
    return () => ed.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { monaco.editor.setTheme(theme === "dark" ? "studio-dark" : "studio-light"); }, [theme]);
  // External changes (e.g. picking from history) flow into the editor.
  useEffect(() => { if (editor.current && editor.current.getValue() !== value) editor.current.setValue(value); }, [value]);

  return <div ref={host} className="h-full w-full" />;
}
