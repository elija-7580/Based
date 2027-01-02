// BSD-159: Verlauf eines Chats aus Astryx-Bausteinen – Nachrichten des Nutzers als Blase, Antworten als Teile:
// Thinking einklappbar, Text als Markdown (lokal gerendert, kein HTML, keine fremden Bilder), Tool-Karten mit Status
// und Freigabe, Hinweise, Fehler mit Retry, Tokens/Kosten je Antwort (BSD-74).
import { failureText } from "./failureText.js";
import { AttachedDocuments, attachedDocuments } from "./AttachedDocuments.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { appearanceStore } from "../appearance.js";
import { useNow } from "../home/hooks.js";
import { ArtifactText } from "./ArtifactWorkspace.js";
import { MentionText } from "../components/MentionText.js";
import { GithubReview } from "./GithubReview.js";
import { ChangePreview } from "../components/ChangePreview.js";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ChatMessage, ChatMessageBubble, ChatMessageList } from "@astryxdesign/core/Chat";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Markdown } from "@astryxdesign/core/Markdown";
import { formatCost, formatTokens, SERVER_RESTARTED, PAGE_URI, type ChatPart, type ChatTurnBuilder, type TranscriptItem, type TurnUsage } from "@based/brain";
import { createContext, memo, useSyncExternalStore, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { BasedButton, BasedApproval, BasedIconButton, BasedToast } from "@based/ui/astryx";
import { copyText } from "../shell/copyText.js";
import { showMenu } from "@based/ui/native";
import { StatusCircle, useSlices } from "@based/ui";
import { cutOffText, emptyAnswer, NOT_CONFIRMED, unfinished, activityOf, blocksOf, requestsByTurn, secretAskIDs, conversationSteps, type ConversationStep, STEP_STATE, versionLabel } from "./answerView.js";
import { ChatRequests } from "./ChatRequests.js";
import { SecretAsks } from "../secrets/SecretAsks.js";
import type { StoreClient } from "../worker/client.js";
import { acpKind, approvalDetail, basedTool, isCommand, plainOutput, stepPage, stepTarget, targetName, waitingTarget, stepLabel } from "./steps.js";
import { Icon } from "../icons.js";
import { speakableText } from "./commands.js";
import { researchQuestion, type RewriteKind } from "./controller.js";
import { AgentBar } from "../components/AgentMark.js";
import type { PendingApproval } from "./controller.js";
import { ShowBrowser } from "./AgentBrowserPanel.js";
import { ApprovalDetails } from "../home/ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import { objectFromLink, routeOfObject } from "../shell/objects.js";
import { routeToHash } from "../shell/router.js";
import { AnswerReply } from "./AnswerBlock.js";
import { AnswerLink, AnswerSource, answerComponents } from "./AnswerParts.js";
import { prepareAnswer } from "./answerText.js";
import { routeOfView } from "./viewContext.js";

/** Erweiterungen der Antwortanzeige (Agent Brain: Zitate → nummerierte Quellen mit Sprung zum Block). */
export interface AnswerHooks {
  reply?: React.ContextType<typeof AnswerReply>;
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
export const AnswerMarkdown = memo(function AnswerMarkdown({ text, streaming, incomplete = false }: { text: string; streaming: boolean; incomplete?: boolean }) {
  const hooks = useContext(AnswerHooksContext);
  const shown = hooks.useText(text, streaming);
  const source = useMemo(() => ({ text: shown, streaming: streaming || incomplete }), [shown, streaming, incomplete]);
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
  return `${formatTokens(tokens)} tokens${cost}${u.priceUnknown ? " · API price unknown" : ""}`;
}

/**
 * Nachrichtenaktionen nach Odysseus (Copy, Edit, Regenerate, Shorter/Simpler, Fork, Read aloud). Ohne: keine Leiste
 * (z. B. Gespräche aus Claude Code, die nur gelesen werden).
 */
export interface MessageActions extends TurnActions {
  /** Eine Antwort läuft: nichts, was den Verlauf ändert. */
  busy: boolean;
}

/** Ohne `busy`: das kommt über `BusyContext`, damit am Anfang und Ende einer Antwort nur die Leisten neu zeichnen. */
interface TurnActions {
  schedule?: (text: string) => void;
  /** Ohne (Gespräch mit dem Hauptagenten): was gesagt ist, bleibt stehen. */
  edit?: ((ordinal: number) => void) | undefined;
  /** `shown`: der Text der Fassung, die gerade zu sehen ist, wenn es nicht die neueste ist. */
  rewrite?: ((ordinal: number, kind: RewriteKind, shown?: string) => void) | undefined;
  fork?: ((ordinal: number) => void) | undefined;
  /** Um diese Zugänge hatte die letzte Antwort gebeten, jetzt sind sie da: der Agent kann weitermachen. */
  handedOver?: ((names: readonly string[]) => void) | undefined;
  /** Antwort als Seite im Workspace ablegen (Recherche-Berichte, Entwürfe). */
  savePage?: ((ordinal: number, shown?: string) => void) | undefined;
  /** Aus diesem Austausch einen Skill machen (Vorlage für später, nach Odysseus' Skill-Extraktion). */
  saveSkill?: ((ordinal: number, shown?: string) => void) | undefined;
  /** Die Aktionen von jetzt: ein offenes Menü behält sie, auch wenn inzwischen ein anderer Chat dasteht. */
  current?: (() => TurnActions | undefined) | undefined;
}

const BusyContext = createContext(false);

/** Vorlesen über die Sprachausgabe des Systems; ein Satz zur Zeit, ein zweiter Klick hört auf. */
let speaker: object | undefined;
function useSpeech(text: string): { supported: boolean; speaking: boolean; toggle: () => void } {
  const synth = typeof globalThis.speechSynthesis === "object" ? globalThis.speechSynthesis : undefined;
  const [speaking, setSpeaking] = useState(false);
  const mine = useRef<object>(undefined);
  // `cancel()` gilt für alles: Spricht inzwischen eine andere Antwort, bricht diese hier sie nicht ab.
  useEffect(() => () => { if (mine.current && speaker === mine.current) { speaker = undefined; synth?.cancel(); } }, [synth]);
  const toggle = () => {
    if (!synth) return;
    if (speaking) { speaker = undefined; synth.cancel(); setSpeaking(false); return; }
    speaker = undefined;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(speakableText(text));
    u.onend = u.onerror = () => { if (speaker === u) speaker = undefined; setSpeaking(false); };
    speaker = mine.current = u;
    setSpeaking(true);
    synth.speak(u);
  };
  return { supported: !!synth && typeof SpeechSynthesisUtterance === "function", speaking, toggle };
}

function CopyButton({ text, what }: { text: string; what: string }) {
  const [done, setDone] = useState<boolean>();
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(undefined), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return <>
    <BasedIconButton label={done ? "Copied" : `Copy ${what}`} icon={<Icon name={done ? "check" : "duplicate"} size={16} />} testID="chat-copy"
      onClick={() => { setDone(undefined); void copyText(text).then(setDone); }} />
    <BasedToast open={done === false} onClose={() => setDone(undefined)} testID="chat-copy-failed">Could not copy. Select the text to copy it.</BasedToast>
  </>;
}

function UserActions({ text, ordinal, actions }: { text: string; ordinal: number; actions: TurnActions }) {
  const busy = useContext(BusyContext);
  return (
    <div className="chat-actions chat-actions-user" role="toolbar" aria-label="Message actions" data-testid="user-actions">
      <CopyButton text={text} what="message" />
      {actions.schedule && <BasedIconButton label="Schedule this message" icon={<Icon name="calendar" size={16} />} onClick={() => actions.schedule?.(text)} />}
      {actions.edit && <BasedIconButton label="Edit message" tooltip="Edit message (↑ in an empty field edits the last one)" icon={<Icon name="edit" size={16} />} disabled={busy} testID="chat-edit" onClick={() => actions.edit?.(ordinal)} />}
    </div>
  );
}

function AnswerActions({ text, earlier, ordinal, actions, details }: { text: string; /** Zu sehen ist eine frühere Fassung. */ earlier: boolean; details: ReactNode; ordinal: number; actions: TurnActions }) {
  const busy = useContext(BusyContext);
  const speech = useSpeech(text);
  const shown = earlier ? text : undefined;
  const [menuOpen, setMenuOpen] = useState(false);
  const more = (at: HTMLElement) => {
    setMenuOpen(true);
    // Alles im Menü gilt dem Chat, in dem es aufging; steht inzwischen ein anderer da, lehnt der es ab (ChatView, `held`).
    const now = actions.current?.() ?? actions;
    showMenu([
      ...(actions.rewrite ? [
        { label: "Shorter", icon: "cut", hint: "Rewrite shorter", disabled: busy || !text, run: () => now.rewrite?.(ordinal, "shorter", shown) },
        { label: "Simpler", icon: "bulb", hint: "Plain language", disabled: busy || !text, run: () => now.rewrite?.(ordinal, "simpler", shown) },
      ] : []),
      ...(actions.rewrite && (actions.savePage || actions.saveSkill) ? [{ separator: true as const }] : []),
      ...(actions.savePage ? [{ label: "Save as page", icon: "page", hint: "Keep this answer in your notes", disabled: !text, run: () => now.savePage?.(ordinal, shown) }] : []),
      ...(actions.saveSkill ? [{ label: "Save as skill…", icon: "research", hint: "Reuse it with /name", disabled: busy || !text, run: () => now.saveSkill?.(ordinal, shown) }] : []),
      ...(actions.fork ? [{ separator: true as const }, { label: "Fork from here", icon: "branch", hint: "Continue in a copy", disabled: busy, run: () => now.fork?.(ordinal) }] : []),
    ], at, { label: "More actions", onClose: () => setMenuOpen(false) });
  };
  return (
    <div className="chat-actions" role="toolbar" aria-label="Answer actions" data-testid="answer-actions">
      {text ? <CopyButton text={text} what="answer" /> : null}
      {actions.rewrite && <BasedIconButton label="Regenerate" tooltip="Write this answer again" icon={<Icon name="sync" size={16} />} disabled={busy} testID="chat-regenerate" onClick={() => actions.rewrite?.(ordinal, "again")} />}
      {speech.supported && text ? <BasedIconButton label={speech.speaking ? "Stop reading" : "Read aloud"} icon={<Icon name={speech.speaking ? "stop" : "speaker"} size={16} />} pressed={speech.speaking} testID="chat-speak" onClick={speech.toggle} /> : null}
      {details}
      {(actions.rewrite || actions.savePage || actions.saveSkill || actions.fork) && <BasedIconButton label="More actions" icon={<Icon name="more" size={16} />} menu={{ expanded: menuOpen }} testID="chat-more" onClick={more} />}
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
  /** Je Undo-Kennung: Die Kennung eines Aufrufs kommt in anderen Antworten wieder vor. */
  results: Readonly<Record<string, { text: string; ok: boolean; pending?: boolean }>>;
  /** Nur Kennungen dieser Sitzung zeigen den Knopf (ältere Schritte hat der Store nicht mehr). */
  session: string | undefined;
  run: (token: string) => void;
}

export const PREVIEW_UNCHECKED = "Could not check what this would change.";

/** Titel einer Seite zu ihrer Kennung; ohne Angabe bleibt die Kennung weg. */
const StepTitles = createContext<(id: string) => string | undefined>(() => undefined);

/**
 * Eine Zeile je Schritt (v13, Punkt 7): Kreis, was der Agent tat, woran. Gleiche Schritte stehen einmal mit Anzahl. Das
 * Ergebnis klappt auf; Freigabe und „Undo“ stehen an ihrer Zeile. Ein gescheiterter Zwischenschritt bleibt ruhig: Der
 * Agent versucht es meist anders. Rot wird erst die ganze Antwort, wenn sie scheitert.
 */
export function StepRow({ group, approval, onAnswer, undo, cut = false }: { /** Die Antwort brach ab: Was noch lief, läuft nicht mehr. */ cut?: boolean; group: ConversationStep; approval: PendingApproval | undefined; onAnswer: (key: string, ok: boolean) => void; undo: ToolUndo | undefined }) {
  const [open, setOpen] = useState(false);
  const title = useContext(StepTitles);
  const part = group.parts[0]!;
  const many = group.parts.length > 1;
  const same = group.parts.every(p => stepTarget(p) === stepTarget(part));
  const command = isCommand(part);
  const wanted = approval && !approval.preview ? approvalDetail(approval.call.name, approval.call.arguments) : undefined;
  const target = targetName(group.technical || (many && !same) ? "" : waitingTarget(part, approval), title);
  const unconfirmed = cut && group.parts.some(unfinished);
  const token = !many && part.status === "done" && undo?.session && part.undo?.startsWith(undo.session + ":") ? part.undo : undefined;
  const result = many || !part.undo ? undefined : undo?.results[part.undo];
  const misses = group.parts.filter((p) => p.status === "failed").length;
  const failed = misses === group.parts.length;
  const output = part.output ? plainOutput(part.output) : "";
  const targets = many && !same ? group.parts.map((p) => targetName(stepTarget(p), title)).filter(Boolean) : [];
  /** Befehle stehen einzeln in der aufgeklappten Zeile, jeder mit seiner Ausgabe. */
  const nested = many && (command || group.technical);
  // Was der Befehl selbst war, wenn die Zeile seinen Zweck nennt.
  const ran = command && !many && !approval && target !== part.toolName.trim() ? part.toolName.trim() : "";
  const details = [ran, output].filter(Boolean).join("\n\n");
  const more = nested || (many && !same ? targets.length > 0 : !!details);
  const what = group.label.toLowerCase() + (target ? ` “${target}”` : "");
  const page = many ? undefined : stepPage(part);
  const tool = approval && basedTool(approval.call.name);
  const mail = useMailEnvelope(tool, approval?.call.arguments);
  // Agenten vom Server melden nur eine Zeile, nicht die Mail; ihre Mail fragt der Server im Eingang selbst noch einmal.
  const sends = mail.needed && !acpKind(approval?.call.arguments);
  // Ließ sich die Änderung nicht vorausberechnen, steht der Aufruf selbst da.
  const raw = approval?.unchecked && !wanted ? JSON.stringify(approval.call.arguments, null, 2) : undefined;
  return (
    <div className="chat-step" role="listitem" data-testid="tool-card" data-tool={part.toolName} data-status={part.status} data-count={group.parts.length}>
      <div className="chat-step-row">
        <StatusCircle state={failed || unconfirmed ? "stopped" : misses ? "done" : STEP_STATE[part.status] ?? "done"} size={16} />
        {/* BSD-600: der Name bleibt ganz, nur das Ziel kürzt; ganz lesbar per Tooltip */}
        <span className="chat-step-label">{group.label}</span>
        {target ? <span className="chat-step-target" title={target}>{target}</span> : null}
        {many ? <span className="chat-step-count t-meta">{group.parts.length} {group.technical ? "completed" : "times"}</span> : null}
        {misses ? <span className="chat-step-missed t-meta">{many && !failed ? `${misses} didn’t work` : "Didn’t work"}</span> : null}
        {unconfirmed ? <span className="chat-step-missed t-meta">{NOT_CONFIRMED}</span> : null}
        <span className="chat-step-end">
          {page && !(result?.ok && !result.pending) ? <BasedButton variant="ghost" label="Open" ariaLabel={`Open ${target || "page"}`} onClick={() => { window.location.hash = routeToHash({ name: "page", id: page }); }} /> : null}
          {undo && token && !result?.ok ? (
            <BasedButton variant="ghost" label="Undo" ariaLabel={`Undo ${what}`} busy={result?.pending === true} onClick={() => undo.run(token)} />
          ) : null}
          {result && !result.pending && result.ok ? <span className="t-desc chat-tool-undone" role="status" data-testid="tool-undone">{result.text}</span> : null}
          {more ? <BasedIconButton label={open ? "Hide step details" : "Show step details"} icon={<Icon name={open ? "down" : "forward"} size={16} />} pressed={open} onClick={() => setOpen(!open)} /> : null}
        </span>
      </div>
      {failed && !command && !open && output ? <p className="t-desc chat-step-error">{output}</p> : null}
      {open && nested ? <div className="chat-step-nested" role="list" aria-label={group.label}>
        {group.parts.map((p) => <StepRow key={p.id} group={{ id: p.id, label: group.technical ? stepLabel(p.toolName, p.input) : group.label, parts: [p] }} approval={undefined} onAnswer={onAnswer} undo={undo} cut={cut} />)}
      </div> : null}
      {open && many && !nested ? <ul className="chat-step-list t-desc">{targets.map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
      {open && !nested && (!many || same) && details ? <div className="chat-step-output"><CodeBlock code={details} language="plaintext" hasLanguageLabel={false} /></div> : null}
      {result && !result.pending && !result.ok ? <p className="t-desc chat-tool-note" role="status" data-testid="tool-undo-failed">{result.text}</p> : null}
      {approval ? (
        <>{sends ? <ApprovalDetails input={approval.call.arguments} envelope={mail.envelope} mail />
            : approval.checking && !wanted ? <p className="t-desc" role="status">Checking what would change…</p>
            : <ChangePreview text={approval.preview ?? wanted ?? raw} title={approval.preview ? undefined : command || approval.call.name.trim() === wanted ? "Command" : "Details"} />}
          {!sends && approval.unchecked ? <p className="t-desc chat-tool-note" role="status">{PREVIEW_UNCHECKED}</p> : null}
          {sends && mail.failed ? <p className="t-desc chat-tool-note" role="alert">{MAIL_UNCHECKED}</p> : null}
          <ShowBrowser tool={approval.call.name} input={approval.call.arguments} name="Based" />
          <BasedApproval key={approval.key} testID="chat-approval" always={false} checked={!approval.checking && (!sends || !!mail.envelope)} text={wanted === target ? `Based wants to ${group.label.toLowerCase()}.` : `Based wants to ${what}.`}
          onAnswer={(c) => onAnswer(approval.key, c !== "deny")} /></>
      ) : null}
    </div>
  );
}

function Thinking({ part }: { part: ChatPart }) {
  const running = part.status === "running";
  return (
    <Collapsible defaultIsOpen={false} chevronPosition="start" className="chat-thinking" data-testid="thinking" trigger={<span className="t-meta">{running ? "Thinking…" : "Thought"}</span>}>
      <div className="t-desc chat-thinking-text"><AnswerMarkdown text={part.text} streaming={running} /></div>
    </Collapsible>
  );
}

function Elapsed({ start }: { start: number }) {
  const now = useNow(1000);
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return <time className="t-meta">{seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + seconds % 60 + "s"}</time>;
}

function Activity({ turn, meta, start, active, expanded, toggle, reconnecting }: {
  turn: ChatTurnBuilder; meta: string; start: number | undefined; active: boolean; expanded: boolean; toggle: () => void; reconnecting: boolean;
}) {
  const title = useContext(StepTitles);
  const seen = activityOf(turn, active, reconnecting, meta);
  if (!seen) return null;
  const { phase, pending, label, count, canExpand, missed } = seen;
  const target = pending || reconnecting ? "" : targetName(seen.target, title);
  return <section className="chat-activity" data-testid="chat-activity">
    {canExpand ? <BasedButton variant="ghost" label={label} icon={<Icon name={expanded ? "down" : "forward"} size={16} />}
      ariaLabel={(expanded ? "Hide" : "Show") + " details · " + label} onClick={toggle} /> : <span className="chat-phase">{label}</span>}
    {target && <span className="chat-step-target" title={target}>{target}</span>}
    {active && <><span role="status" className="sr-only">{phase}</span>
      {start !== undefined && <Elapsed start={start} />}</>}
    {active && count && <span className="t-meta">{count}</span>}
    {missed && !expanded ? <span className="t-meta chat-step-missed">{missed} didn’t work</span> : null}
    {active && !pending && <span className="chat-pending dot agent" aria-hidden="true" />}
  </section>;
}

/** Worauf sich „das hier“ in der Nachricht bezog: klein darunter, ein Klick öffnet es. Ganze Bereiche stehen nicht da. */
function MessageAbout({ about }: { about: { key: string; label: string } }) {
  const route = routeOfView(about.key);
  if (!route) return null;
  return <a className="t-meta chat-about" href={`#${routeToHash(route)}`} title={about.label} data-testid="message-about">About {about.label}</a>;
}

const AssistantTurn = memo(function AssistantTurn({ item, active, reconnecting, interrupted, cut, start, last, approvals, onAnswer, onRetry, ordinal, undo, actions, client, requests, secrets, onGrow, decidedBelow }: { decidedBelow: string; /** Bitten um einen Zugang, wie `requests`. */ secrets: string; onGrow: () => void; client: StoreClient | undefined; /** Rückfragen dieser Antwort, die noch oder zuletzt hier stehen, durch Leerzeichen getrennt (als Text, damit `memo` greift). */ requests: string; item: Extract<TranscriptItem, { kind: "assistant" }>; active: boolean; reconnecting: boolean; interrupted: boolean; /** Ohne Ende, und niemand arbeitet mehr daran. */ cut: boolean; start: number | undefined; last: boolean; approvals: readonly PendingApproval[]; undo: ToolUndo | undefined; onAnswer: (id: string, ok: boolean) => void; onRetry: () => void; ordinal: number; actions: TurnActions | undefined }) {
  const turn = item.turn;
  const render = (text: string) => <AnswerMarkdown text={text} streaming={false} />;
  const { turnExtras, reply } = useContext(AnswerHooksContext);
  const count = turn.variants.length + 1;
  const [shown, setShown] = useState<number | undefined>(undefined);
  const defaults = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get);
  const [details, setDetails] = useState<boolean>();
  const expanded = details ?? defaults.agentDetails;
  if (turn.compacted) return <CompactedMarker turn={turn} />;
  // Entsteht gerade eine neue Fassung, ist sie zu sehen: Darin kann eine Freigabe warten.
  const viewing = turn.done && shown !== undefined && shown < count - 1 ? turn.variants[shown] : undefined;
  const usage = usageLine({ ...turn.usage, costUSD: turn.usage.costUSD || turn.costUSD || 0 });
  const meta = viewing ? viewing.model ?? "" : [turn.model, usage].filter(Boolean).join(" · ");
  const plain = turn.done && !viewing && turn.parts.every(p => p.kind === "text");
  const nothing = !viewing && !interrupted && !requests && !secrets && emptyAnswer(turn);
  return (
    <ChatMessage sender="assistant">
      <div className="chat-answer" data-testid="assistant-message" data-done={turn.done ? "" : undefined} data-last={last ? "" : undefined}>
        <AgentBar label="Answer from Based" />
        <div className="chat-answer-body">
          {count > 1 && turn.done ? <VariantNav index={shown ?? count - 1} count={count} label={versionLabel(turn, viewing)} onMove={setShown} /> : null}
          {actions && !viewing && <Activity turn={turn} meta={meta} active={active} reconnecting={reconnecting} start={start} expanded={expanded} toggle={() => setDetails(!expanded)} />}
          {!plain && meta && (turn.done || expanded) && <span hidden={!!actions && !expanded && !viewing} className="t-meta chat-meta" data-testid="turn-usage"><ModelLogo model={(viewing ?? turn).model} />{meta}</span>}
          {viewing ? <div className="chat-text" data-testid="answer-text"><ArtifactText text={viewing.text} render={render} /></div> : blocksOf(turn.parts).map((block) => {
            if (Array.isArray(block)) {
              const rows = conversationSteps(actions && !expanded && decidedBelow ? block.filter(p => !decidedBelow.split(" ").includes(p.id)) : block, !actions || expanded, p => approvals.some(a => a.call.id === p.id), active);
              return rows.length ? <div key={block[0]!.id} className="chat-steps" role="list" aria-label="Steps">
                {rows.map(g => <StepRow key={g.id} group={g} approval={approvals.find(a => a.call.id === g.parts[0]!.id)} onAnswer={onAnswer} undo={undo} cut={cut} />)}
              </div> : null;
            }
            const p = block;
            if (p.kind === "thinking") return <section key={p.id} hidden={!!actions && !expanded}><Thinking part={p} /></section>;
            return p.text ? <div key={p.id} className="chat-text" data-testid="answer-text">{turn.done && !turn.error && !turn.stopped && !turn.isError
              ? <AnswerReply.Provider value={last ? reply : undefined}><ArtifactText text={p.text} render={render} /></AnswerReply.Provider>
              : <AnswerMarkdown text={p.text} streaming={p.status === "running"} incomplete />}</div> : null;
          })}
          {client && requests ? <ChatRequests client={client} ids={requests.split(" ")} live={active} onShown={last ? onGrow : undefined} /> : null}
          {secrets && !active ? <SecretAsks ids={secrets.split(" ")} onShown={last ? onGrow : undefined} onDone={last ? actions?.handedOver : undefined} /> : null}
          {!actions && !turn.done && turn.parts.length === 0 ? <span className="t-meta chat-pending" role="status">Based is thinking…</span> : null}
          {turn.notices.map((n, i) => <p key={i} className="t-meta">{n}</p>)}
          {turn.error && turn.stopped ? <p className="t-meta" data-testid="stopped">Stopped.</p> : null}
          {/* Nur der letzte Versuch ist noch offen: dort steht der Fehler mit dem einen „Retry“, ältere sind eine Zeile. */}
          {turn.error && !turn.stopped ? last ? (
            <Banner status="error" title={turn.error === SERVER_RESTARTED ? "The answer was interrupted" : "The answer failed"} description={failureText(turn.error)} endContent={<Button label="Retry" onClick={onRetry} />} />
          ) : <p className="t-meta" data-testid="failed-earlier" title={failureText(turn.error)}>This answer failed.</p> : null}
          {interrupted ? <Banner status="info" title="This answer didn’t finish" description={cutOffText(turn)} endContent={<Button label="Retry" onClick={onRetry} />} /> : null}
          {nothing ? last ? <Banner status="info" title="The model sent an empty answer" description="Try again, or choose another model." endContent={<Button label="Retry" onClick={onRetry} />} /> : <p className="t-meta">The model sent an empty answer.</p> : null}
          {turnExtras?.(ordinal)}
          {plain && meta && <span hidden={!!actions && !expanded} className="t-meta chat-meta" data-testid="turn-usage">{meta}</span>}
          {actions && turn.done && ordinal > 0 && !(turn.error && !turn.stopped && !turn.text) && !(nothing && last) ? <AnswerActions text={viewing?.text ?? turn.text} earlier={!!viewing} ordinal={ordinal} actions={actions}
            details={plain && meta ? <BasedIconButton label="Model and usage" pressed={expanded} icon={<Icon name="model" size={16} />}
              onClick={() => setDetails(!expanded)} /> : null} /> : null}
        </div>
      </div>
    </ChatMessage>
  );
});

const UserTurn = memo(function UserTurn({ item, ordinal, about, starting, actions }: { item: Extract<TranscriptItem, { kind: "user" }>; ordinal: number; /** Der Bezug steht nur, wenn er sich gegenüber der Nachricht davor geändert hat. */ about: boolean; starting: boolean; actions: TurnActions | undefined }) {
  const attachments = useMemo(() => attachedDocuments(item.text), [item.text]);
  const caption = attachments?.caption ?? item.text;
  const question = researchQuestion(caption);
  return (
    <ChatMessage sender="user">
      <div className="chat-user">
        <ChatMessageBubble variant="ghost">
          {question !== undefined ? <span className="chat-research-tag t-meta" data-testid="research-tag"><Icon name="research" size={12} /> Deep research</span> : null}
          <span className="chat-user-text" data-testid="user-message"><MentionText text={question ?? caption} /></span>
          {attachments && <AttachedDocuments files={attachments.files} />}
        </ChatMessageBubble>
        {item.about && about ? <MessageAbout about={item.about} /> : null}
        <GithubReview text={caption} />
        {actions ? <UserActions text={caption} ordinal={ordinal} actions={attachments ? { ...actions, edit: undefined } : actions} /> : null}
        {starting && <small className="t-desc chat-pending" role="status">Starting…</small>}
      </div>
    </ChatMessage>
  );
});

/** Gefragt wird nur in der laufenden Antwort: Eine frühere kann einen Schritt mit derselben Kennung haben. */
const NO_APPROVALS: readonly PendingApproval[] = [];

/**
 * Dieselben Rückrufe über alle Zeichnungen hinweg: aufgerufen wird immer der neueste. So bleiben die Nachrichten stehen,
 * wenn nur eine wächst oder im Eingabefeld getippt wird (vorher zeichnete jede Taste den ganzen Verlauf neu).
 */
function useSteady(p: { onGrow: (() => void) | undefined; actions: MessageActions | undefined; undo: ToolUndo | undefined; onAnswer: (id: string, ok: boolean) => void; onRetry: () => void }) {
  const now = useRef(p);
  now.current = p;
  const calls = useMemo(() => ({ onAnswer: (id: string, ok: boolean) => now.current.onAnswer(id, ok), onRetry: () => now.current.onRetry(), onGrow: () => now.current.onGrow?.(), run: (token: string) => now.current.undo?.run(token) }), []);
  const { actions: a, undo } = p;
  const any = !!a, edit = !!a?.edit, rewrite = !!a?.rewrite, schedule = !!a?.schedule, fork = !!a?.fork, savePage = !!a?.savePage, handedOver = !!a?.handedOver, saveSkill = !!a?.saveSkill;
  const actions = useMemo<TurnActions | undefined>(() => any ? {
    current: () => now.current.actions,
    ...(edit ? { edit: (n: number) => now.current.actions?.edit?.(n) } : {}),
    ...(rewrite ? { rewrite: (n: number, kind: RewriteKind, shown?: string) => now.current.actions?.rewrite?.(n, kind, shown) } : {}),
    ...(schedule ? { schedule: (text: string) => now.current.actions?.schedule?.(text) } : {}),
    ...(handedOver ? { handedOver: (names: readonly string[]) => now.current.actions?.handedOver?.(names) } : {}),
    ...(fork ? { fork: (n: number) => now.current.actions?.fork?.(n) } : {}),
    ...(savePage ? { savePage: (n: number, shown?: string) => now.current.actions?.savePage?.(n, shown) } : {}),
    ...(saveSkill ? { saveSkill: (n: number, shown?: string) => now.current.actions?.saveSkill?.(n, shown) } : {}),
  } : undefined, [any, edit, rewrite, schedule, handedOver, fork, savePage, saveSkill]);
  const results = undo?.results, session = undo?.session;
  const steadyUndo = useMemo<ToolUndo | undefined>(() => results && { results, session, run: calls.run }, [results, session, calls]);
  return { ...calls, actions, undo: steadyUndo };
}

/** Merkt sich, wo das Gespräch steht, und stellt es nach dem Einfügen darüber wieder dorthin. */
function holdPlace(list: HTMLElement | null): (() => void) | undefined {
  const message = list?.querySelector<HTMLElement>(".chat-user, .chat-answer");
  let scroller = list?.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (!message || !scroller) return undefined;
  const box = scroller, top = message.getBoundingClientRect().top;
  return () => { if (message.isConnected) box.scrollTop += message.getBoundingClientRect().top - top; };
}

/** So viele Nachrichten stehen beim Öffnen im ersten Bild (die neuesten, mehr als ein Fenster voll). */
const FIRST_MESSAGES = 8;

const none = () => undefined;
export function ChatMessages({ chat, items, running, reconnecting = false, resumable = false, approvals, onAnswer, onRetry, empty, undo, actions, client, onGrow, title = none, decidedBelow = "" }: {
  /** Schritte, deren Freigabe schon unter der Antwort steht, durch Leerzeichen getrennt: eingeklappt fehlt ihre Zeile. */
  decidedBelow?: string;
  /** Unter der letzten Antwort steht jetzt mehr (nachgeladene Rückfragen). */
  onGrow?: (() => void) | undefined;
  /** Zeigt Rückfragen des Agenten mit ihren Knöpfen unter der Antwort; ohne: nur lesen. */
  client?: StoreClient | undefined;
  /** Nachrichtenaktionen (Edit, Regenerate …); ohne: keine. */
  actions?: MessageActions | undefined;
  /** Titel einer Seite, die ein Schritt nur mit ihrer Kennung nennt. */
  title?: ((id: string) => string | undefined) | undefined;
  /** „Undo“ an Agenten-Aktionen; ohne: kein Knopf (z. B. Coding-Sitzungen, die nicht in den Workspace schreiben). */
  undo?: ToolUndo | undefined;
  /** Kennung eines Gesprächs, das am Ende aufgeht: Es wird von unten her gezeichnet. Ohne: alles auf einmal. */
  chat?: string | undefined;
  items: readonly TranscriptItem[];
  running: boolean;
  /** Der Server ist mitten in der Antwort weg. */
  reconnecting?: boolean;
  /** Eine letzte Antwort ohne Ende gilt als unterbrochen (die App wurde geschlossen) und lässt sich wiederholen. */
  resumable?: boolean;
  approvals: readonly PendingApproval[];
  onAnswer: (key: string, ok: boolean) => void;
  onRetry: () => void;
  empty: ReactNode;
}) {
  const steady = useSteady({ actions, undo, onAnswer, onRetry, onGrow });
  const lastPrompt = items.findLast(i => i.kind === "user");
  const lastAssistant = items.findLastIndex((i) => i.kind === "assistant");
  // Nummer der Nutzer-Nachricht vor jedem Eintrag (für Zusätze je Turn).
  const asked: ({ key: string } | undefined)[] = [];
  items.reduce<{ key: string } | undefined>((about, item) => {
    const now = item.kind === "user" ? item.about : about;
    asked.push(now);
    return now;
  }, undefined);
  const ordinals: number[] = [];
  items.reduce((n, item) => {
    const m = item.kind === "user" ? n + 1 : n;
    ordinals.push(m);
    return m;
  }, 0);
  const requests = client ? requestsByTurn(items) : [], secrets = client ? requestsByTurn(items, secretAskIDs) : [];
  // Ein langes Gespräch steht zuerst mit den neuesten Nachrichten da; die älteren kommen gleich danach darüber dazu,
  // ohne dass sich das Sichtbare bewegt (WebKit hält die Rollstelle nicht selbst).
  const list = useRef<HTMLDivElement>(null);
  // Ohne `chat` rollt niemand ans Ende (Gespräche der CLIs, Coding): die beginnen oben und stehen gleich ganz da.
  const drawn = useSlices(items.length, { list: chat, first: FIRST_MESSAGES, whole: chat === undefined, hold: () => holdPlace(list.current) });
  const from = Math.max(0, items.length - drawn);
  return (
    <BusyContext.Provider value={actions?.busy ?? false}>
    <StepTitles value={title}>
    <ChatMessageList ref={list} isStreaming={running || from > 0} density="compact" emptyState={empty} align="top">
      {(from ? items.slice(from) : items).map((item, k) => {
        const i = from + k, end = i === items.length - 1;
        if (item.kind === "user") return <UserTurn key={item.id} item={item} ordinal={ordinals[i]!} about={item.about?.key !== asked[i - 1]?.key} starting={running && end} actions={steady.actions} />;
        const active = running && !item.turn.done && end;
        return <AssistantTurn key={item.id} item={item} active={active} reconnecting={reconnecting && active} interrupted={resumable && !running && !item.turn.done && end} cut={!item.turn.done && (end ? resumable && !running : true)} start={active ? lastPrompt?.at : undefined} last={i === lastAssistant && end}
          approvals={end && approvals.some((a) => item.turn.parts.some((p) => p.id === a.call.id)) ? approvals : NO_APPROVALS} onAnswer={steady.onAnswer} onRetry={steady.onRetry} ordinal={ordinals[i]!} undo={steady.undo} actions={steady.actions} decidedBelow={decidedBelow}
          client={client} requests={requests[i]?.join(" ") ?? ""} secrets={secrets[i]?.join(" ") ?? ""} onGrow={steady.onGrow} />;
      })}
    </ChatMessageList>
    </StepTitles>
    </BusyContext.Provider>
  );
}
