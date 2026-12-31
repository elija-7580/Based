// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Runs (Elija 11.12.2026: „beim agent work viel von Orca nehmen“). Alle Läufe der Agenten als Board in vier
// Spalten – Needs you, Working, Done, Failed –, damit man auf einen Blick sieht, was wartet, was läuft und was fertig
// ist, ohne jeden Lauf zu öffnen. Verhalten nach Orcas Agent Dashboard (stablyai/orca, MIT): Spalten nach Zustand,
// Vorschau des letzten Stands auf der Karte, Färbung nur für „schau hier hin“, Suche über Titel, Agent und Vorschau.
// Kein Code übernommen. Rein, ohne DOM.
import { approvalText } from "@based/brain/home";
import { askedPage } from "../home/ApprovalDetails.js";
import { dateAndTime } from "../shell/format.js";
import { CHECK_IN_ROLE, resultLine, retryText, retryWaits, runActivity, waitsForUser, openToolRequests, agentName, runActorName, runOwnerID, toMs, type AgentSnapshot, type Rec, type RunData, type RunStatus } from "@based/brain";
import { elapsed, mainActivity } from "./model.js";

export type BoardColumnID = "needsYou" | "working" | "done" | "failed";
export const BOARD_COLUMNS: readonly { id: BoardColumnID; label: string; empty: string }[] = [
  { id: "needsYou", label: "Needs you", empty: "Nothing waits for you." },
  { id: "working", label: "Working", empty: "No agent is working." },
  { id: "done", label: "Done", empty: "Nothing finished yet." },
  { id: "failed", label: "Failed", empty: "Nothing failed." },
];
/** Fertige und gescheiterte Läufe: so viele neueste je Spalte (Orca zeigt „Done“ auch nur, solange es frisch ist). */
export const BOARD_LIMIT = 30;

export interface BoardCard {
  runID: string;
  attempt?: number;
  retryBlocked?: boolean;
  title: string;
  agentID: string;
  agent: string;
  status: RunStatus;
  kind: RunData["kind"];
  /** „Working · 3 min“, „Queued“, „Done · 2 h ago“ … */
  state: string;
  /** Letzter Stand in einer Zeile: Freigabe, Auftrag, Ergebnis oder Fehler. */
  preview: string;
  /** „Squad Launch · Plan Release“ – woher der Lauf kommt. */
  origin: string;
  costEUR: number;
  /** Zeitpunkt für die Sortierung (ms): Ende, sonst Start. */
  at: number;
  /** Ungelesene Benachrichtigungen zu diesem Lauf (Vorbild Orca: fertige Arbeit ist „ungelesen“, bis man sie ansieht). */
  unread: string[];
}

export interface BoardColumn {
  id: BoardColumnID;
  label: string;
  empty: string;
  cards: BoardCard[];
  /** Alle Läufe der Spalte, auch die über `BOARD_LIMIT` hinaus. */
  total: number;
}

export function columnOf(s: RunStatus): BoardColumnID {
  if (s === "needsYou") return "needsYou";
  if (s === "running" || s === "queued") return "working";
  if (s === "done") return "done";
  return "failed";
}

/** Läufe, die aufs Board gehören: Arbeit von Agenten, keine Chats, keine Rückfragen-Records, kein Schleifenschutz. */
const onBoard = (r: Rec<RunData>) => r.data.kind !== "chat" && r.data.kind !== "request" && r.data.loopGuard !== true;


function ago(ms: number): string {
  const t = elapsed(ms);
  return t === "<1 min" ? "just now" : `${t} ago`;
}

function card(r: Rec<RunData>, snap: AgentSnapshot, nowMs: number, unread: ReadonlyMap<string, string[]>): BoardCard {
  const d = r.data;
  const agentID = runOwnerID(d);
  const started = toMs(d.startedAt), ended = d.endedAt !== undefined ? toMs(d.endedAt) : undefined;
  const squad = typeof d.squadID === "string" ? snap.squads?.find((q) => q.id === d.squadID)?.name : undefined;
  const plan = typeof d.planID === "string" ? snap.plans?.find((p) => p.id === d.planID)?.name : undefined;
  const project = typeof d.projectID === "string" ? snap.projects.find((p) => p.id === d.projectID)?.name : undefined;
  const origin = [squad && `Squad ${squad}`, plan && `Plan ${plan}`, project && `Project ${project}`].filter(Boolean).join(" · ");
  const state =
    d.status === "running" ? `Working · ${elapsed(nowMs - started)}`
    : d.status === "queued" ? (retryWaits(d, nowMs) ? retryText(d) : d.dependsOn?.length ? "Waits for earlier steps" : "Queued")
    : d.status === "needsYou" ? `Needs you · ${elapsed(nowMs - started)}`
    : d.status === "done" ? `Done · ${ago(nowMs - (ended ?? started))}`
    : d.status === "cancelled" ? `Stopped · ${ago(nowMs - (ended ?? started))}`
    : `Failed · ${ago(nowMs - (ended ?? started))}`;
  const preview =
    d.status === "needsYou" && d.approval ? approvalText(d.approval.name, d.approval.arguments, askedPage(d.approval.arguments))
    : (d.status === "done" || d.status === "failed" || d.status === "cancelled" || (d.external && d.status === "needsYou") || retryWaits(d, nowMs)) && d.result ? resultLine(d.result)
    : resultLine(d.instructions) || (d.status === "failed" ? "No reason given" : "");
  const title = d.role === CHECK_IN_ROLE ? "Check-in · " + dateAndTime(ended ?? started, nowMs) : d.title || r.name || "Task";
  // Der Auftrag ist oft nur der Titel noch einmal: dann keine Vorschau
  const same = (a: string, b: string) => a.toLowerCase().replace(/[.…\s]+$/, "") === b.toLowerCase().replace(/[.…\s]+$/, "");
  return {
    runID: r.id, attempt: d.retryCount ?? 0,
    retryBlocked: (d.status !== "failed" && d.status !== "cancelled") || !runActivity(r, d.taskID ? snap.tasks.find(t => t.id === d.taskID)?.data : undefined, nowMs,
      undefined, !d.planID || snap.plans?.some(p => p.id === d.planID && p.data.status === "started") === true).retry,
    title, agentID, agent: runActorName(d, (id) => agentName(id, snap.agents ?? [])), status: d.status, kind: d.kind,
    state, preview: same(preview, title) ? "" : preview, origin, costEUR: d.costEUR ?? 0, at: ended ?? started, unread: [...(unread.get(r.id) ?? []), ...(d.taskID ? unread.get(`task:${d.taskID}`) ?? [] : [])],
  };
}

/** The landing page includes pending app approvals too. Decisions stay in Inbox. */
export function liveActivity(snap: AgentSnapshot, now: number) {
  const requests = openToolRequests(snap.runs, (id) => agentName(id, snap.agents ?? [])).map((r) => ({
    runID: r.id, agent: r.app, title: r.question, preview: r.effect, at: r.askedAt,
    kind: "request" as const, state: "Needs you · " + elapsed(now - r.askedAt),
  }));
  const main = mainActivity(snap);
  const tasks = main.tasks.map(({ id, title, data }) => {
    const at = toMs(data.updatedAt);
    const status = waitsForUser(data) ? "needsYou" : data.state === "received" ? "queued" : "running";
    const label = data.state === "question" ? "Question" : data.state === "proposal" ? "Review plan"
      : data.state === "received" ? "Queued" : data.state === "executing" ? "Executing" : "Planning";
    return {
      kind: "task" as const, taskID: id, title, at, agent: "Main agent", status,
      state: label + " · " + elapsed(now - at), preview: data.question?.text ?? data.proposal?.[0] ?? data.waiting ?? "",
    };
  });
  const active = [...main.runs, ...snap.runs.filter((r) => r.data.kind !== "main" && onBoard(r)
    && !["done", "cancelled", "failed"].includes(r.data.status))];
  const unread = unreadByRun(snap);
  const cards = [...tasks, ...active.map((r) => card(r, snap, now, unread))].sort((a, b) => a.at - b.at);
  return [
    { label: "Needs you", id: "needsYou", items: [...requests, ...cards.filter((c) => c.status === "needsYou")].sort((a, b) => a.at - b.at) },
    { label: "Working", id: "running", items: cards.filter((c) => c.status === "running") },
    { label: "Queued", id: "queued", items: cards.filter((c) => c.status === "queued") },
  ] as const;
}

export interface BoardFilter {
  /** Freitext: Titel, Agent, Vorschau, Herkunft. */
  query?: string;
  /** Nur Läufe dieses Agenten. */
  agentID?: string;
}

/** Das Board: vier Spalten, offene Arbeit älteste zuerst (wer am längsten wartet, steht oben), Fertiges neueste zuerst. */
export function boardColumns(snap: AgentSnapshot, nowMs = Date.now(), filter: BoardFilter = {}): BoardColumn[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  const unread = unreadByRun(snap);
  const tracking = new Set(snap.tasks.filter((t) => t.data.state === "delegated" || t.data.waiting).map((t) => t.data.runID));
  const cards = snap.runs.filter((r) => onBoard(r) && !tracking.has(r.id)).map((r) => card(r, snap, nowMs, unread)).filter((c) =>
    (!filter.agentID || c.agentID === filter.agentID)
    && (!q || [c.title, c.agent, c.preview, c.origin].some((s) => s.toLowerCase().includes(q))));
  return BOARD_COLUMNS.map(({ id, label, empty }) => {
    const mine = cards.filter((c) => columnOf(c.status) === id);
    const open = id === "needsYou" || id === "working";
    // Working: laufende vor wartenden, jeweils älteste zuerst
    mine.sort(open ? (a, b) => (id === "working" ? rank(a) - rank(b) : 0) || a.at - b.at : (a, b) => b.at - a.at);
    return { id, label, empty, cards: open ? mine : mine.slice(0, BOARD_LIMIT), total: mine.length };
  });
}
/** Ungelesene Benachrichtigungen je Lauf (Ziel „run“) bzw. je Auftrag (Ziel „task“, Schlüssel `task:<id>`). */
function unreadByRun(snap: AgentSnapshot): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of snap.notifications ?? []) {
    const t = n.data.target;
    if (n.data.state !== "unseen" || !t || (t.type !== "run" && t.type !== "task")) continue;
    const key = t.type === "run" ? t.id : `task:${t.id}`;
    out.set(key, [...(out.get(key) ?? []), n.id]);
  }
  return out;
}

/** „2 new“ im Kopf einer Spalte. */
export const unreadIn = (c: BoardColumn) => c.cards.filter((x) => x.unread.length > 0).length;

const rank = (c: BoardCard) => (c.status === "running" ? 0 : 1);

/** Kopfzeile einer Spalte: „3“ oder „30 of 112“. */
export const columnCount = (c: { cards: readonly unknown[]; total: number }) => (c.total > c.cards.length ? `${c.cards.length} of ${c.total}` : String(c.total));

export type BoardCursor = { col: number; row: number };

/** H/L wandern zur nächsten Spalte mit Karten, J/K innerhalb der Spalte (Pfeiltasten genauso). Leere Spalten überspringt die Tastatur. */
export function moveOnBoard(sizes: readonly number[], at: BoardCursor, key: string): BoardCursor | undefined {
  const k = key.length === 1 ? key.toLowerCase() : key;
  const clamp = (col: number, row: number) => Math.max(0, Math.min(sizes[col]! - 1, row));
  const step = (dir: 1 | -1) => {
    for (let c = at.col + dir; c >= 0 && c < sizes.length; c += dir) if (sizes[c]! > 0) return { col: c, row: clamp(c, at.row) };
    return at;
  };
  if (k === "h" || k === "ArrowLeft") return step(-1);
  if (k === "l" || k === "ArrowRight") return step(1);
  if (k === "j" || k === "ArrowDown") return { col: at.col, row: clamp(at.col, at.row + 1) };
  if (k === "k" || k === "ArrowUp") return { col: at.col, row: clamp(at.col, at.row - 1) };
  return undefined;
}

/** Wo die Tastatur anfängt: bei der ersten Karte, die dich braucht, sonst in der ersten Spalte mit Karten. */
export function boardStart(sizes: readonly number[]): BoardCursor | undefined {
  const col = sizes.findIndex((n) => n > 0);
  return col < 0 ? undefined : { col, row: 0 };
}

/** Was eine Taste mit der gewählten Karte tun darf: R = noch einmal (gescheitert/gestoppt), ⇧⌫ = anhalten (offen). */
/** Noch einmal geht nur bei Läufen, die der Runner selbst startet (Unteragent, Routine) – nicht bei Home-Aufträgen. */
export const canRetry = (c: Pick<BoardCard, "status" | "kind" | "retryBlocked">) => !c.retryBlocked && (c.status === "failed" || c.status === "cancelled") && (c.kind === "subagent" || c.kind === "schedule");
export const canStop = (c: Pick<BoardCard, "status">) => c.status === "running" || c.status === "queued" || c.status === "needsYou";

/** Sammelaktionen für mehrere gewählte Karten (Vorbild Orca: ⌘ halten, mehrere Zeilen wählen, eine Aktion für alle). */
export function bulkOf(cards: readonly BoardCard[]): { retry: BoardCard[]; stop: BoardCard[]; unread: string[] } {
  return { retry: cards.filter(canRetry), stop: cards.filter(canStop), unread: cards.flatMap((c) => c.unread) };
}
