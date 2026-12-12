// BSD-159: Verlauf eines Chats aus Astryx-Bausteinen – Nachrichten des Nutzers als Blase, Antworten als Teile:
// Thinking einklappbar, Text als Markdown (lokal gerendert, kein HTML, keine fremden Bilder), Tool-Karten mit Status
// und Freigabe, Hinweise, Fehler mit Retry, Tokens/Kosten je Antwort (BSD-74).
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ChatMessage, ChatMessageBubble, ChatMessageList, ChatToolCalls, type ChatToolCallItem } from "@astryxdesign/core/Chat";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Markdown } from "@astryxdesign/core/Markdown";
import { formatCost, formatTokens, PAGE_URI, type ChatPart, type ChatTurnBuilder, type TranscriptItem, type TurnUsage } from "@based/brain";
import { createContext, memo, useContext, type ComponentType, type ReactNode } from "react";
import { BasedButton, BasedApproval } from "@based/ui/astryx";
import { AgentBar } from "../components/AgentMark.js";
import type { PendingApproval } from "./controller.js";
import { objectFromLink, routeOfObject } from "../shell/objects.js";
import { routeToHash } from "../shell/router.js";

/** Erweiterungen der Antwortanzeige (Agent Brain: Zitate → nummerierte Quellen mit Sprung zum Block). */
export interface AnswerHooks {
  /** Text vor dem Markdown umformen (ein React-Hook, wird immer aufgerufen). */
  useText: (text: string, streaming: boolean) => string;
  /** Links mit eigenem Schema (`based-cite:`). */
  Link?: ComponentType<{ href: string; children: ReactNode }>;
  /** Zusätze am Ende eines Antwort-Turns (Nummer der Nutzer-Nachricht davor, ab 1). */
  turnExtras?: (userOrdinal: number) => ReactNode;
}
const identity = (t: string) => t;
export const AnswerHooksContext = createContext<AnswerHooks>({ useText: identity });

function MarkdownLink({ href, children }: { href: string; children: ReactNode }) {
  const { Link } = useContext(AnswerHooksContext);
  if (Link && href.startsWith("based-cite:")) return <Link href={href}>{children}</Link>;
  return href.startsWith("#") ? <a href={href}>{children}</a> : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

/**
 * Links auf Dinge in Based werden Sprünge innerhalb der App: `based://page/<id>` wie bisher, seit Etappe 1
 * (12.12.2026) jede Art mit eigener Seite (`based://person/…`, `based://call/…`, `based://mail/…` …).
 */
export const internalLinks = (md: string) => md.replaceAll(PAGE_URI, "#page-").replace(/based:\/\/[a-z][a-z0-9-]{0,31}\/[^\s)<>"']+/g, (link) => {
  const ref = objectFromLink(link);
  const r = ref ? routeOfObject(ref) : undefined;
  return r ? "#" + routeToHash(r) : link;
});

const MD_COMPONENTS = {
  // Keine Bilder von fremden Servern: der Link bleibt, geladen wird nichts.
  image: ({ src, alt }: { src: string; alt: string }) => (
    <a className="chat-image-link" href={src} target="_blank" rel="noopener noreferrer">{alt ? `Image: ${alt}` : "Image"}</a>
  ),
  link: MarkdownLink,
};

/** Markdown einer Antwort; nur neu geparst, wenn sich der Text ändert (BSD-74: kein Re-Parse je Delta anderer Teile). */
export const AnswerMarkdown = memo(function AnswerMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const hooks = useContext(AnswerHooksContext);
  const shown = hooks.useText(text, streaming);
  return (
    <Markdown isStreaming={streaming} density="compact" contentWidth="100%" headingLevelStart={3} components={MD_COMPONENTS}>
      {internalLinks(shown)}
    </Markdown>
  );
});

export function usageLine(u: TurnUsage): string | undefined {
  const tokens = u.inputTokens + u.outputTokens;
  if (tokens === 0 && u.costUSD === 0) return undefined;
  const cost = u.costUSD > 0 ? ` · ${u.estimated ? "~" : ""}${formatCost(u.costUSD)}` : "";
  return `${formatTokens(tokens)} tokens${cost}`;
}

const TOOL_LABELS: Record<string, string> = {
  search: "Search", calendar_events: "Read calendar", read_page: "Read page", list_pages: "List pages", create_page: "Create page", append_markdown: "Append to page",
  replace_page_content: "Rewrite page", find_replace: "Edit text", update_page: "Update page", list_databases: "List databases",
  query_database: "Query database", add_row: "Add row", update_row: "Update row",
  // Agent-Parität: dieselben Werkzeuge wie über MCP
  read_blocks: "Read blocks", edit_blocks: "Edit blocks", move_page: "Move page", duplicate_page: "Duplicate page", trash_page: "Move to Trash", restore_page: "Restore page",
  list_trash: "List Trash", backlinks: "Backlinks", set_favorite: "Favorite", undo_last: "Undo", based_guide: "Read guide", read_board: "Read board", draw_board: "Draw on board",
  list_files: "List files", database_schema: "Read schema", create_database: "Create database", update_database: "Update database", list_views: "List views",
  create_view: "Create view", update_view: "Update view", delete_view: "Delete view",
  add_rows: "Add rows", update_rows: "Update rows", delete_forever: "Ask to delete forever", empty_trash: "Ask to empty Trash",
  list_meetings: "List meetings", read_meeting: "Read meeting", update_meeting: "Update meeting",
  more_tools: "Look up tools", run_tool: "Run tool",
  page_history: "Version history", read_version: "Read version", restore_version: "Restore version",
  get_workspace: "Read workspace", update_workspace: "Update workspace", create_teamspace: "Create teamspace", update_teamspace: "Update teamspace", delete_teamspace: "Delete teamspace",
};

function toolItem(p: ChatPart): ChatToolCallItem {
  const status = p.status === "running" ? "running" : p.status === "waiting" ? "pending" : p.status === "failed" ? "error" : "complete";
  const item: ChatToolCallItem = { key: p.id, name: TOOL_LABELS[p.toolName] ?? p.toolName, status };
  if (p.detail) item.target = p.detail;
  if (p.status === "failed" && p.output) item.errorMessage = p.output;
  if (p.output) item.resultDetail = <CodeBlock code={p.output} language="plaintext" hasLanguageLabel={false} />;
  return item;
}

/** „Undo“ an Agenten-Aktionen: was schon zurückgenommen wurde (oder warum nicht) und der Auslöser. */
export interface ToolUndo {
  results: Readonly<Record<string, { text: string; ok: boolean; pending?: boolean }>>;
  /** Nur Kennungen dieser Sitzung zeigen den Knopf (ältere Schritte hat der Store nicht mehr). */
  session: string | undefined;
  run: (callID: string, token: string) => void;
}

function ToolCard({ part, approval, onAnswer, undo }: { part: ChatPart; approval: PendingApproval | undefined; onAnswer: (id: string, ok: boolean) => void; undo: ToolUndo | undefined }) {
  const token = part.status === "done" && undo?.session && part.undo?.startsWith(undo.session + ":") ? part.undo : undefined;
  const result = undo?.results[part.id];
  return (
    <div className="chat-tool" data-testid="tool-card" data-tool={part.toolName} data-status={part.status}>
      <div className="chat-tool-row">
        {/* BSD-600: gekürzter Titel ist per Tooltip ganz lesbar */}
        <div className="chat-tool-calls" title={part.detail ? `${TOOL_LABELS[part.toolName] ?? part.toolName} ${part.detail}` : undefined}>
          <ChatToolCalls calls={[toolItem(part)]} />
        </div>
        {undo && token && (!result || result.pending) ? (
          <BasedButton variant="ghost" label="Undo" ariaLabel={`Undo ${(TOOL_LABELS[part.toolName] ?? part.toolName).toLowerCase()}${part.detail ? ` “${part.detail}”` : ""}`} busy={result?.pending === true} onClick={() => undo.run(part.id, token)} />
        ) : null}
        {result && !result.pending && result.ok ? <span className="t-desc chat-tool-undone" role="status" data-testid="tool-undone">{result.text}</span> : null}
      </div>
      {result && !result.pending && !result.ok ? <p className="t-desc chat-tool-note" role="status" data-testid="tool-undo-failed">{result.text}</p> : null}
      {approval ? (
        <BasedApproval testID="chat-approval" always={false} text={`Based wants to ${(TOOL_LABELS[part.toolName] ?? part.toolName).toLowerCase()}${part.detail ? ` “${part.detail}”` : ""}.`}
          onAnswer={(c) => onAnswer(part.id, c !== "deny")} />
      ) : null}
    </div>
  );
}

function Thinking({ part }: { part: ChatPart }) {
  const running = part.status === "running";
  return (
    <Collapsible defaultIsOpen={false} chevronPosition="start" className="chat-thinking" data-testid="thinking" trigger={<span className="t-meta">{running ? "Thinking…" : "Thought"}</span>}>
      <p className="t-desc chat-thinking-text">{part.text}</p>
    </Collapsible>
  );
}

function AssistantTurn({ turn, last, approvals, onAnswer, onRetry, ordinal, undo }: { turn: ChatTurnBuilder; last: boolean; approvals: readonly PendingApproval[]; undo: ToolUndo | undefined; onAnswer: (id: string, ok: boolean) => void; onRetry: () => void; ordinal: number }) {
  const { turnExtras } = useContext(AnswerHooksContext);
  const usage = usageLine(turn.usage);
  const meta = [turn.model, usage].filter(Boolean).join(" · ");
  return (
    <ChatMessage sender="assistant">
      <div className="chat-answer" data-testid="assistant-message" data-done={turn.done ? "" : undefined}>
        <AgentBar label="Answer from Based" />
        <div className="chat-answer-body">
          {turn.parts.map((p) => {
            if (p.kind === "thinking") return <Thinking key={p.id} part={p} />;
            if (p.kind === "tool") return <ToolCard key={p.id} part={p} approval={approvals.find((a) => a.call.id === p.id)} onAnswer={onAnswer} undo={undo} />;
            return p.text ? <div key={p.id} className="chat-text" data-testid="answer-text"><AnswerMarkdown text={p.text} streaming={p.status === "running"} /></div> : null;
          })}
          {!turn.done && turn.parts.length === 0 ? <span className="t-meta chat-pending" role="status">Based is thinking…</span> : null}
          {turn.notices.map((n, i) => <p key={i} className="t-meta">{n}</p>)}
          {turn.error && turn.stopped ? <p className="t-meta" data-testid="stopped">Stopped.</p> : null}
          {turn.error && !turn.stopped ? (
            <Banner status="error" title="The answer failed" description={turn.error} endContent={last ? <Button label="Retry" onClick={onRetry} /> : undefined} />
          ) : null}
          {turnExtras?.(ordinal)}
          {meta && turn.done ? <span className="t-data chat-meta" data-testid="turn-usage">{meta}</span> : null}
        </div>
      </div>
    </ChatMessage>
  );
}

export function ChatMessages({ items, running, approvals, onAnswer, onRetry, empty, undo }: {
  /** „Undo“ an Agenten-Aktionen; ohne: kein Knopf (z. B. Coding-Sitzungen, die nicht in den Workspace schreiben). */
  undo?: ToolUndo | undefined;
  items: readonly TranscriptItem[];
  running: boolean;
  approvals: readonly PendingApproval[];
  onAnswer: (id: string, ok: boolean) => void;
  onRetry: () => void;
  empty: ReactNode;
}) {
  const lastAssistant = items.findLastIndex((i) => i.kind === "assistant");
  // Nummer der Nutzer-Nachricht vor jedem Eintrag (für Zusätze je Turn).
  const ordinals: number[] = [];
  items.reduce((n, item) => {
    const m = item.kind === "user" ? n + 1 : n;
    ordinals.push(m);
    return m;
  }, 0);
  return (
    <ChatMessageList isStreaming={running} density="compact" emptyState={empty} align="top">
      {items.map((item, i) =>
        item.kind === "user" ? (
          <ChatMessage key={item.id} sender="user">
            <ChatMessageBubble variant="ghost"><span className="chat-user-text" data-testid="user-message">{item.text}</span></ChatMessageBubble>
          </ChatMessage>
        ) : (
          <AssistantTurn key={item.id} turn={item.turn} last={i === lastAssistant && i === items.length - 1} approvals={approvals} onAnswer={onAnswer} onRetry={onRetry} ordinal={ordinals[i]!} undo={undo} />
        ),
      )}
    </ChatMessageList>
  );
}
