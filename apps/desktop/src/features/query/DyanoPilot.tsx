import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Check, Copy, Send, Sparkles } from "lucide-react";
import { studio } from "../../lib/studio";
import { getWebAuthHeaders } from "../../lib/webAuth";

type Message = { role: "user" | "assistant"; content: string };
type OpenAIResponse = {
  choices?: { message?: { content?: string | null } }[];
  error?: { message?: string };
};
type Provider = "openai" | "gemini";
type ProviderConfig = Record<Provider, boolean>;

function renderInline(text: string): ReactNode[] {
  const segments = text.split(/(`[^`]+`|\*\*.+?\*\*|__.+?__|\*[^*\n]+\*|_[^_\n]+_)/g);
  return segments.map((segment, index) => {
    if (segment.startsWith("`") && segment.endsWith("`")) {
      return <code key={index} className="rounded bg-bg px-1 py-0.5 font-mono text-[0.9em]">{segment.slice(1, -1)}</code>;
    }
    if ((segment.startsWith("**") && segment.endsWith("**")) || (segment.startsWith("__") && segment.endsWith("__"))) {
      return <strong key={index} className="font-semibold">{segment.slice(2, -2)}</strong>;
    }
    if ((segment.startsWith("*") && segment.endsWith("*")) || (segment.startsWith("_") && segment.endsWith("_"))) {
      return <em key={index}>{segment.slice(1, -1)}</em>;
    }
    return segment;
  });
}

function CodeBlock({ language, code, canApply, onApply }: {
  language: string;
  code: string;
  canApply: boolean;
  onApply: (query: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  async function copy() {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <div className="overflow-hidden rounded-md border border-border bg-bg">
      <div className="flex items-center justify-between border-b border-border bg-raised px-2.5 py-1.5">
        <span className="text-[11px] font-medium uppercase text-muted">{language || "Code"}</span>
        <div className="flex items-center gap-1">
          {canApply && <button onClick={() => onApply(code.trim())} className="rounded px-2 py-1 text-[11px] hover:bg-border/60">Apply to editor</button>}
          <button onClick={() => void copy()} className="flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-border/60">
            {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-3 text-[12px] leading-relaxed"><code>{code}</code></pre>
      {copyError && <p role="alert" className="border-t border-border px-3 py-1.5 text-[11px] text-danger">Copy failed: {copyError}</p>}
    </div>
  );
}

function MessageMarkdown({ content, assistant, onApply }: {
  content: string;
  assistant: boolean;
  onApply: (query: string) => void;
}) {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;
  const isBlockStart = (line: string) => /^\s*```|^#{1,6}\s|^\s*[-*+]\s|^\s*\d+[.)]\s|^\s*>/.test(line);

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }

    const fence = line.match(/^\s*```([\w+-]*)\s*$/);
    if (fence) {
      const codeLines: string[] = [];
      index++;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
      if (index < lines.length) index++;
      const language = fence[1].toLowerCase();
      blocks.push(
        <CodeBlock
          key={key++}
          language={language}
          code={codeLines.join("\n")}
          canApply={assistant && (language === "sql" || language === "partiql")}
          onApply={onApply}
        />,
      );
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const className = level <= 2 ? "text-base font-semibold" : "text-sm font-semibold";
      blocks.push(<h3 key={key++} className={className}>{renderInline(heading[2])}</h3>);
      index++;
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (unordered || ordered) {
      const isOrdered = Boolean(ordered);
      const items: ReactNode[] = [];
      while (index < lines.length) {
        const item = lines[index].match(isOrdered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/);
        if (!item) break;
        items.push(<li key={items.length}>{renderInline(item[1])}</li>);
        index++;
      }
      const List = isOrdered ? "ol" : "ul";
      blocks.push(<List key={key++} className={`space-y-1 pl-5 ${isOrdered ? "list-decimal" : "list-disc"}`}>{items}</List>);
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) quote.push(lines[index++].replace(/^\s*>\s?/, ""));
      blocks.push(<blockquote key={key++} className="border-l-2 border-border pl-3 text-muted">{renderInline(quote.join(" "))}</blockquote>);
      continue;
    }

    const paragraph = [line];
    index++;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) paragraph.push(lines[index++]);
    blocks.push(<p key={key++} className="leading-relaxed">{renderInline(paragraph.join(" "))}</p>);
  }

  return <div className="space-y-3 break-words">{blocks}</div>;
}

interface Props {
  query: string;
  tables: string[];
  connectionName?: string;
  region?: string;
  onApply: (query: string) => void;
}

export function DyanoPilot({ query, tables, connectionName, region, onApply }: Props) {
  const [apiKey, setApiKey] = useState("");
  const [providerConfig, setProviderConfig] = useState<ProviderConfig>({ openai: false, gemini: false });
  const [provider, setProvider] = useState<Provider>("openai");
  const [model, setModel] = useState("gpt-4o-mini");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);
  useEffect(() => {
    let active = true;
    fetch("/api/ai/config", { headers: getWebAuthHeaders() })
      .then(async (response) => response.ok ? response.json() as Promise<Partial<ProviderConfig>> : null)
      .then((data) => {
        if (!active || !data) return;
        const config = { openai: data.openai === true, gemini: data.gemini === true };
        setProviderConfig(config);
        if (!config.openai && config.gemini) {
          setProvider("gemini");
          setModel("gemini-2.5-flash");
        }
      })
      .catch(() => { if (active) setProviderConfig({ openai: false, gemini: false }); });
    return () => { active = false; };
  }, []);

  async function send() {
    const content = prompt.trim();
    const serverConfigured = providerConfig[provider];
    if (!content || (provider === "openai" && !serverConfigured && !apiKey.trim()) ||
        (provider === "gemini" && !serverConfigured) || busy) return;

    const nextMessages = [...messages, { role: "user" as const, content }];
    setMessages(nextMessages);
    setPrompt("");
    setBusy(true);
    setError(null);
    try {
      const tableMetadata = await Promise.all(tables.map(async (name) => {
        const result = await studio.describeTable(name);
        if (!result.ok) throw new Error(`Could not load metadata for table "${name}": ${result.error}`);
        const table = result.data;
        return {
          name: table.name,
          status: table.status,
          attributes: table.attributes,
          keys: table.keys,
          indexes: table.indexes.map(({ name: indexName, kind, keys, projection, status }) => ({
            name: indexName,
            kind,
            keys,
            projection,
            status,
          })),
          billingMode: table.billingMode,
          provisioned: table.provisioned,
        };
      }));
      const system = [
        "You are DyanoPilot, an assistant built into NoSQL Studio for DynamoDB.",
        "Help users write and understand DynamoDB PartiQL and NoSQL access patterns. Be concise and explain assumptions.",
        "Use only the supplied table names and metadata. DynamoDB is schemaless: the metadata lists declared key and index attributes, not every attribute stored in items. Do not invent schema details; ask when needed.",
        "Put runnable PartiQL in fenced sql code blocks when generating a query.",
        "Never claim to have run a query or changed data. The user must review and run all suggestions themselves.",
        `Connection: ${connectionName ?? "not connected"}${region ? ` (${region})` : ""}.`,
        `Available tables: ${tables.length ? tables.join(", ") : "none provided"}.`,
        `Table metadata, refreshed for this request:\n${JSON.stringify(tableMetadata, null, 2)}`,
        `Current editor query:\n${query || "(empty)"}`,
      ].join("\n\n");
      const requestMessages = [
        { role: "system", content: system },
        ...nextMessages.slice(-12),
      ];
      const response = await fetch(serverConfigured ? "/api/ai/chat" : "https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(!serverConfigured ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
          ...(serverConfigured ? getWebAuthHeaders() : {}),
        },
        body: JSON.stringify({
          ...(serverConfigured ? { provider } : {}),
          model: model.trim() || (provider === "openai" ? "gpt-4o-mini" : "gemini-2.5-flash"),
          messages: requestMessages,
        }),
      });
      let data: OpenAIResponse;
      try {
        data = await response.json() as OpenAIResponse;
      } catch {
        throw new Error(`${provider === "openai" ? "OpenAI" : "Gemini"} returned an unreadable response (HTTP ${response.status}).`);
      }
      if (!response.ok) throw new Error(data.error?.message || `${provider === "openai" ? "OpenAI" : "Gemini"} request failed (HTTP ${response.status}).`);
      const answer = data.choices?.[0]?.message?.content;
      if (typeof answer !== "string" || !answer.trim()) throw new Error(`${provider === "openai" ? "OpenAI" : "Gemini"} returned no answer.`);
      setMessages((current) => [...current, { role: "assistant", content: answer }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Sparkles size={15} className="text-accent" />
        <span className="font-semibold">DyanoPilot</span>
        <span className="ml-auto text-[11px] text-muted">{provider === "openai" ? "OpenAI" : "Gemini"}</span>
      </div>
      <div className="space-y-2 border-b border-border p-2">
        <select
          aria-label="AI provider"
          value={provider}
          onChange={(event) => {
            const next = event.target.value;
            if (next !== "openai" && next !== "gemini") return;
            setProvider(next);
            setModel(next === "openai" ? "gpt-4o-mini" : "gemini-2.5-flash");
            setError(null);
          }}
          className="w-full"
        >
          <option value="openai">OpenAI</option>
          <option value="gemini">Gemini</option>
        </select>
        {providerConfig[provider]
          ? <p className="text-[11px] text-muted">Using the {provider === "openai" ? "OpenAI" : "Gemini"} API key configured on the server. Your key stays on the server.</p>
          : provider === "openai"
            ? <>
            <input
              type="password"
              autoComplete="off"
              aria-label="OpenAI API key"
              placeholder="OpenAI API key"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full"
            />
            <p className="text-[11px] text-muted">Your key stays in memory and is sent only to OpenAI.</p>
            </>
            : <p className="text-[11px] text-muted">Set GEMINI_API_KEY on the server to use Gemini.</p>}
        <input
          aria-label={`${provider === "openai" ? "OpenAI" : "Gemini"} model`}
          placeholder="Model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className="w-full"
        />
        <p className="text-[11px] text-muted">Chat, editor text, and table/index metadata are sent to {provider === "openai" ? "OpenAI" : "Google Gemini"}.</p>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3" aria-live="polite">
        {messages.length === 0 && (
          <div className="flex gap-2 text-muted">
            <Bot size={16} className="mt-0.5 shrink-0" />
            <p>Ask about DynamoDB or request a PartiQL query. Review suggestions before applying or running them.</p>
          </div>
        )}
        {messages.map((message, index) => {
          return (
            <div key={index} className={`rounded border border-border p-2 ${message.role === "user" ? "bg-raised" : "bg-bg/60"}`}>
              <div className="mb-1 text-[11px] font-semibold text-muted">{message.role === "user" ? "You" : "DyanoPilot"}</div>
              <MessageMarkdown content={message.content} assistant={message.role === "assistant"} onApply={onApply} />
            </div>
          );
        })}
        {busy && <div className="text-[12px] text-muted">DyanoPilot is thinking…</div>}
        {error && <div role="alert" className="rounded-sm bg-danger/15 px-2 py-1.5 text-[12px] text-danger">{error}</div>}
        <div ref={end} />
      </div>
      <div className="border-t border-border p-2">
        <textarea
          aria-label="Message DyanoPilot"
          placeholder="Ask DyanoPilot…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={3}
          className="mb-2 w-full resize-y"
        />
        <button onClick={() => void send()} disabled={busy || (provider === "openai" ? !providerConfig.openai && !apiKey.trim() : !providerConfig.gemini) || !prompt.trim()} className="flex items-center gap-1 rounded-sm bg-accent px-2.5 py-1 text-on-accent">
          <Send size={13} />{busy ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}
