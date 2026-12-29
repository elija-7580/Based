// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Chat in der iPhone-App: die Liste der Gespräche und ein Gespräch (Elijá, 25.12.2026: „Die gesamte iPhone App gehört
// in Swift ui gebaut“). Was gesendet wird, was wartet und was ein Schritt getan hat, entscheiden weiter
// chat/ChatView.tsx und chat/controller.ts; hier wird daraus, was die Hülle zeichnet (ChatScreen.swift, ListScreen.swift).
import { useNativeDictation } from "./nativeDictation.js";
import { deletesForever } from "@based/brain/home";
import { citationTarget, isConversationTurn, isRunFinished, memorySuggestionsOf, REDACT_KIND_LABELS, renderCitations, SERVER_RESTARTED, toolSummary, type ChatInfo, type CliSession, type StoredChatEvent, type TranscriptItem } from "@based/brain";
import { BasedButton, BasedConfirm, faceTone, type BasedMenuItem } from "@based/ui/astryx";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { useModel } from "../ai/model.js";
import { appearanceStore } from "../appearance.js";
import { jumpToBlock } from "../brain/jump.js";
import { memoryLine, undoable } from "../brain/memoryLine.js";
import type { BrainChat } from "../brain/runtime.js";
import { cutOffText, emptyAnswer, NOT_CONFIRMED, unfinished, activityOf, blocksOf, requestsByTurn, secretAskIDs, shownSteps, STEP_STATE, versionLabel } from "../chat/answerView.js";
import { secretsClient } from "../secrets/client.js";
import { secretPlace, type SecretAsk } from "@based/brain/secrets";
import type { AiConfig } from "../chat/aiConfig.js";
import { formatLabel, splitArtifacts, type Artifact } from "../chat/artifacts.js";
import { ArtifactDock, useShelf, useShelfOpen } from "../chat/ArtifactWorkspace.js";
import { contextReading } from "../chat/contextReading.js";
import { PREVIEW_UNCHECKED, usageLine, type MessageActions } from "../chat/ChatMessages.js";
import type { ChatListState, ChatRowActions } from "../chat/ChatView.js";
import { CHAT_COMMANDS, skillCommands, speakableText, type ChatCommand, type SkillDraft } from "../chat/commands.js";
import { researchQuestion, type ChatController, type ChatViewState, type PendingApproval } from "../chat/controller.js";
import { failureText } from "../chat/failureText.js";
import { GithubReview } from "../chat/GithubReview.js";
import { githubLink } from "../chat/githubLink.js";
import { applyRow, currentChoice, modelChoices, shortTitle, type ModelRow } from "../chat/modelChoices.js";
import { groupChats } from "../chat/projectThread.js";
import { acpKind, approvalDetail, basedTool, plainOutput, stepLabel, stepPage, stepTarget, targetName, waitingTarget, type StepGroup } from "../chat/steps.js";
import { useChatSearch } from "../chat/useChatSearch.js";
import { routeOfView } from "../chat/viewContext.js";
import { cliDetail, cliKey, cliTitle, useCliChats, useCliTranscript } from "../coding/CliChats.js";
import type { CodingConnection } from "../coding/connection.js";
import { logoSymbol } from "../connections/logoMarks.js";
import { useApprovalDetails } from "../home/ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import { answerBlocks } from "../phone/answerBlocks.js";
import { approvalSummary, newPageSummary, readablePreview } from "../phone/approvalSummary.js";
import { editorClient } from "../editorSlot.js";
import { AreaActions } from "../shell/AreaActions.js";
import { readMentions } from "../shell/composeMention.js";
import { relative } from "../shell/format.js";
import { objectFromLink, routeOfObject } from "../shell/objects.js";
import { routeToHash, type Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { NativeChatRequests } from "./NativeChatRequests.js";
import { useNativeDraft } from "./nativeDraft.js";
import { useNativeForm, useNativePicks } from "./nativeForm.js";
import { picture } from "./nativePicture.js";
import { nativeRows, sendPart, symbolLead, useNativePart, type NativeApproval, type NativeBlock, type NativeChoice, type NativeNote, type NativePiece, type NativeStep, type NativeTurn, type TurnsPatch } from "./nativeScreens.js";

const PAGE = "main";
const go = (r: Route) => { window.location.hash = routeToHash(r); };
const upper = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

// MARK: Liste der Gespräche

/** So viele zeigt die Liste, dann holt sie weitere. */
const STEP = 40;
/** So viele Agenten stehen als Gesichter über den Gesprächen, alle zeigt ihr Bereich. */
const FACES = 8;
/** Swift-Datum (Sekunden seit 2001) → ms seit 1970. */
const fromSwift = (t: number) => (t + 978_307_200) * 1000;

export function NativeChats({ client, chats, list, active, current, actions, onTalk, onOpen, onRename, onDelete, onNew, onImport, onCli }: {
  client: StoreClient; chats: readonly ChatInfo[]; /** Warum noch keine dastehen (noch nicht geladen, `retry`: gescheitert). */ list?: ChatListState | undefined; active: ChatViewState["active"]; current: string | undefined; actions: ChatRowActions;
  /** Das Gespräch mit dem Hauptagenten: steht immer ganz oben. */ onTalk: () => void; onOpen: (id: string, message?: string) => void; onRename: (name: string, id: string) => Promise<unknown>; onDelete: (id: string) => void; onNew: () => void; onImport?: (() => void) | undefined; onCli: (session: CliSession, connection: CodingConnection) => void;
}) {
  const [query, setQuery] = useState(""), [limit, setLimit] = useState(STEP), [folded, setFolded] = useState(true);
  const [naming, setNaming] = useState<ChatInfo>();
  const search = useChatSearch(client, query);
  const team = useSyncExternalStore(client.subscribe, client.getState).agents, runs = team?.runs;
  const cli = useCliChats(), rows = nativeRows(), q = query.trim();
  const { pinned, recent, agent } = groupChats(chats, runs ?? [], current, team?.turnChats);
  const talking = runs?.find((r) => isConversationTurn(r.data) && !isRunFinished(r.data.status))?.data.status;
  const row = (c: ChatInfo) => rows.row({ id: c.id, title: c.title || "New chat", ...(active[c.id] === "needs" ? { detail: "Needs approval", tone: "needs" as const } : active[c.id] ? { detail: "Working…" } : c.summary ? { detail: c.summary } : {}),
    end: relative(new Date(fromSwift(c.updatedAt))), lead: active[c.id] ? { state: active[c.id]! } : symbolLead("chat") }, () => onOpen(c.id), [
    { id: "pin", label: c.pinned ? "Unpin" : "Pin to top", symbol: c.pinned ? "pin.slash" : "pin", edge: "leading", run: () => actions.pin?.(c) },
    { id: "rename", label: "Rename…", symbol: "pencil", run: () => setNaming(c) },
    { id: "link", label: "Copy link", symbol: "link", run: () => actions.copyLink?.(c) },
    { id: "export", label: "Export as Markdown", symbol: "square.and.arrow.up", run: () => actions.exportChat?.(c) },
    { id: "delete", label: "Delete", symbol: "trash", danger: true, edge: "trailing", leaves: true, run: () => onDelete(c.id) },
  ]);
  const busy = new Set((runs ?? []).filter((r) => r.data.status === "running" || r.data.status === "queued").map((r) => r.data.agentID));
  const faces = (team?.agents ?? []).slice(0, FACES).map((a) => rows.row({ id: "face:" + a.id, title: a.name || "Agent", lead: { letter: (a.name || "A").slice(0, 1).toUpperCase(), ...(busy.has(a.id) ? { state: "running" as const } : {}) }, cover: { color: faceTone(a.name || "Agent") } }, () => go({ name: "team", tab: "agents", item: a.id })));
  const coding = cli.connection && cli.list ? cli.list : [], connection = cli.connection;
  const hits = !q ? [] : search.hits.map((h) => rows.row({ id: JSON.stringify([h.id, h.message]), title: h.title || "New chat", ...(h.snippet ? { detail: h.snippet } : {}), lead: symbolLead("chat") }, () => onOpen(h.id, h.message)));
  useNativePart("list", {
    page: "chats", title: "Chats", ...(chats.length && !q ? { detail: chats.length === 1 ? "1 chat" : `${chats.length} chats` } : {}), views: [], tools: onImport ? [{ id: "import", label: "Import old chats", symbol: "square.and.arrow.down" }] : [],
    // Die Agenten als Gesichter über den Gesprächen (Vorbild Notion, 25.12.2026). Wer gerade arbeitet, trägt den Kreis.
    sections: q ? hits.length ? [{ id: "hits", rows: hits }] : [] : [
      { id: "main", rows: [rows.row({ id: "main-agent", title: "Main agent", detail: talking === "needsYou" ? "Needs approval" : talking ? "Working…" : "One conversation on all your devices", lead: talking ? { state: talking === "needsYou" ? "needs" : "running" } : symbolLead("agent") }, onTalk)] },
      ...(faces.length ? [{ id: "faces", title: "Agents", faces: true as const, rows: [...faces, rows.row({ id: "face:more", title: "All agents", lead: symbolLead("more") }, () => go({ name: "team" }))] }] : []),
      ...(pinned.length ? [{ id: "pinned", title: "Pinned", rows: pinned.map(row) }] : []),
      ...(recent.length ? [{ id: "recent", ...(pinned.length || agent.length || coding.length ? { title: "Recent" } : {}), rows: recent.slice(0, limit).map(row) }] : []),
      ...(agent.length ? [{ id: "agent", title: "Agent transcripts", count: agent.length, open: !folded, rows: folded ? [] : agent.map(row) }] : []),
      ...(coding.length ? [{ id: "coding", title: "Claude Code & Codex", rows: coding.slice(0, limit).map((x) => rows.row({ id: cliKey(x), title: cliTitle(x), detail: cliDetail(x), lead: { symbol: logoSymbol(x.tool) ?? "terminal" } }, () => onCli(x, connection!))) }] : []),
    ],
    ...(q ? { searching: true as const } : {}), ...(!q && (recent.length > limit || coding.length > limit) ? { more: true as const } : {}),
    ...(q ? hits.length ? {} : { empty: search.loading ? { title: "Searching…", text: "", symbol: "magnifyingglass" } : search.error ? { title: "Could not search", text: "Check your connection and try again.", symbol: "exclamationmark.triangle" } : { title: "No matches", text: `No chat matches “${q}”.`, symbol: "magnifyingglass" } }
      : chats.length || coding.length ? {} : list ? { empty: list.retry ? { title: "Couldn’t load your chats", text: "Check your connection and try again.", symbol: "exclamationmark.triangle", button: "Try again" } : { title: "Loading…", text: "", symbol: "bubble.left" } } : { empty: { title: "No chats yet", text: "Ask about your workspace, draft a page or schedule a task.", symbol: "bubble.left", button: "New chat" } }),
  }, {
    ...rows.on, search: setQuery, more: () => setLimit((n) => n + STEP), clear: () => (list?.retry ?? onNew)(), toggle: () => setFolded(!folded), tool: () => onImport?.(),
  });
  return <>
    <div hidden data-native-page="list:chats" /><AreaActions main={{ label: "New chat", onClick: onNew }} />
    {naming ? <NativeChatName title={naming.title || "New chat"} onClose={() => setNaming(undefined)} onSave={(name) => onRename(name, naming.id)} /> : null}
  </>;
}

/** Ein Gespräch umbenennen. */
export function NativeChatName({ title, onSave, onClose }: { title: string; onSave: (name: string) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(title), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  useNativeForm({
    id: "chat-name", title: "Rename chat", half: true, save: { label: "Save", ...(name.trim() ? {} : { disabled: true as const }) }, ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [{ id: "name", items: [{ kind: "text", id: "name", label: "Name", value: name, focus: true }] }],
  }, {
    close: onClose, set: (_, value) => setName(String(value)),
    save: async () => {
      if (busy || !name.trim()) return;
      setBusy(true);
      try { await onSave(name.trim()); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
    },
  });
  return null;
}

/** „Save as skill…“: den Entwurf prüfen und ändern, dann speichern. */
export function NativeSkill({ draft, onSave, onClose }: { draft: SkillDraft; onSave: (d: SkillDraft) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState(draft), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const ready = !!value.name.trim() && !!value.body.trim();
  useNativeForm({
    id: "skill", title: "Save as skill", dirty: true, save: { label: "Save", ...(ready ? {} : { disabled: true as const }) }, ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [
      { id: "head", items: [{ kind: "text", id: "name", label: "Name", value: value.name }, { kind: "text", id: "description", label: "When to use it", value: value.description }] },
      { id: "body", title: "Instructions", items: [{ kind: "text", id: "body", label: "Instructions", value: value.body, long: true }] },
    ],
  }, {
    close: onClose, set: (id, next) => setValue((v) => ({ ...v, [id]: String(next) })),
    save: async () => {
      if (busy || !ready) return;
      setBusy(true);
      try { await onSave(value); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
    },
  });
  return null;
}

// MARK: Verlauf

/** Eigene Nachricht: Klartext bleibt Klartext, nur was Based als Ding kennt, wird ein Sprung. */
export function runsOf(text: string): { t: string; link?: string }[] {
  const out: { t: string; link?: string }[] = [];
  let last = 0;
  for (const { ref, label, start, end } of readMentions(text)) {
    const route = routeOfObject(ref);
    if (!route) continue;
    if (start > last) out.push({ t: text.slice(last, start) });
    out.push({ t: label, link: "#" + routeToHash(route) });
    last = end;
  }
  if (last < text.length || !out.length) out.push({ t: text.slice(last) });
  return out;
}

export const ARTIFACT_SYMBOL = { html: "macwindow", svg: "photo", markdown: "doc.richtext" } as const;

interface TurnsInput {
  s: Pick<ChatViewState, "running" | "reconnecting" | "approvals" | "undone" | "undoSession" | "compacting">; items: readonly TranscriptItem[]; chat: string;
  /** Eine letzte Antwort ohne Ende gilt als unterbrochen und lässt sich wiederholen. */ resumable: boolean; /** Titel einer Seite, die ein Schritt nur mit ihrer Kennung nennt. */ title?: (id: string) => string | undefined;
  /** Aus einem Gespräch, in dem sich nichts öffnen lässt: Der Code steht dann da, statt einer Karte ohne Wirkung. */ plain?: true;
  actions?: MessageActions | undefined; brain?: BrainChat | undefined; brainEvents?: ReadonlyMap<number, StoredChatEvent[]> | undefined;
  onRetry: () => void; onUndo: (id: string, token: string) => void; onOpenArtifact: (a: Artifact) => void; onGithub: (text: string) => void;
}
/** So viel einer Ausgabe geht gleich mit, den Rest gibt es auf Wunsch. */
const OUTPUT = 4000;
/** Der Anfang einer Ausgabe, ohne ein Zeichen aus zwei Hälften zu zerteilen. */
const startOf = (text: string) => text.slice(0, /[\uD800-\uDBFF]/.test(text[OUTPUT - 1] ?? "") ? OUTPUT - 1 : OUTPUT);
/** Eine Nachricht heißt in jedem Gespräch gleich („a1“). In der Hülle trägt sie ihr Gespräch mit, sonst gälte ein Menü, das beim Wechsel noch offen steht, der gleichen Stelle im nächsten. */
const turnKey = (chat: string, id: string) => chat + "/" + id;
/** Der Verlauf als Stücke. Ändert sich nur die laufende Antwort, geht auch nur sie an die Hülle. */
function useNativeTurns(input: TurnsInput) {
  const defaults = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get);
  const [opened, setOpened] = useState<Record<string, boolean>>({}), [versions, setVersions] = useState<Record<string, number>>({}), [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const parsed = useRef(new Map<string, NativeBlock[]>()), sent = useRef(new Map<string, string>()), order = useRef("");
  const { items, s, actions, brain, brainEvents, chat } = input;

  const users: number[] = [];
  items.reduce((n, item) => { const m = item.kind === "user" ? n + 1 : n; users.push(m); return m; }, 0);
  const build = useEffectEvent((): NativeTurn[] => {
    const used = new Map<string, NativeBlock[]>(), citations = brain?.getState().citations;
    /** Derselbe Text wird nur einmal zerlegt. Zitate kommen als nummerierte Quellen dazu, sobald Based sie kennt. */
    const blocks = (text: string, streaming = false): NativeBlock[] => {
      let shown = text;
      if (brain && text.includes("[[")) { brain.resolveCitations([text]); shown = renderCitations(text, (kind, id) => citations?.get(`${kind}:${id}`) ?? undefined, { streaming }).markdown; }
      const made = used.get(shown) ?? parsed.current.get(shown) ?? answerBlocks(shown);
      used.set(shown, made);
      return made;
    };
    const waits = (id: string) => s.approvals.some((a) => a.call.id === id);
    const step = (turn: string, g: StepGroup, stale: boolean): NativeStep => {
      const part = g.parts[0]!, many = g.parts.length > 1, same = g.parts.every((p) => stepTarget(p) === stepTarget(part)), ask = s.approvals.find((a) => a.call.id === part.id);
      const named = (at: string) => targetName(at, input.title ?? (() => undefined));
      const target = named(many && !same ? "" : waitingTarget(part, ask));
      const token = !many && part.status === "done" && s.undoSession && part.undo?.startsWith(s.undoSession + ":") ? part.undo : undefined;
      const result = many || !part.undo ? undefined : s.undone[part.undo], failed = g.parts.every((p) => p.status === "failed"), targets = many && !same ? g.parts.map((p) => named(stepTarget(p))).filter(Boolean) : [];
      const output = (!many || same) && part.output && !failed ? plainOutput(part.output) : "", cut = output.length > OUTPUT && !whole.has(turn + "\n" + g.id);
      return { id: g.id, label: g.label, state: failed || (stale && g.parts.some(unfinished)) ? "stopped" : many ? "done" : STEP_STATE[part.status] ?? "done", ...(target ? { target } : {}), ...(many ? { count: g.parts.length } : {}), ...(failed ? { failed: part.output ? plainOutput(part.output) : "This step didn’t work." } : {}),
        ...(targets.length ? { items: targets } : {}), ...(output ? { output: cut ? startOf(output) : output } : {}), ...(cut ? { cut: true as const } : {}), ...(!many && stepPage(part) && !(result?.ok && !result.pending) ? { open: true as const } : {}),
        ...(token && !result?.ok ? { undo: result?.pending ? "busy" as const : "ready" as const } : {}), ...(result && !result.pending ? { note: result.text } : stale && g.parts.some(unfinished) ? { note: NOT_CONFIRMED } : {}) };
    };
    const lastAnswer = items.findLastIndex((i) => i.kind === "assistant"), since = items.findLast((i) => i.kind === "user")?.at;
    let asked: Extract<TranscriptItem, { kind: "user" }> | undefined;
    const out = items.map((item, i): NativeTurn => {
      const end = i === items.length - 1, busy = !!actions?.busy, off = busy ? { disabled: true as const } : {};
      if (item.kind === "user") {
        const question = researchQuestion(item.text), before = asked, link = githubLink(item.text);
        asked = item;
        return { id: item.id, kind: "ask", runs: runsOf(question ?? item.text), ...(question !== undefined ? { tag: "Deep research" } : {}),
          ...(item.about && item.about.key !== before?.about?.key && routeOfView(item.about.key) ? { about: item.about.label } : {}),
          ...(s.running && end ? { activity: { label: "Starting…", live: true as const } } : {}),
          tools: [{ id: "copy", label: "Copy", symbol: "doc.on.doc" }, ...(actions ? [{ id: "edit", label: "Edit message", symbol: "pencil", ...off }, ...(actions.schedule ? [{ id: "schedule", label: "Schedule this message", symbol: "calendar" }] : [])] : []),
            ...(link ? [{ id: "github", label: `${link.repo} #${link.number}`, symbol: "arrow.triangle.branch" }] : [])] };
      }
      const turn = item.turn;
      if (turn.compacted) return { id: item.id, kind: "mark", label: `Earlier messages summarized · ${turn.compacted.turns} ${turn.compacted.turns === 1 ? "turn" : "turns"}`, pieces: [{ id: "summary", blocks: blocks(turn.compacted.summary) }] };
      const count = turn.variants.length + 1, at = Math.min(versions[turnKey(chat, item.id)] ?? count - 1, count - 1), viewing = at < count - 1 ? turn.variants[at] : undefined;
      const active = s.running && !turn.done && end, last = end && i === lastAnswer, all = opened[turnKey(chat, item.id)] ?? defaults.agentDetails, ended = turn.done && !turn.error && !turn.stopped && !turn.isError;
      const usage = usageLine({ ...turn.usage, costUSD: turn.usage.costUSD || turn.costUSD || 0 }), meta = viewing ? viewing.model ?? "" : [turn.model, usage].filter(Boolean).join(" · ");
      const plain = turn.done && !viewing && turn.parts.every((p) => p.kind === "text"), label = versionLabel(turn, viewing);
      const pieces: NativePiece[] = [];
      const text = (id: string, value: string, streaming: boolean) => {
        for (const [n, part] of ((ended || viewing) && !input.plain ? splitArtifacts(value) : [value]).entries()) {
          if (typeof part !== "string") pieces.push({ id: id + ":" + n, artifact: { title: part.title, detail: formatLabel[part.format], symbol: ARTIFACT_SYMBOL[part.format] } });
          else if (part.trim()) pieces.push({ id: id + ":" + n, blocks: blocks(part, streaming) });
        }
      };
      if (viewing) text("version", viewing.text, false);
      else for (const block of blocksOf(turn.parts)) {
        // Worüber die Freigabe darunter fragt, steht nicht noch einmal als Schritt darüber.
        if (Array.isArray(block)) { const steps = shownSteps(!actions || all ? block : block.filter((p) => p.id !== s.approvals[0]?.call.id), !actions || all, (p) => waits(p.id)).map((g) => step(turnKey(chat, item.id), g, !turn.done && (end ? input.resumable && !s.running : true))); if (steps.length) pieces.push({ id: block[0]!.id, steps }); }
        else if (block.kind === "thinking") { if ((!actions || all) && block.text) pieces.push({ id: block.id, thought: blocks(block.text, block.status === "running") }); }
        else if (block.text) text(block.id, block.text, block.status === "running");
      }
      const seen = !viewing && activityOf(turn, active, !!s.reconnecting, meta), n = users[i]!, answer = viewing?.text ?? turn.text;
      const events = brainEvents?.get(n) ?? [], memories = memorySuggestionsOf(events), hidden = events.find((e) => e.type === "redaction") as { count: number } | undefined;
      const skills = events.flatMap((e) => (e.type === "skills" ? (e as unknown as { skills: { name: string }[] }).skills.map((k) => k.name) : []));
      const empty = !viewing && emptyAnswer(turn), retry = [{ id: "retry", label: "Retry", primary: true as const }];
      return { id: item.id, kind: "answer", pieces, ...(count > 1 && turn.done ? { version: { at, count, ...(label ? { label } : {}) } } : {}),
        ...(seen && (actions || active) ? { activity: { label: seen.label, ...(active ? { live: true as const } : {}), ...(seen.pending ? { needs: true as const } : {}), ...(active && seen.count ? { count: seen.count } : {}), ...(active && since !== undefined ? { since } : {}), ...(seen.canExpand && actions ? { open: all } : {}) } } : {}),
        ...(meta && (all || viewing) ? { meta } : {}),
        lines: [...turn.notices, ...(!viewing && turn.error && turn.stopped ? ["Stopped."] : []), ...(!viewing && turn.error && !turn.stopped && !last ? ["This answer failed."] : []), ...(empty && !(last && actions) ? ["The model sent an empty answer."] : []), ...(skills.length ? ["Skills: " + skills.join(", ")] : []), ...(hidden ? [`${hidden.count} detail${hidden.count === 1 ? "" : "s"} redacted. The provider saw placeholders.`] : []),
          ...memories.filter((m) => m.state !== "pending" && !undoable(m)).map(memoryLine)],
        notes: [
          // Was scheiterte, war die neueste Fassung. Unter einer älteren stünde es an der falschen Antwort.
          ...(!viewing && turn.error && !turn.stopped && last ? [{ id: "error", symbol: "exclamationmark.triangle", danger: true as const, title: turn.error === SERVER_RESTARTED ? "The answer was interrupted" : "The answer failed", lines: [failureText(turn.error)], buttons: retry }] : []),
          ...(input.resumable && !s.running && !turn.done && end ? [{ id: "error", symbol: "arrow.clockwise", title: "This answer didn’t finish", lines: [cutOffText(turn)], buttons: retry }] : []),
          ...(empty && last && actions ? [{ id: "error", symbol: "info.circle", title: "The model sent an empty answer", lines: ["Try again, or choose another model."], buttons: retry }] : []),
          ...memories.filter((m) => m.state === "pending").map((m): NativeNote => ({ id: "memory:" + m.id, symbol: "bookmark", title: (m.suggestion.updates || m.suggestion.replaces ? "Update memory: " : "Remember: ") + m.suggestion.title, lines: [(m.suggestion.sensitive ? "Sensitive, saved only if you confirm. " : "") + m.suggestion.body], buttons: [{ id: "save", label: "Save", primary: true }, { id: "dismiss", label: "Dismiss", quiet: true }] })),
          ...memories.filter(undoable).map((m): NativeNote => ({ id: "memory:" + m.id, symbol: "bookmark", title: m.replacedID ? "Updated memory" : "Remembered", lines: [m.suggestion.body], buttons: [{ id: "undo", label: "Undo", quiet: true }] })),
        ],
        // Eine ältere Fassung ist ganz, auch wenn die neueste scheiterte.
        tools: !turn.done || !n || (!viewing && turn.error && !turn.stopped && !turn.text) || (empty && last) ? [] : [
          ...(answer ? [{ id: "copy", label: "Copy", symbol: "doc.on.doc" }] : []),
          ...(!actions ? [] : [
            { id: "again", label: "Regenerate", symbol: "arrow.clockwise", ...off }, ...(answer ? [{ id: "speak", label: "Read aloud", symbol: "speaker.wave.2" }, { id: "shorter", label: "Shorter", symbol: "text.badge.minus", ...off }, { id: "simpler", label: "Simpler", symbol: "lightbulb", ...off }] : []),
            ...(answer && actions.savePage ? [{ id: "page", label: "Save as page", symbol: "doc.badge.plus" }] : []), ...(answer && actions.saveSkill ? [{ id: "skill", label: "Save as skill…", symbol: "wand.and.stars", ...off }] : []),
            ...(actions.fork ? [{ id: "fork", label: "Fork from here", symbol: "arrow.triangle.branch", ...off }] : []), ...(plain && meta ? [{ id: "details", label: all ? "Hide model and usage" : "Model and usage", symbol: "cpu" }] : []),
          ]),
        ] };
    });
    parsed.current = used;
    return out;
  });

  const sends = useRef(0), refused = useRef(0);
  useEffect(() => { refused.current = 0; }, [chat]);
  const send = useEffectEvent(() => {
    const turns = build().map((t) => ({ ...t, id: turnKey(chat, t.id) })), next = JSON.stringify([chat, turns.map((t) => t.id)]), set = turns.filter((t) => { const text = JSON.stringify(t), same = sent.current.get(t.id) === text; sent.current.set(t.id, text); return !same; });
    if (next === order.current && !set.length) return;
    order.current = next;
    const here = new Set(turns.map((t) => t.id));
    for (const id of sent.current.keys()) if (!here.has(id)) sent.current.delete(id);
    const now = ++sends.current;
    // Nahm die Hülle es nicht an, fehlt ihr etwas: Dann bekommt sie den ganzen Verlauf noch einmal, höchstens dreimal hintereinander.
    sendPart("turns", { page: PAGE, chat, order: turns.map((t) => t.id), set } satisfies TurnsPatch, () => {
      sent.current.clear(); order.current = "";
      if (now === sends.current && ++refused.current <= 3) setTimeout(() => { if (now === sends.current) send(); }, 300 * refused.current);
    });
  });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), late = useRef(0);
  // Eine laufende Antwort ändert sich mit jedem Wort; die Hülle bekommt sie höchstens alle 80 ms.
  useEffect(() => {
    if (timer.current) return;
    const wait = Math.max(0, late.current + 80 - performance.now());
    const run = () => { timer.current = undefined; late.current = performance.now(); send(); };
    if (wait) timer.current = setTimeout(run, wait); else run();
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  const find = (id: string) => { const i = items.findIndex((x) => turnKey(chat, x.id) === id); return i < 0 ? undefined : { item: items[i]!, n: users[i]! }; };
  const details = (id: string) => setOpened((now) => ({ ...now, [id]: !(now[id] ?? defaults.agentDetails) }));
  const partOf = (id: string, step: string) => { const at = find(id)?.item; return at?.kind === "assistant" ? at.turn.parts.find((p) => p.id === step) : undefined; };
  return {
    details,
    /** Die ganze Ausgabe eines Schritts, nicht nur ihr Anfang. */
    whole: (id: string, step: string) => setWhole((now) => new Set(now).add(id + "\n" + step)),
    // Auf der neuesten Fassung bleibt man auf der neuesten: Kommt nach „Regenerate“ eine weitere, ist sie zu sehen.
    version: (id: string, at: number) => setVersions((now) => {
      const item = find(id)?.item, next = { ...now, [id]: at };
      if (item?.kind === "assistant" && at >= item.turn.variants.length) delete next[id];
      return next;
    }),
    /** Ein Werkzeug an einer Nachricht. Kopieren und Vorlesen übernimmt die Hülle. `drawn`: die Fassung, die dort zu sehen war, denn eine andere kommt bis zu 80 ms später an. */
    tool: (id: string, tool: string, drawn?: number): { copy: string } | { speak: string } | null => {
      const at = find(id);
      if (!at) return null;
      if (at.item.kind === "user") {
        const text = researchQuestion(at.item.text) ?? at.item.text;
        if (tool === "copy") return { copy: text };
        if (tool === "edit" && !actions?.busy) actions?.edit?.(at.n); else if (tool === "schedule") actions?.schedule?.(at.item.text); else if (tool === "github") input.onGithub(at.item.text);
        return null;
      }
      const { turn } = at.item, shown = drawn ?? versions[id] ?? turn.variants.length;
      if (shown > turn.variants.length) return null;
      const earlier = turn.variants[shown]?.text, text = earlier ?? turn.text;
      if (tool === "copy") return { copy: text };
      if (tool === "speak") return { speak: speakableText(text) };
      if (tool === "details") details(id); else if (tool === "page") actions?.savePage?.(at.n, earlier);
      else if (!actions || actions.busy) return null;
      else if (tool === "skill") actions.saveSkill?.(at.n, earlier); else if (tool === "fork") actions.fork?.(at.n); else if (tool === "again" || tool === "shorter" || tool === "simpler") actions.rewrite?.(at.n, tool, earlier);
      return null;
    },
    note: (id: string, note: string, button: string) => {
      if (note === "error") { if (find(id)) input.onRetry(); return; }
      const n = find(id)?.n, m = memorySuggestionsOf(brainEvents?.get(n ?? -1) ?? []).find((x) => "memory:" + x.id === note);
      if (m) void (button === "save" ? brain?.saveMemory(m) : button === "undo" ? brain?.undoMemory(m) : brain?.dismissMemory(m));
    },
    open: (id: string, step: string) => { const part = partOf(id, step), page = part && stepPage(part); if (page) go({ name: "page", id: page }); },
    undo: (id: string, step: string) => { const token = partOf(id, step)?.undo; if (token) input.onUndo(step, token); },
    artifact: (id: string, piece: string, drawn?: number) => {
      const at = find(id)?.item, cut = piece.lastIndexOf(":");
      if (at?.kind !== "assistant") return;
      // War die Fassung beim Tippen noch die letzte und ist es nicht mehr, gibt es ihre Stücke nicht mehr: lieber nichts als ein fremdes.
      const old = at.turn.variants[drawn ?? versions[id] ?? at.turn.variants.length];
      if (!!old !== piece.startsWith("version:")) return;
      const text = old ? old.text : at.turn.parts.find((p) => p.id === piece.slice(0, cut))?.text;
      const found = text && splitArtifacts(text)[Number(piece.slice(cut + 1))];
      if (found && typeof found !== "string") input.onOpenArtifact(found);
    },
    about: (id: string) => { const at = find(id)?.item, route = at?.kind === "user" && at.about && routeOfView(at.about.key); if (route) go(route); },
  };
}

/** Ein Tipp auf einen Link in einer Nachricht. Web-Adressen öffnet die Hülle selbst. */
export function openLink(href: string) {
  const cited = href.startsWith("based-cite:") ? citationTarget(href) : undefined;
  if (cited) { jumpToBlock(cited.pageID, cited.blockID); return; }
  const ref = objectFromLink(href), route = ref && routeOfObject(ref);
  if (route) go(route); else if (href.startsWith("#")) window.location.hash = href;
}

// MARK: Gespräch

/** Jede Rückfrage und jeder Plan trägt eine eigene Nummer: Ein Tipp auf die vorige gilt nicht der, die inzwischen an ihrer Stelle steht. */
const serials = new WeakMap<object, number>();
let count = 0;
const serial = (of: object): number => { let n = serials.get(of); if (!n) serials.set(of, n = ++count); return n; };

/** Worüber gerade entschieden wird. Wer eine Mail bekommt, sagt derselbe Code, der sie sendet. */
function useToolApproval(chat: string, ask: PendingApproval | undefined): NativeApproval | undefined {
  const tool = ask && basedTool(ask.call.name), args = ask?.call.arguments, { needed, envelope, failed } = useMailEnvelope(tool, args);
  const sends = needed && !acpKind(args), command = ask && !ask.preview ? approvalDetail(ask.call.name, args) : undefined;
  const details = useApprovalDetails(!ask ? undefined : sends && envelope ? { from: envelope.from, to: envelope.to, ...(envelope.cc ? { cc: envelope.cc } : {}), subject: envelope.subject, text: envelope.text } : args);
  if (!ask) return undefined;
  const target = stepTarget({ toolName: ask.call.name, detail: toolSummary(args!), input: args! }), label = stepLabel(ask.call.name, args);
  const { fields, body } = sends || !ask.preview && !command ? approvalSummary(args, sends ? envelope : undefined) : tool === "create_page" && newPageSummary(args, (id) => editorClient()?.getState().titles.get(id)) || { fields: [], body: ask.preview ? readablePreview(ask.preview) : command };
  return {
    key: chat + "|" + ask.key, who: "Based", action: "wants to " + label.toLowerCase(), title: target || label, fields, ...(body && body !== target ? { body } : {}),
    details: [...(details.memories ? [{ label: details.memories.length === 1 ? "Memory" : "Memories", value: details.memories.join("\n") }] : []), ...details.rows.map((r) => ({ label: upper(r.label), value: r.values.join("\n") }))],
    busy: false, checked: !ask.checking && (!sends || !!envelope), decide: true, ...(deletesForever(tool) ? { forever: true as const } : {}), ...(sends && failed ? { error: MAIL_UNCHECKED } : !sends && ask.unchecked ? { error: PREVIEW_UNCHECKED } : {}),
  };
}

export interface NativeConversationProps {
  onPictures?: (text: string) => void;
  client: StoreClient; controller: ChatController; config: AiConfig; s: ChatViewState; items: readonly TranscriptItem[]; title: string; draftKey: string; inputID: string;
  brain: BrainChat | undefined; brainEvents: ReadonlyMap<number, StoredChatEvent[]>; actions: MessageActions; resumable: boolean; writable: boolean; model: ReturnType<typeof useModel>; settled: boolean;
  /** Vorschläge für „/“, und was eine Wahl daraus tut. */ commands: readonly ChatCommand[]; onCommand: (c: ChatCommand) => void;
  permissions: readonly { name: string; desc: string }[]; permission: string; onPermission: (name: string) => void;
  projects: readonly { id: string; name: string }[]; elsewhere: ChatInfo | undefined; useLocal: (() => void) | undefined; more: readonly BasedMenuItem[]; loadError: boolean;
  /** Sendet, was im Feld steht. `false`: Es bleibt stehen. */ submit: (text: string) => false | void; /** Wechselt es, geht der Entwurf jetzt hinaus (nach der Rückfrage zu privaten Angaben). */ again: number;
  models: number; onDraft: (text: string) => void; onRetry: () => void; onOpen: (id: string) => void; onSettings: () => void; onSchedule: (text: string) => void; onCancelEdit: () => void;
  onNew: (() => void) | undefined; onChats: () => void; /** Aus der Liste geöffnet: Zurück führt dorthin. */ fromList: boolean; onProject: (id: string) => void;
  /** Treffer der Suche: die Nachricht, zu der es geht. */ jump: string | undefined; onJumped: () => void; /** Bausteine mit eigenen Blättern (Geräte, private Aktionen). */ extras: ReactNode;
  /** Im Entwurf steht ein Schlüssel im Klartext. */ pasted: { text: string; onSend: () => void; onStore: (() => void) | undefined } | undefined;
  /** Was Agenten gerade brauchen; hier zählt nur, worum dieses Gespräch bat. */ secretAsks: readonly SecretAsk[]; onSecret: (ask: SecretAsk) => void; onNoSecret: (ask: SecretAsk) => void; onGithub: (text: string) => void;
}

export function NativeConversation(p: NativeConversationProps) {
  const { s, controller, config, brain, client } = p, shelf = useShelf(), artifact = useShelfOpen();
  const field = useNativeDraft(client, p.draftKey), rows = nativeRows();
  const dictate = useNativeDictation(p.draftKey, p.writable && !s.loading);
  const [picking, setPicking] = useState(false), [pending, setPending] = useState<ModelRow>(), [focus, setFocus] = useState<{ at: string; rev: number }>();
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set()), extras = useRef<HTMLSpanElement>(null);
  /** Gilt sofort, nicht erst nach dem nächsten Zeichnen: „Allow“ und „Deny“ dicht hintereinander sind eine Entscheidung. */
  const decided = useRef(new Set<string>());
  const [shelfOpen, setShelfOpen] = useState(false), showArtifact = (a: Artifact) => shelf?.open(a, "preview");
  const chat = s.chatID ?? "", mind = useSyncExternalStore(brain?.subscribe ?? quiet, brain?.getState ?? nothing);
  const tell = useEffectEvent(p.onDraft);
  useEffect(() => tell(field.text), [field.text]);
  /** Womit zuletzt gesendet werden sollte: Darüber fragt die Rückfrage zu privaten Angaben. */
  const tried = useRef<string>(undefined);
  const send = (text: string) => { tried.current = text; if (p.submit(text) !== false) field.put(""); };
  const again = useEffectEvent(() => send(field.latest.current));
  // Eine bereits beantwortete Rückfrage darf beim Zurückkehren ins Textfeld nicht noch einmal senden.
  const lastRequest = useRef(p.again);
  useEffect(() => { if (p.again !== lastRequest.current) { lastRequest.current = p.again; again(); } }, [p.again]);
  const jumped = useEffectEvent(p.onJumped);
  useEffect(() => { if (p.jump) { setFocus((f) => ({ at: turnKey(chat, p.jump!), rev: (f?.rev ?? 0) + 1 })); jumped(); } }, [p.jump]);
  useEffect(() => { void config.loadPlanModels(); }, [config]);

  // Beantwortet ist beantwortet: Die nächste Freigabe rückt nach, noch bevor der Agent weitermacht.
  const ask = s.approvals.find((a) => !answered.has(chat + "|" + a.key)), approval = useToolApproval(chat, ask);
  const turns = useNativeTurns({ s, items: s.loading ? [] : p.items, chat, resumable: p.resumable, title: (id) => client.getState().titles.get(id), actions: p.actions, brain, brainEvents: p.brainEvents, onRetry: p.onRetry,
    onUndo: (_step, token) => void controller.undoTool(token), onOpenArtifact: showArtifact, onGithub: p.onGithub });

  const wanted = s.loading ? [] : requestsByTurn(p.items).flatMap((ids, i) => { const item = p.items[i]!; return ids.length && item.kind === "assistant" ? [{ turn: turnKey(chat, item.id), ids, live: s.running && !item.turn.done && i === p.items.length - 1 }] : []; });

  const asksHere = useMemo(() => new Set(s.loading ? [] : requestsByTurn(p.items, secretAskIDs).flat()), [p.items, s.loading, s.running]), asking = [...asksHere].join(" ");
  useEffect(() => { if (asking && !s.running) void secretsClient().refresh(); }, [asking, s.running]);

  const choices = modelChoices(config, undefined, true), value = currentChoice(config, choices), selected = choices.find((r) => r.id === value);
  const active = value === "server" || selected?.level ? undefined : config.activeModel(), thinking = config.thinking(active);
  const pick = (row: ModelRow) => { if (row.connect) p.onSettings(); else if (row.api && (row.id !== value || config.needsApproval())) setPending(row); else applyRow(config, row, active?.ref); };
  const groups = [...new Set(choices.map((r) => r.group))], modelLogo = logoSymbol((active ?? selected?.choice)?.ref);
  const showModels = () => { setPicking(true); void config.loadPlanModels(); void config.loadCatalogs(); };
  useNativePicks(picking ? { id: "model", title: "Model", sections: [
    ...(thinking ? [{ title: "Thinking", choices: [{ id: "", name: "Default", description: thinking.standard ? "Now " + thinking.standard.name : "" }, ...thinking.efforts].map((e) => ({ label: e.name, ...(e.description ? { detail: e.description } : {}), symbol: thinking.value === e.id ? "checkmark" : "brain", run: () => { if (active) config.setModel(config.withThinking(active.ref, e.id), active.account); } })) }] : []),
    ...groups.map((title) => ({ ...(title ? { title } : {}), choices: choices.filter((r) => r.group === title).map((r) => ({ label: r.label, ...(r.detail ? { detail: r.detail } : {}), symbol: logoSymbol(r.connect ?? r.choice?.ref) ?? (r.connect ? "plus" : "cpu"), ...(r.id === value ? { on: true as const } : {}), run: () => pick(r) })) })),
    { choices: [{ label: "Models and providers…", symbol: "gearshape", run: p.onSettings }] },
  ] } : undefined, () => setPicking(false));

  useNativePicks(shelfOpen && shelf ? { id: "artifacts", title: "Artifacts", sections: [{ choices: shelf.items.map((a) => ({ label: a.title, detail: formatLabel[a.format], symbol: ARTIFACT_SYMBOL[a.format], run: () => showArtifact(a) })) }] } : undefined, () => setShelfOpen(false));

  const [commanding, setCommanding] = useState(false), [skills, setSkills] = useState<ChatCommand[]>([]);
  useNativePicks(commanding ? { id: "commands", title: "Commands", sections: [{ choices: [...CHAT_COMMANDS, ...skills].map((c) => ({ label: "/" + c.name, detail: c.description, symbol: c.skill ? "wand.and.stars" : "command", run: () => {
    // Was einen Zusatz nimmt, nimmt den Entwurf dafür; alles andere geschieht, und der Entwurf bleibt stehen.
    if (c.skill) brain?.swapChip(undefined, c.skill); else if (c.hint) field.put(`/${c.name} ${field.latest.current}`); else p.submit("/" + c.name);
  } })) }] } : undefined, () => setCommanding(false));

  const [allSkills, setAllSkills] = useState<{ id: string; name: string; description: string }[]>();
  useEffect(() => {
    let live = true;
    void brain?.client.skills().then((k) => { if (live) setAllSkills(k.filter((x) => x.enabled !== false)); }, () => undefined);
    return () => { live = false; };
  }, [brain]);

  const missing = p.settled && !s.ready && !p.model.checking, /* Nur ein eingetragener Server kann fehlen; ohne ihn führt der Knopf zu den Modellen und heißt auch so (Astra F149). */ offline = missing && config.serverModel() !== undefined && p.model.settings === "sync", check = mind?.privacyCheck, sensitive = mind?.sensitive.length ?? 0;
  const redact = brain?.settings.getState(), chips = mind && ((redact?.skills.auto && (mind.routing?.candidates.length ?? 0) > 0) || mind.chips.length > 0) ? mind.chips : [];
  const mask = (v: string) => (v.length <= 4 ? "•".repeat(v.length) : v.slice(0, 2) + "•".repeat(Math.min(8, v.length - 4)) + v.slice(-2));
  const plan = s.plan && s.plan.chatID === s.chatID && !s.running ? s.plan : undefined, few = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  /** Die Antwort gilt dem Text, nach dem gefragt wurde. Steht inzwischen ein anderer im Feld, geht er nicht damit hinaus: Wer ihn sendet, wird neu gefragt. */
  const release = (choice: "raw" | "redact", first?: () => void) => {
    if (field.latest.current !== tried.current) { brain!.dismissPrivacyCheck(); return; }
    brain!.decide(choice);
    first?.();
    again();
  };
  const notes: (NativeNote & { press: Record<string, () => void> })[] = [
    ...(p.loadError ? [{ id: "agents", symbol: "exclamationmark.triangle", lines: ["Agents could not be loaded. Check your connection."], buttons: [], press: {} }] : []),
    ...(p.elsewhere ? [{ /* Je Gespräch eine: Ein später Tipp meint das, das dastand. */ id: "elsewhere:" + p.elsewhere.id, symbol: "hand.raised", lines: [`“${p.elsewhere.title || "Another chat"}” needs your approval.`], buttons: [{ id: "open", label: "Open chat" }], press: { open: () => p.onOpen(p.elsewhere!.id) } }] : []),
    ...(s.running ? [] : p.secretAsks.filter((a) => asksHere.has(a.id)).map((a) => ({ id: "secret:" + a.id, symbol: "key", title: `Sign-in needed: ${a.label}`, lines: [a.reason, `Used only for ${secretPlace(a)}. The AI never sees it.`],
      buttons: [{ id: "enter", label: "Enter…", primary: true as const }, { id: "no", label: "Not now", quiet: true as const }], press: { enter: () => p.onSecret(a), no: () => p.onNoSecret(a) } }))),
    ...(p.pasted ? [{ id: "pasted", symbol: "key", lines: [p.pasted.text], buttons: [...(p.pasted.onStore ? [{ id: "store", label: "Store safely…" }] : []), { id: "send", label: "Send anyway", quiet: true as const }], press: { ...(p.pasted.onStore ? { store: p.pasted.onStore } : {}), send: p.pasted.onSend } }] : []),
    ...(plan ? [{ id: "plan:" + serial(plan), symbol: "list.bullet.clipboard", title: `Plan ready: ${few(plan.steps.length, "change")}`, lines: plan.steps.map((x, i) => `${i + 1}. ${stepLabel(x.name)}`), buttons: [{ id: "run", label: "Run plan", primary: true as const }, { id: "dismiss", label: "Dismiss", quiet: true as const }], press: { run: () => void controller.runPlan(), dismiss: () => controller.dismissPlan() } }] : []),
    ...(s.compacting ? [{ id: "compacting", lines: ["Summarizing earlier messages…"], buttons: [], press: {} }] : []),
    ...(check ? [{ id: "privacy:" + serial(check), symbol: "lock", title: few(check.hits.length, "sensitive detail"), lines: [check.hits.slice(0, 4).map((h) => `${REDACT_KIND_LABELS[h.kind] ?? h.kind} ${mask(h.value)}`).join(", ") + (check.hits.length > 4 ? " …" : "")],
      buttons: [{ id: "redact", label: "Redact and send", primary: true as const }, { id: "raw", label: "Send anyway" }, ...(p.useLocal ? [{ id: "local", label: "Use local model" }] : []), { id: "cancel", label: "Cancel", quiet: true as const }],
      press: { redact: () => release("redact"), raw: () => release("raw"), local: () => release("raw", p.useLocal), cancel: () => brain!.dismissPrivacyCheck() } }]
      : sensitive ? [{ id: "sensitive", symbol: "lock", lines: [`${few(sensitive, "sensitive detail")}${redact?.redact.enabled || mind?.redactOnce ? " will be redacted before sending." : " in this message."}`],
        buttons: redact?.redact.enabled ? [] : [{ id: "once", label: mind?.redactOnce ? "Don’t redact" : "Redact" }], press: { once: () => brain!.setRedactOnce(!mind?.redactOnce) } }] : []),
    ...(s.editing !== undefined ? [{ id: "editing", symbol: "pencil", lines: ["Sending replaces this message and everything after it."], buttons: [{ id: "cancel", label: "Cancel" }], press: { cancel: p.onCancelEdit } }] : []),
    ...(missing ? [{ id: "model", symbol: "cpu", ...(config.serverModel() === undefined && !p.models ? { title: "No model set up", lines: ["Draft now. Connect a model to send."] } : { lines: [offline ? "Server unavailable. Your draft is saved." : p.model.fix || "Model unavailable. Check your connection or sign-in."] }),
      buttons: [{ id: "setup", label: offline ? "Sync & server…" : config.serverModel() === undefined && !p.models ? "Set up a model" : "Check model settings" }], press: { setup: p.onSettings } }] : []),
    ...(config.needsApproval() ? [{ id: "charge", symbol: "creditcard", lines: ["The server default uses a separately billed API."], buttons: [{ id: "review", label: "Review model" }], press: { review: showModels } }] : []),
  ];

  // Geräte und private Aktionen zeigen sich erst, wenn der Server sie kennt; ihre Knöpfe stehen im Menü am Feld.
  const [found, setFound] = useState<string[]>([]);
  useEffect(() => {
    const look = () => setFound((old) => { const next = [...extras.current?.querySelectorAll(":scope > * button") ?? []].map((b) => b.textContent?.trim() ?? "").filter((l, i, all) => l && all.indexOf(l) === i); return next.join() === old.join() ? old : next; });
    const seen = new MutationObserver(look);
    seen.observe(extras.current!, { childList: true, subtree: true });
    look();
    return () => seen.disconnect();
  }, []);
  // Der Menütipp trägt anders als „Send“ keine Gesprächskennung. Der Eintrag gehört nur diesem Feld.
  const pictureID = useId();
  const menu: (NativeChoice & { run?: (id: string) => void })[] = [
    ...(p.onPictures ? [{ id: "pictures:" + pictureID, label: "Add or review pictures…", symbol: "photo", run: () => p.onPictures?.(field.latest.current) }] : []),
    { id: "permission", label: "Permission", symbol: "hand.raised", choices: p.permissions.map((x) => ({ id: x.name, label: x.name, on: x.name === p.permission })), run: p.onPermission },
    ...(p.projects.length ? [{ id: "project", label: "Project", symbol: "folder", choices: p.projects.map((x) => ({ id: x.id, label: x.name })), run: p.onProject }] : []),
    // Alle eingeschalteten Skills, nicht nur die zum Text passenden: Sonst fehlte der Eintrag vor dem ersten Wort (Elijá, 28.12.2026).
    ...(!brain || !allSkills ? [] : allSkills.length ? [{ id: "skill", label: "Skill", symbol: "wand.and.stars", choices: allSkills.map((k) => ({ id: k.id, label: k.name, ...(mind?.chips.some((c) => c.id === k.id) ? { on: true } : {}) })), run: (id: string) => {
      const k = allSkills.find((x) => x.id === id);
      if (mind?.chips.some((c) => c.id === id)) brain.removeChip(id); else if (k) brain.swapChip(undefined, { id: k.id, name: k.name, description: k.description });
    } }] : [{ id: "skills", label: "Create a skill…", symbol: "wand.and.stars", run: () => go({ name: "team", tab: "skills" }) }]),
    ...(p.writable ? [{ id: "schedule", label: "Schedule…", symbol: "calendar", run: () => p.onSchedule(field.latest.current) }] : []),
    // Ist schon etwas geschrieben, kommen die Befehle in einem eigenen Blatt: Ein „/“ an seiner Stelle nähme den Entwurf mit.
    ...(s.loading ? [] : [{ id: "commands", label: "Commands", symbol: "command", run: () => { if (!field.latest.current.trim()) field.put("/"); else { setCommanding(true); void brain?.client.skills().then((k) => setSkills(skillCommands(k)), () => undefined); } } }]),
    // Nach dem Namen, nicht nach dem Platz: Kommt ein Knopf dazu, während das Menü offen steht, träfe ein Tipp sonst den Nachbarn.
    ...found.map((label) => ({ id: "extra:" + label, label, symbol: label === "Devices" ? "desktopcomputer" : "key", run: () => [...extras.current?.querySelectorAll<HTMLButtonElement>(":scope > * button") ?? []].find((b) => b.textContent?.trim() === label)?.click() })),
  ];
  const suggest = field.mentions(rows) ?? p.commands.slice(0, 8).map((c) => rows.row({ id: "/" + c.name, title: "/" + c.name, detail: c.description, lead: { symbol: c.skill ? "wand.and.stars" : "command" } }, () => p.onCommand(c)));
  const context = s.loading ? undefined : contextReading(s.events, config.activeModel()?.ref);
  useNativePart("chat", {
    page: PAGE, title: p.title, ...(s.loading ? { loading: true as const } : {}), ...(s.error && !(missing && s.error === p.model.fix) ? { error: s.error } : {}),
    ...(p.items.length || s.loading ? {} : { empty: { title: "New chat", text: "Ask about your workspace, draft a page or schedule a task.", symbol: "bubble.left" } }),
    notes: notes.map(({ press: _, ...n }) => n), queue: s.waiting.map((w) => ({ id: w.id, text: w.text })), ...(approval ? { approval } : {}), ...(focus ? { focus } : {}),
    field: { ...(context ? { context } : {}), placeholder: !s.ready ? "Draft a message…" : s.running ? "Queue a message" : s.editing !== undefined ? "Edit your message" : "Ask Based", draft: { id: p.draftKey, ...field.given }, suggest,
      chips: chips.map((c) => ({ id: c.id, label: c.name, on: true })), menu: menu.map(({ run: _, ...m }) => m), model: selected ? shortTitle(config, selected, true) : s.ready ? "Scripted" : p.model.checking ? "Checking…" : offline ? "Server offline" : "No model", ...(modelLogo ? { logo: modelLogo } : {}),
      ...(s.running ? { running: true as const } : {}), send: (s.ready && !config.needsApproval()) || /^\/schedule\b/.test(field.text), write: !s.loading },
  }, {
    ...rows.on, ...turns, dictate, image: picture, type: field.type, send: (value: string, rev?: number) => { if (field.stale(rev)) return; const text = field.type(value); if (text.trim() && !s.loading) send(text); }, stop: () => controller.stop(), link: openLink, model: showModels,
    button: (id: string, button: string) => notes.find((n) => n.id === id)?.press[button]?.(),
    menu: (id: string, choice?: string) => menu.find((m) => m.id === id)?.run?.(choice ?? ""),
    chip: (id: string) => brain?.removeChip(id), now: (id: string) => controller.sendNow(id), drop: (id: string) => controller.removeQueued(id),
    // Ob erlaubt werden darf, entscheidet diese Seite; `read` sagt, worüber man in der Hülle gelesen hat.
    answer: (read: string, allow: boolean) => { if (!ask || !approval || read !== approval.key || allow && !approval.checked || decided.current.has(read)) return; decided.current.add(read); setAnswered((d) => new Set(d).add(read)); controller.answer(ask.key, allow); },
  });
  return <>
    {/* Ein offenes Artefakt zeigt weiter das Web: Es läuft in seinem eigenen, abgeschirmten Rahmen. Knöpfe und Name stehen in der Leiste von iOS (NativeArtifactBar.tsx). */}
    {artifact ? <ArtifactDock /> : <div hidden data-native-page={"chat:" + PAGE} data-native-title={p.title} />}
    {p.fromList && !artifact ? <span data-native-back=""><BasedButton label="Back to chats" onClick={p.onChats} /></span> : null}
    {artifact || !p.onNew ? null : <AreaActions main={{ label: "New chat", onClick: p.onNew }} />}
    {artifact ? null : <AreaActions more={[...(p.fromList ? [] : [{ label: "All chats", onSelect: p.onChats }, {}]), ...(shelf?.items.length ? [{ label: "Artifacts…", onSelect: () => setShelfOpen(true) }, {}] : []), ...p.more]} />}
    {/* Was Text ins Feld legt (Bearbeiten, Artefakt überarbeiten, Befehle), schreibt wie überall in das Feld mit dieser Kennung. */}
    <textarea id={p.inputID} hidden aria-hidden="true" tabIndex={-1} value={field.text} onChange={(e) => field.put(e.currentTarget.value)} />
    <span ref={extras}>{p.extras}</span>
    <NativeChatRequests client={client} page={PAGE} chat={chat} turns={wanted} />
    {pending ? <BasedConfirm open danger={false} title="Allow separate charges?" description={`${pending.label} · ${pending.detail}. This may incur charges outside your subscription. From the next reply, in all chats on this device.`} actionLabel="Use this option"
      onClose={() => setPending(undefined)} onConfirm={() => { const now = modelChoices(config, undefined, true).find((r) => r.id === pending.id); if (now && now.choice?.ref === pending.choice?.ref && now.detail === pending.detail) applyRow(config, now, active?.ref); }} /> : null}
  </>;
}
const quiet = () => () => undefined;
const nothing = () => undefined;

/** Ein Gespräch aus Claude Code oder Codex: nur lesen, und wie es weitergeht. */
export function NativeCliChat({ session, connection, onBack }: { session: CliSession; connection: CodingConnection; onBack: () => void }) {
  const cli = useCliTranscript(session, connection), [github, setGithub] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const turns = useNativeTurns({ s: IDLE, items: cli.items ?? [], chat: cliKey(session), plain: true, resumable: false, onRetry: cli.retry, onUndo: () => undefined, onOpenArtifact: () => undefined, onGithub: (text) => setGithub((g) => ({ text, n: g.n + 1 })) });
  const press: Record<string, () => void> = { copy: () => void cli.copy(), resume: () => void cli.resume(), retry: cli.retry };
  useNativePart("chat", {
    page: PAGE, title: session.title || "Untitled", detail: cli.origin + (cli.live ? " · Live" : ""), queue: [], ...(!cli.items && !cli.error ? { loading: true as const } : {}), ...(cli.error ? { error: cli.error } : {}),
    ...(cli.items && !cli.items.length ? { empty: { title: "Nothing to show", text: "This conversation has no messages Based can read.", symbol: "terminal" } } : {}),
    notes: [{ id: "cli", lines: [], buttons: cli.error && !cli.items ? [{ id: "retry", label: "Try again" }] : [{ id: "resume", label: cli.busy ? "Opening…" : "Continue in Based", primary: true, ...(cli.busy ? { disabled: true as const } : {}) }, { id: "copy", label: cli.copied ? "Copied" : "Copy terminal command" }] }],
  }, { ...turns, image: picture, link: openLink, button: (_: string, button: string) => press[button]?.() });
  return <><div hidden data-native-page={"chat:" + PAGE} data-native-title={session.title || "Untitled"} /><span data-native-back=""><BasedButton label="Back to chats" onClick={onBack} /></span><GithubReview text={github.text} request={github.n} /></>;
}
const IDLE: TurnsInput["s"] = { running: false, approvals: [], undone: {}, undoSession: undefined };
