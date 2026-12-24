// BSD-159: Verlauf eines Chats aus Astryx-Bausteinen – Nachrichten des Nutzers als Blase, Antworten als Teile:
// Thinking einklappbar, Text als Markdown (lokal gerendert, kein HTML, keine fremden Bilder), Tool-Karten mit Status
// und Freigabe, Hinweise, Fehler mit Retry, Tokens/Kosten je Antwort (BSD-74).
import { failureText } from "./failureText.js";
import { appearanceStore } from "../appearance.js";
import { useNow } from "../home/hooks.js";
import { ArtifactText } from "./ArtifactWorkspace.js";
import { MentionText } from "../components/MentionText.js";
import { GithubReview } from "./GithubReview.js";
import { ChangePreview } from "../components/ChangePreview.js";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ChatMessage, ChatMessageBubble, ChatMessageList, ChatToolCalls, type ChatToolCallItem } from "@astryxdesign/core/Chat";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Markdown } from "@astryxdesign/core/Markdown";
import { formatCost, formatTokens, PAGE_URI, type ChatPart, type ChatTurnBuilder, type TranscriptItem, type TurnUsage } from "@based/brain";
import { createContext, memo, useSyncExternalStore, useContext, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { BasedButton, BasedApproval, BasedIconButton } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { Icon } from "../icons.js";
import { speakableText } from "./commands.js";
import { researchQuestion, type RewriteKind } from "./controller.js";
import { AgentBar } from "../components/AgentMark.js";
import type { PendingApproval } from "./controller.js";
import { objectFromLink, routeOfObject } from "../shell/objects.js";
import { routeToHash } from "../shell/router.js";
import { AnswerLink, AnswerSource, answerComponents } from "./AnswerParts.js";
import { prepareAnswer } from "./answerText.js";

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
  return <AnswerLink href={href}>{children}</AnswerLink>;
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

// Inhalt einer Antwort (AnswerParts.tsx): Links und Erwähnungen, Bilder nur auf Wunsch, Formeln, Diagramme; Code
// rollt waagerecht statt umzubrechen.
const MD_COMPONENTS = answerComponents({
  link: MarkdownLink,
  code: ({ code, language }) => <CodeBlock code={code} language={language ?? "plaintext"} isCollapsible />,
});

/** Markdown einer Antwort; nur neu geparst, wenn sich der Text ändert (BSD-74: kein Re-Parse je Delta anderer Teile). */
export const AnswerMarkdown = memo(function AnswerMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const hooks = useContext(AnswerHooksContext);
  const shown = hooks.useText(text, streaming);
  const source = useMemo(() => ({ text: shown, streaming }), [shown, streaming]);
  return (
    <AnswerSource.Provider value={source}>
      <Markdown isStreaming={streaming} density="compact" contentWidth="100%" headingLevelStart={3} components={MD_COMPONENTS} autolink="gfm">
        {prepareAnswer(shown, streaming)}
      </Markdown>
    </AnswerSource.Provider>
  );
});

export function usageLine(u: TurnUsage): string | undefined {
  const tokens = u.inputTokens + u.outputTokens;
  if (tokens === 0 && u.costUSD === 0) return undefined;
  const cost = u.costUSD > 0 ? ` · ${u.estimated ? "~" : ""}${formatCost(u.costUSD)}` : "";
  return `${formatTokens(tokens)} tokens${cost}`;
}

const TOOL_LABELS: Record<string, string> = {
  search: "Search", calendar_events: "Read calendar", workspace_calendar_find: "Find events", workspace_calendar_free: "Find free times",
  workspace_calendar_create_event: "Create event", workspace_calendar_update_event: "Edit event", workspace_calendar_delete_event: "Request event deletion", read_page: "Read page", list_pages: "List pages", create_page: "Create page", append_markdown: "Append to page",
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
  // Websuche und Deep Research (nach Odysseus)
  web_search: "Search the web", web_fetch: "Read web page", research_plan: "Plan research", research_notes: "Take notes",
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

/**
 * Nachrichtenaktionen nach Odysseus (Copy, Edit, Regenerate, Shorter/Simpler, Fork, Read aloud). Ohne: keine Leiste
 * (z. B. Gespräche aus Claude Code, die nur gelesen werden).
 */
export interface MessageActions {
  /** Eine Antwort läuft: nichts, was den Verlauf ändert. */
  busy: boolean;
  schedule?: (text: string) => void;
  edit: (ordinal: number) => void;
  rewrite: (ordinal: number, kind: RewriteKind) => void;
  fork?: ((ordinal: number) => void) | undefined;
  /** Antwort als Seite im Workspace ablegen (Recherche-Berichte, Entwürfe). */
  savePage?: ((ordinal: number) => void) | undefined;
  /** Aus diesem Austausch einen Skill machen (Vorlage für später, nach Odysseus' Skill-Extraktion). */
  saveSkill?: ((ordinal: number) => void) | undefined;
}

const LABEL_OF_VARIANT: Record<string, string> = { again: "Regenerated", shorter: "Shorter", simpler: "Simpler" };

/** Vorlesen über die Sprachausgabe des Systems; ein Satz zur Zeit, ein zweiter Klick hört auf. */
function useSpeech(text: string): { supported: boolean; speaking: boolean; toggle: () => void } {
  const synth = typeof globalThis.speechSynthesis === "object" ? globalThis.speechSynthesis : undefined;
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => { if (speaking) synth?.cancel(); }, [speaking, synth]);
  const toggle = () => {
    if (!synth) return;
    if (speaking) { synth.cancel(); setSpeaking(false); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(speakableText(text));
    u.onend = u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  };
  return { supported: !!synth && typeof SpeechSynthesisUtterance === "function", speaking, toggle };
}

function CopyButton({ text, what }: { text: string; what: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <BasedIconButton label={done ? "Copied" : `Copy ${what}`} icon={<Icon name={done ? "check" : "duplicate"} size={16} />} testID="chat-copy"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true), () => undefined); }} />
  );
}

function UserActions({ text, ordinal, actions }: { text: string; ordinal: number; actions: MessageActions }) {
  return (
    <div className="chat-actions chat-actions-user" role="toolbar" aria-label="Message actions" data-testid="user-actions">
      <CopyButton text={text} what="message" />
      {actions.schedule && <BasedIconButton label="Schedule this message" icon={<Icon name="calendar" size={16} />} onClick={() => actions.schedule?.(text)} />}
      <BasedIconButton label="Edit message" tooltip="Edit message (↑ in an empty field edits the last one)" icon={<Icon name="edit" size={16} />} disabled={actions.busy} testID="chat-edit" onClick={() => actions.edit(ordinal)} />
    </div>
  );
}

function AnswerActions({ text, ordinal, actions, details }: { text: string; details: ReactNode; ordinal: number; actions: MessageActions }) {
  const speech = useSpeech(text);
  const [menuOpen, setMenuOpen] = useState(false);
  const more = (at: HTMLElement) => {
    setMenuOpen(true);
    showMenu([
      { label: "Shorter", icon: "cut", hint: "Rewrite shorter", disabled: actions.busy || !text, run: () => actions.rewrite(ordinal, "shorter") },
      { label: "Simpler", icon: "bulb", hint: "Plain language", disabled: actions.busy || !text, run: () => actions.rewrite(ordinal, "simpler") },
      ...(actions.savePage || actions.saveSkill ? [{ separator: true as const }] : []),
      ...(actions.savePage ? [{ label: "Save as page", icon: "page", hint: "Keep this answer in your notes", disabled: !text, run: () => actions.savePage?.(ordinal) }] : []),
      ...(actions.saveSkill ? [{ label: "Save as skill…", icon: "research", hint: "Reuse it with /name", disabled: actions.busy || !text, run: () => actions.saveSkill?.(ordinal) }] : []),
      ...(actions.fork ? [{ separator: true as const }, { label: "Fork from here", icon: "branch", hint: "Continue in a copy", disabled: actions.busy, run: () => actions.fork?.(ordinal) }] : []),
    ], at, { label: "More actions", onClose: () => setMenuOpen(false) });
  };
  return (
    <div className="chat-actions" role="toolbar" aria-label="Answer actions" data-testid="answer-actions">
      {text ? <CopyButton text={text} what="answer" /> : null}
      <BasedIconButton label="Regenerate" tooltip="Write this answer again" icon={<Icon name="sync" size={16} />} disabled={actions.busy} testID="chat-regenerate" onClick={() => actions.rewrite(ordinal, "again")} />
      {speech.supported && text ? <BasedIconButton label={speech.speaking ? "Stop reading" : "Read aloud"} icon={<Icon name={speech.speaking ? "stop" : "speaker"} size={16} />} pressed={speech.speaking} testID="chat-speak" onClick={speech.toggle} /> : null}
      {details}
      <BasedIconButton label="More actions" icon={<Icon name="more" size={16} />} menu={{ expanded: menuOpen }} testID="chat-more" onClick={more} />
    </div>
  );
}

/** Frühere Fassungen einer Antwort durchblättern (‹ 2 / 3 ›); die neueste ist die, mit der der Chat weitergeht. */
function VariantNav({ index, count, label, onMove }: { index: number; count: number; label: string | undefined; onMove: (i: number) => void }) {
  return (
    <div className="chat-variants" role="group" aria-label="Answer versions" data-testid="answer-versions">
      <BasedIconButton label="Previous version" icon={<Icon name="back" size={16} />} disabled={index === 0} onClick={() => onMove(index - 1)} />
      <span className="t-data" aria-live="polite">{index + 1} / {count}</span>
      <BasedIconButton label="Next version" icon={<Icon name="forward" size={16} />} disabled={index === count - 1} onClick={() => onMove(index + 1)} />
      {label ? <span className="t-meta">{label}</span> : null}
    </div>
  );
}

/** Die Marke von /compact: alles darüber kennt das Modell nur noch als Zusammenfassung. */
function CompactedMarker({ turn }: { turn: ChatTurnBuilder }) {
  const c = turn.compacted!;
  return (
    <div className="chat-compacted" data-testid="chat-compacted">
      <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<span className="t-meta">Earlier messages summarized · {c.turns} {c.turns === 1 ? "turn" : "turns"}</span>}>
        <div className="chat-text"><AnswerMarkdown text={c.summary} streaming={false} /></div>
      </Collapsible>
    </div>
  );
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
        <><ChangePreview text={approval.preview} /><BasedApproval testID="chat-approval" always={false} text={`Based wants to ${(TOOL_LABELS[part.toolName] ?? part.toolName).toLowerCase()}${part.detail ? ` “${part.detail}”` : ""}.`}
          onAnswer={(c) => onAnswer(part.id, c !== "deny")} /></>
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

// Only group known reads. Unknown operations, approvals, failed steps and undo controls stay inline.
const READ_STEPS = new Set([
  "search", "list_pages", "read_page", "read_blocks", "list_files", "backlinks", "get_workspace",
  "web_search", "web_fetch", "research_plan", "research_notes", "list_databases", "query_database",
  "database_schema", "list_views", "list_meetings", "read_meeting", "calendar_events",
  "workspace_calendar_find", "workspace_calendar_free", "page_history", "read_version",
]);

function Elapsed({ start }: { start: number }) {
  const now = useNow(1000);
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return <time className="t-meta">{seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + seconds % 60 + "s"}</time>;
}

function Activity({ turn, meta, start, active, expanded, toggle }: {
  turn: ChatTurnBuilder; meta: string; start: number | undefined; active: boolean; expanded: boolean; toggle: () => void;
}) {
  const steps = turn.parts.filter(p => p.kind === "tool");
  const pending = steps.find(p => p.status === "waiting");
  const working = steps.findLast(p => p.status === "running");
  const thinking = turn.parts.some(p => p.kind === "thinking");
  const phase = pending ? "Needs approval" : working ? TOOL_LABELS[working.toolName] ?? working.toolName.replaceAll("_", " ")
    : turn.parts.at(-1)?.kind === "text" ? "Writing" : turn.isThinking || turn.parts.at(-1)?.kind === "thinking" ? "Thinking" : "Working";
  const count = steps.length + (steps.length === 1 ? " step" : " steps");
  const label = active ? phase : steps.length ? count : thinking ? "Thought" : "Details";
  if (!active && !steps.length && !thinking) return null;
  const canExpand = !!meta || thinking || steps.some(step => READ_STEPS.has(step.toolName) && step.status === "done");
  return <section className="chat-activity" data-testid="chat-activity">
    {canExpand ? <BasedButton variant="ghost" label={label} icon={<Icon name={expanded ? "down" : "forward"} size={16} />}
      ariaLabel={(expanded ? "Hide" : "Show") + " details · " + label} onClick={toggle} /> : <span className="chat-phase">{label}</span>}
    {active && <><span role="status" className="sr-only">{phase}</span>
      {start !== undefined && <Elapsed start={start} />}</>}
    {active && steps.length > 0 && <span className="t-meta">{count}</span>}
    {active && !pending && <span className="chat-pending dot agent" aria-hidden="true" />}
  </section>;
}

function AssistantTurn({ turn, active, start, last, approvals, onAnswer, onRetry, ordinal, undo, actions }: { turn: ChatTurnBuilder; active: boolean; start: number | undefined; last: boolean; approvals: readonly PendingApproval[]; undo: ToolUndo | undefined; onAnswer: (id: string, ok: boolean) => void; onRetry: () => void; ordinal: number; actions: MessageActions | undefined }) {
  const render = (text: string) => <AnswerMarkdown text={text} streaming={false} />;
  const { turnExtras } = useContext(AnswerHooksContext);
  const count = turn.variants.length + 1;
  const [shown, setShown] = useState<number | undefined>(undefined);
  const defaults = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get);
  const [details, setDetails] = useState<boolean>();
  const expanded = details ?? defaults.agentDetails;
  if (turn.compacted) return <CompactedMarker turn={turn} />;
  const viewing = shown !== undefined && shown < count - 1 ? turn.variants[shown] : undefined;
  const usage = usageLine({ ...turn.usage, costUSD: turn.usage.costUSD || turn.costUSD || 0 });
  const meta = viewing ? viewing.model ?? "" : [turn.model, usage].filter(Boolean).join(" · ");
  const plain = turn.done && !viewing && turn.parts.every(p => p.kind === "text");
  const versionLabel = viewing ? `${viewing.label ? LABEL_OF_VARIANT[viewing.label] ?? viewing.label : "Original"} · earlier version` : turn.variantLabel ? LABEL_OF_VARIANT[turn.variantLabel] ?? turn.variantLabel : undefined;
  return (
    <ChatMessage sender="assistant">
      <div className="chat-answer" data-testid="assistant-message" data-done={turn.done ? "" : undefined} data-last={last ? "" : undefined}>
        <AgentBar label="Answer from Based" />
        <div className="chat-answer-body">
          {count > 1 && turn.done ? <VariantNav index={shown ?? count - 1} count={count} label={versionLabel} onMove={setShown} /> : null}
          {actions && !viewing && <Activity turn={turn} meta={meta} active={active} start={start} expanded={expanded} toggle={() => setDetails(!expanded)} />}
          {!plain && meta && (turn.done || expanded) && <span hidden={!!actions && !expanded && !viewing} className="t-meta chat-meta" data-testid="turn-usage">{meta}</span>}
          {viewing ? <div className="chat-text" data-testid="answer-text"><ArtifactText text={viewing.text} render={render} /></div> : turn.parts.map((p) => {
            if (p.kind === "thinking") return <section key={p.id} hidden={!!actions && !expanded}><Thinking part={p} /></section>;
            if (p.kind === "tool" && actions && !expanded && p.status === "done" && !p.undo &&
                READ_STEPS.has(p.toolName) && !approvals.some(a => a.call.id === p.id)) return null;
            if (p.kind === "tool") return <ToolCard key={p.id} part={p} approval={approvals.find((a) => a.call.id === p.id)} onAnswer={onAnswer} undo={undo} />;
            return p.text ? <div key={p.id} className="chat-text" data-testid="answer-text">{turn.done && !turn.error && !turn.stopped && !turn.isError
              ? <ArtifactText text={p.text} render={render} />
              : <AnswerMarkdown text={p.text} streaming={p.status === "running"} />}</div> : null;
          })}
          {!actions && !turn.done && turn.parts.length === 0 ? <span className="t-meta chat-pending" role="status">Based is thinking…</span> : null}
          {turn.notices.map((n, i) => <p key={i} className="t-meta">{n}</p>)}
          {turn.error && turn.stopped ? <p className="t-meta" data-testid="stopped">Stopped.</p> : null}
          {turn.error && !turn.stopped ? (
            <Banner status="error" title="The answer failed" description={failureText(turn.error)} endContent={last ? <Button label="Retry" onClick={onRetry} /> : undefined} />
          ) : null}
          {turnExtras?.(ordinal)}
          {plain && meta && <span hidden={!!actions && !expanded} className="t-meta chat-meta" data-testid="turn-usage">{meta}</span>}
          {actions && turn.done && ordinal > 0 ? <AnswerActions text={viewing?.text ?? turn.text} ordinal={ordinal} actions={actions}
            details={plain && meta ? <BasedIconButton label="Model and usage" pressed={expanded} icon={<Icon name="model" size={16} />}
              onClick={() => setDetails(!expanded)} /> : null} /> : null}
        </div>
      </div>
    </ChatMessage>
  );
}

export function ChatMessages({ items, running, approvals, onAnswer, onRetry, empty, undo, actions }: {
  /** Nachrichtenaktionen (Edit, Regenerate …); ohne: keine. */
  actions?: MessageActions | undefined;
  /** „Undo“ an Agenten-Aktionen; ohne: kein Knopf (z. B. Coding-Sitzungen, die nicht in den Workspace schreiben). */
  undo?: ToolUndo | undefined;
  items: readonly TranscriptItem[];
  running: boolean;
  approvals: readonly PendingApproval[];
  onAnswer: (id: string, ok: boolean) => void;
  onRetry: () => void;
  empty: ReactNode;
}) {
  const lastPrompt = items.findLast(i => i.kind === "user");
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
            <div className="chat-user">
              <ChatMessageBubble variant="ghost">
                {researchQuestion(item.text) !== undefined ? <span className="chat-research-tag t-meta" data-testid="research-tag"><Icon name="research" size={12} /> Deep research</span> : null}
                <span className="chat-user-text" data-testid="user-message"><MentionText text={researchQuestion(item.text) ?? item.text} /></span>
              </ChatMessageBubble>
              <GithubReview text={item.text} />
              {actions ? <UserActions text={item.text} ordinal={ordinals[i]!} actions={actions} /> : null}
              {running && i === items.length - 1 && <small className="t-desc chat-pending" role="status">Starting…</small>}
            </div>
          </ChatMessage>
        ) : (
          <AssistantTurn key={item.id} active={running && !item.turn.done && i === items.length - 1} start={lastPrompt?.at} turn={item.turn} last={i === lastAssistant && i === items.length - 1} approvals={approvals} onAnswer={onAnswer} onRetry={onRetry} ordinal={ordinals[i]!} undo={undo} actions={actions} />
        ),
      )}
    </ChatMessageList>
  );
}
