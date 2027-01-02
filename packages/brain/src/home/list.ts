// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite als eine Liste (Elija 11.12.2026, Umbau der App zur Management-Plattform): alles, was Aufmerksamkeit
// braucht, steht in einer Liste – was auf den Nutzer wartet, was Agenten gerade tun, fällige Zeilen aus den
// Datenbanken, Termine, zuletzt Fertiges – nach Zeit gruppiert. Rein, ohne DOM und ohne Uhr; nichts davon wird
// gespeichert. Andere Quellen (z. B. Benachrichtigungen) reichen fertige Einträge über `extra` herein.
import type { CalendarEvent } from "../calendar/ics.js";
import { dayStart } from "./brief.js";
import { dayText } from "./dayText.js";
import type { DueItem } from "./due.js";
import type { InboxRow } from "../inbox/notifications.js";
import type { AgentStore } from "../agents/store.js";
import { approvalText } from "../agents/approvalText.js";
import { completedCards, type ArcCard, type HomeModel, type NeedsYou, type RingCard } from "./model.js";

/** „review“: Mail und Ideen zum Durchsehen. „needs“ zählt wie „Needs you“ im Eingang nur Freigaben und Fragen. */
export type HomeGroupID = "needs" | "review" | "running" | "queued" | "overdue" | "today" | "tomorrow" | "week" | "open" | "finished" | "earlier";

export const HOME_GROUP_LABEL: Record<HomeGroupID, string> = {
  needs: "Needs you", review: "To review", running: "Running", queued: "Queued", overdue: "Overdue", today: "Today", tomorrow: "Tomorrow", week: "Next 7 days", open: "No date", finished: "Finished", earlier: "Earlier",
};
const GROUP_ORDER: readonly HomeGroupID[] = ["needs", "review", "running", "overdue", "today", "queued", "tomorrow", "week", "open", "finished", "earlier"];

/** So weit zurück steht Fertiges in der Liste. */
export const HOME_FINISHED_MS = 24 * 3_600_000;
/** So viele fertige Einträge höchstens (neueste zuerst). */
export const HOME_FINISHED_MAX = 10;
/** So viele Tage voraus reichen Fälliges und Termine, heute eingeschlossen. */
export const HOME_DAYS = 7;

export type HomeItemKind = "approval" | "question" | "stale" | "running" | "queued" | "due" | "event" | "finished" | "notification" | "more";

/** Schlüssel der Zeile, die ältere Kästchen aus Seiten auf- und zuklappt (`kind: "more"`). */
export const HOME_MORE_TODOS = "more:todos";
/** Kästchen aus Seiten, die in den letzten so vielen Tagen geändert wurden, stehen offen in der Liste. */
export const HOME_TODO_FRESH_DAYS = 14;
/** … aber höchstens so viele: ein frischer Import soll die Liste nicht fluten. */
export const HOME_TODO_FRESH_MAX = 8;

export interface HomeItem {
  /** Stabil über Neuberechnungen: Auswahl und „erledigt“ hängen daran. */
  key: string;
  kind: HomeItemKind;
  group: HomeGroupID;
  title: string;
  /** Woher der Eintrag kommt („Due tasks“, „Based is asking“, Kalendername). */
  context?: string;
  /** Zeit, nach der der Eintrag in seiner Gruppe steht (ms). */
  atMs: number;
  allDay?: boolean;
  /** Ende eines Termins (ms). */
  endMs?: number;
  /** Arbeit eines Agenten (Marker-Strich an der Zeile). */
  agent?: boolean;
  /** „e“ ist möglich: Zeile abhaken, Termin oder Ergebnis aus der Liste nehmen. */
  canDone: boolean;
  pageID?: string;
  taskID?: string;
  runID?: string;
  projectID?: string;
  needs?: NeedsYou;
  card?: ArcCard;
  ring?: RingCard;
  event?: CalendarEvent;
  due?: DueItem;
  /** Benachrichtigungen zu diesem Eintrag (Eingang): „e“ erledigt sie mit, Auswählen markiert sie als gelesen. */
  inboxIDs?: string[];
  /** Mindestens eine davon ist ungelesen (Titel kräftiger). */
  unseen?: boolean;
  /** Zeile `kind: "more"`: die älteren Kästchen sind aufgeklappt. */
  expanded?: boolean;
}

export interface HomeGroup {
  id: HomeGroupID;
  label: string;
  items: HomeItem[];
  /** Tage dieser Gruppe, von denen nicht alles geladen ist: ihre Anzahl heißt „50+“, nicht „50“. */
  cut?: readonly number[];
}

export interface HomeList {
  groups: HomeGroup[];
  /** Alle Einträge in der Reihenfolge der Anzeige (für j/k). */
  items: HomeItem[];
  /** Einträge, die auf den Nutzer warten (Gruppe „Needs you“ und Überfälliges). */
  waiting: number;
}

export interface HomeListInput {
  nowMs: number;
  /** Agenten-Teil (homeModel, ohne `due`); fehlt, solange die Agenten-Records laden oder AI aus ist. */
  model?: Pick<HomeModel, "needsYou" | "running" | "queued" | "done"> | undefined;
  /** Offene Zeilen mit Datum (überfällig bis Tag 7). */
  due?: readonly DueItem[];
  /** Beginn der Tage, von denen `due` nur die ersten enthält (für Überfälliges ein Zeitpunkt vor heute). */
  cutDays?: readonly number[];
  /** Offene Aufgaben ohne Datum (`openTasks`), Gruppe „No date“. */
  open?: readonly DueItem[];
  /** Offene Kästchen aus den Seiten (`openTodos`, BSD-686). Seit 24.12.2026 (Elija: „was ist der Unterschied zwischen
   *  To-dos und Tasks?“) stehen sie mit den Aufgaben ohne Datum in einer Gruppe; ältere sind zu einer Zeile eingeklappt. */
  todos?: readonly DueItem[];
  /** Alle offenen Kästchen (`openTodos().total`), auch die nicht geladenen; ohne Angabe die Länge von `todos`. */
  todosTotal?: number;
  /** Ältere Kästchen sind aufgeklappt. */
  todosOpen?: boolean;
  events?: readonly CalendarEvent[];
  /** Offene Benachrichtigungen als Zeilen je Entität (`inboxRows`). Was schon als Eintrag in der Liste steht (derselbe
   *  Lauf, Auftrag, dieselbe Zeile, derselbe Termin), bekommt sie angehängt; der Rest erscheint als eigener Eintrag. */
  inbox?: readonly InboxRow[];
  /** Heutiger Titel einer Seite: eine festgehaltene Idee heißt in der Liste wie ihre Seite, auch nach dem Umbenennen. */
  pageTitle?: (id: string) => string | undefined;
  /** Ziele (`task:<id>`, `run:<id>`), deren Benachrichtigungen noch nicht in die Liste gehören: der Auftrag steht
   *  gerade als Karte am Composer. */
  held?: ReadonlySet<string>;
  /** Fertige Einträge anderer Quellen. */
  extra?: readonly HomeItem[];
  /** Schlüssel, die der Nutzer mit „e“ aus der Liste genommen hat. */
  hidden?: ReadonlySet<string>;
}

function dayGroup(atMs: number, nowMs: number): HomeGroupID | undefined {
  if (atMs < dayStart(nowMs)) return "overdue";
  if (atMs < dayStart(nowMs, 1)) return "today";
  if (atMs < dayStart(nowMs, 2)) return "tomorrow";
  if (atMs < dayStart(nowMs, HOME_DAYS)) return "week";
  return undefined;
}

function needsItem(n: NeedsYou, nowMs: number): HomeItem {
  const base = { key: n.id, group: "needs" as const, atMs: nowMs, agent: true, canDone: false, needs: n };
  if (n.kind === "approval") {
    const it: HomeItem = { ...base, kind: "approval", title: n.title, context: approvalText(n.tool, n.args), runID: n.runID };
    if (n.projectID) it.projectID = n.projectID;
    if (n.taskID) it.taskID = n.taskID;
    return it;
  }
  if (n.kind === "stale") return { ...base, kind: "stale", title: n.title, context: n.tool ? approvalText(n.tool, n.args) : "Closed before you answered", runID: n.runID, ...(n.taskID ? { taskID: n.taskID } : {}) };
  // The reply belongs to the open decision. Keep the request as context.
  const { card, projectName } = n;
  const steps = card.phase === "proposal" ? card.plan.filter(step => !step.applied && !step.blocked) : [];
  const change = steps.length > 1 ? `${steps[0]!.label} + ${steps.length - 1} more` : steps[0]?.label;
  const title = card.question?.text.trim() || change || card.head;
  const context = [projectName, card.input.trim()].filter((s, i, all) => s && s !== title && all.indexOf(s) === i).join(" · ");
  return { ...base, kind: "question", title, ...(context ? { context } : {}), taskID: n.taskID, ...(card.projectID ? { projectID: card.projectID } : {}) };
}

const newest = (a: Pick<ArcCard, "atMs" | "id">, b: Pick<ArcCard, "atMs" | "id">) =>
  b.atMs - a.atMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function finishedItems(done: readonly ArcCard[], nowMs: number): HomeItem[] {
  const flat = done.flatMap((c) => (c.kind === "group" ? c.items ?? [] : [c])).filter((c) => c.kind === "task" || c.kind === "run");
  return flat.filter((c) => c.atMs >= nowMs - HOME_FINISHED_MS).sort(newest).slice(0, HOME_FINISHED_MAX).map(finishedItem);
}

function finishedItem(c: ArcCard): HomeItem {
  const it: HomeItem = { key: "finished:" + c.id, kind: "finished", group: "finished", title: c.title, atMs: c.atMs, agent: true, canDone: true, card: c };
  const context = c.state === "failed" ? c.detail ?? "Failed" : c.detail;
  if (context) it.context = context;
  if (c.pageID) it.pageID = c.pageID;
  if (c.taskID) it.taskID = c.taskID;
  if (c.runID) it.runID = c.runID;
  if (c.projectID) it.projectID = c.projectID;
  return it;
}

export interface FinishedCursor { sinceMs: number; throughMs: number; atMs: number; id: string }
export interface FinishedQuery { sinceMs: number; limit?: number; cursor?: FinishedCursor }
export interface FinishedPage {
  source: "local";
  sinceMs: number;
  throughMs: number;
  items: HomeItem[];
  nextCursor?: FinishedCursor;
}

// Reuse one ordered index per store revision, widening its range only on demand.
const history = new WeakMap<AgentStore, { sinceMs: number; revision: number; cards: ArcCard[] }>();

/** Inclusive bounds, most recent first. The cursor fixes the upper time bound, not a copy of the store. */
export function finishedSince(agents: AgentStore, query: FinishedQuery, nowMs: number): FinishedPage {
  const { sinceMs, limit = 50, cursor } = query;
  if (!Number.isSafeInteger(sinceMs) || sinceMs < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error("Choose a start time in milliseconds and a limit from 1 to 100.");
  if (cursor !== undefined && (!cursor || cursor.sinceMs !== sinceMs || !Number.isSafeInteger(cursor.throughMs) || cursor.throughMs > nowMs ||
      !Number.isFinite(cursor.atMs) || cursor.atMs < sinceMs || cursor.atMs > cursor.throughMs ||
      typeof cursor.id !== "string" || !/^(task|run):.+$/.test(cursor.id))) throw new Error("Invalid history cursor.");
  const throughMs = cursor?.throughMs ?? nowMs;
  const revision = agents.store.revision;
  let cached = history.get(agents);
  if (!cached || cached.revision !== revision || cached.sinceMs > sinceMs) {
    const cards = completedCards({ tasks: agents.taskRecords(), runs: agents.runs() }, undefined, sinceMs)
      .filter(c => Number.isFinite(c.atMs)).sort(newest);
    cached = { sinceMs, revision, cards };
    history.set(agents, cached);
  }
  const { cards } = cached;
  let start = 0, end = cards.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (cursor ? newest(cards[mid]!, cursor) <= 0 : cards[mid]!.atMs > throughMs) start = mid + 1;
    else end = mid;
  }
  const items = cards.slice(start, start + limit).filter(c => c.atMs >= sinceMs).map(c => finishedItem({ ...c }));
  const page: FinishedPage = { source: "local", sinceMs, throughMs, items };
  if (cards.length > start + limit && cards[start + limit]!.atMs >= sinceMs) {
    const { id, atMs } = cards[start + limit - 1]!;
    page.nextCursor = { sinceMs, throughMs, id, atMs };
  }
  return page;
}

/** Hängt Benachrichtigungen an die Einträge mit demselben Ziel; gibt die übrigen als eigene Einträge zurück. */
function inboxItems(items: HomeItem[], all: readonly InboxRow[], nowMs: number, held?: ReadonlySet<string>, pageTitle?: (id: string) => string | undefined): HomeItem[] {
  const rows = held?.size ? all.filter((r) => !r.items.some((n) => n.target && held.has(`${n.target.type}:${n.target.id}`))) : all;
  if (!rows.length) return [];
  const byTarget = new Map<string, InboxRow>();
  for (const r of rows) for (const n of r.items) if (n.target && !byTarget.has(`${n.target.type}:${n.target.id}`)) byTarget.set(`${n.target.type}:${n.target.id}`, r);
  const used = new Set<string>();
  for (const it of items) {
    const targets = [it.runID && `run:${it.runID}`, it.taskID && `task:${it.taskID}`, it.due && `row:${it.due.rowID}`, it.event && `event:${it.event.id}`];
    const hit = targets.map((t) => (t ? byTarget.get(t) : undefined)).filter((r): r is InboxRow => !!r);
    if (!hit.length) continue;
    it.inboxIDs = [...new Set(hit.flatMap((r) => r.ids))];
    if (hit.some((r) => r.unseen)) it.unseen = true;
    for (const r of hit) used.add(r.key);
  }
  const today = dayStart(nowMs);
  return rows.filter((r) => !used.has(r.key)).map((r) => {
    const h = r.head;
    const it: HomeItem = { key: "inbox:" + r.key, kind: "notification", group: r.atMs >= today ? "today" : "earlier", title: (h.kind === "capture" && h.target?.type === "page" && pageTitle?.(h.target.id)?.trim()) || (h.subject ?? h.title), atMs: r.atMs, canDone: true, inboxIDs: r.ids };
    const context = h.subject ? h.title : h.body;
    if (context) it.context = context;
    if (h.actor?.kind === "agent") it.agent = true;
    if (r.unseen) it.unseen = true;
    if (h.target?.type === "page" || h.target?.type === "row") it.pageID = h.target.id;
    if (h.target?.type === "run") it.runID = h.target.id;
    return it;
  });
}

/** Schlüssel einer fälligen Zeile: mit dem Datum, damit ein verschobener Termin wieder erscheint. */
export const dueKey = (d: Pick<DueItem, "rowID" | "dueMs">): string => `due:${d.rowID}:${d.dueMs}`;

export function homeList(i: HomeListInput): HomeList {
  const { nowMs } = i;
  const all: HomeItem[] = [];
  for (const n of i.model?.needsYou ?? []) all.push(needsItem(n, nowMs));
  for (const r of [...(i.model?.running ?? []), ...(i.model?.queued ?? [])]) {
    const kind = r.status === "queued" ? "queued" : "running";
    const it: HomeItem = { key: kind + ":" + r.runID, kind, group: kind, title: r.title, context: r.waitingFor ?? (kind === "queued" ? "Queued" : "Working"), atMs: r.startedMs, agent: true, canDone: false, runID: r.runID, ring: r };
    if (r.projectID) it.projectID = r.projectID;
    if (r.taskID) it.taskID = r.taskID;
    all.push(it);
  }
  for (const d of i.due ?? []) {
    const group = dayGroup(d.dueMs, nowMs);
    if (!group) continue;
    const it: HomeItem = { key: dueKey(d), kind: "due", group, title: d.title, context: d.databaseTitle, atMs: d.dueMs, canDone: true, pageID: d.rowID, due: d };
    if (d.allDay) it.allDay = true;
    all.push(it);
  }
  for (const d of i.open ?? []) {
    all.push({ key: `open:${d.rowID}`, kind: "due", group: "open", title: d.title, context: d.databaseTitle, atMs: 0, allDay: true, canDone: true, pageID: d.rowID, due: d });
  }
  const todos = (i.todos ?? []).filter((d) => d.todoID);
  const freshFrom = nowMs - HOME_TODO_FRESH_DAYS * 86_400_000;
  const fresh = todos.filter((d) => d.changedMs === undefined || d.changedMs >= freshFrom).slice(0, HOME_TODO_FRESH_MAX);
  const shown = i.todosOpen ? todos : fresh;
  for (const d of shown) {
    all.push({ key: `todo:${d.todoID}`, kind: "due", group: "open", title: d.title, context: d.databaseTitle, atMs: 0, allDay: true, canDone: true, pageID: d.rowID, due: d });
  }
  const todosTotal = Math.max(i.todosTotal ?? todos.length, todos.length);
  if (todosTotal > fresh.length) {
    const rest = todosTotal - shown.length;
    const more: HomeItem = i.todosOpen
      ? { key: HOME_MORE_TODOS, kind: "more", group: "open", title: "Show fewer to-dos", atMs: 0, canDone: false, expanded: true }
      : { key: HOME_MORE_TODOS, kind: "more", group: "open", title: `${rest} more ${rest === 1 ? "to-do" : "to-dos"} in pages`, atMs: 0, canDone: false };
    if (i.todosOpen && rest > 0) more.context = `Showing ${shown.length} of ${todosTotal}`;
    all.push(more);
  }
  const today = dayStart(nowMs);
  for (const e of i.events ?? []) {
    // vorbei ist vorbei: ein Termin braucht nur Aufmerksamkeit, solange er läuft oder bevorsteht
    if (e.allDay ? e.endMs <= today && e.endMs > e.startMs : e.endMs <= nowMs) continue;
    const at = Math.max(e.startMs, today);
    const group = dayGroup(at, nowMs);
    if (!group || group === "overdue") continue;
    const it: HomeItem = { key: `event:${e.id}:${e.startMs}`, kind: "event", group, title: e.title, atMs: e.startMs, endMs: e.endMs, canDone: true, event: e };
    const context = [e.location, e.calendar].filter(Boolean).join(" · ");
    if (context) it.context = context;
    if (e.allDay) it.allDay = true;
    all.push(it);
  }
  if (i.model) all.push(...finishedItems(i.model.done, nowMs));
  all.push(...inboxItems(all, i.inbox ?? [], nowMs, i.held, i.pageTitle));
  all.push(...(i.extra ?? []));

  const hidden = i.hidden ?? new Set<string>();
  const seen = new Set<string>();
  const groups: HomeGroup[] = [];
  for (const id of GROUP_ORDER) {
    const items = all.filter((it) => it.group === id && !hidden.has(it.key) && !seen.has(it.key) && (seen.add(it.key), true));
    if (!items.length) continue;
    // ganztägig zuerst, dann nach Uhrzeit; Fertiges neueste zuerst
    if (id === "finished" || id === "earlier") items.sort((a, b) => b.atMs - a.atMs || (a.key < b.key ? -1 : 1));
    else if (id !== "needs" && id !== "open") items.sort((a, b) => (id === "today" || id === "tomorrow" ? Number(!!b.allDay) - Number(!!a.allDay) : 0)
      || a.atMs - b.atMs || (a.due?.priority && b.due?.priority ? 0 : a.key < b.key ? -1 : 1));
    const cut = i.cutDays?.filter((at) => dayGroup(at, nowMs) === id);
    groups.push({ id, label: HOME_GROUP_LABEL[id], items, ...(cut?.length ? { cut } : {}) });
  }
  const items = groups.flatMap((g) => g.items);
  return { groups, items, waiting: items.filter((it) => it.group === "needs" || it.group === "overdue").length };
}

/**
 * Auswahl nach j/k: `delta` +1/−1 ab dem gewählten Eintrag; ohne Auswahl der erste bzw. letzte. An den Enden bleibt
 * sie stehen. Ist der gewählte Eintrag verschwunden (erledigt), gibt es keine Auswahl mehr.
 */
export function moveSelection(items: readonly Pick<HomeItem, "key">[], selected: string | undefined, delta: 1 | -1): string | undefined {
  if (!items.length) return undefined;
  const at = selected === undefined ? -1 : items.findIndex((it) => it.key === selected);
  if (at < 0) return items[delta > 0 ? 0 : items.length - 1]!.key;
  return items[Math.min(items.length - 1, Math.max(0, at + delta))]!.key;
}

/** Nach „e“: der Eintrag, der an die Stelle des erledigten rückt (der nächste, sonst der davor). */
export function selectionAfterDone(items: readonly Pick<HomeItem, "key">[], doneKey: string): string | undefined {
  const at = items.findIndex((it) => it.key === doneKey);
  if (at < 0) return undefined;
  return (items[at + 1] ?? items[at - 1])?.key;
}

/** „3 need you · 1 overdue · 12 in your list“ – die Zeile unter der Begrüßung. „Needs you“ zählt überall nur, was auf eine Antwort wartet. */
export function homeListSummary(l: HomeList): string {
  if (!l.items.length) return "You are all caught up";
  const count = (id: HomeGroupID) => l.items.filter((it) => it.group === id).length;
  const cut = l.groups.filter((g) => g.cut), late = cut.some((g) => g.id === "overdue") ? "+" : "";
  const needs = count("needs"), review = count("review"), overdue = count("overdue");
  return [needs ? `${needs} ${needs === 1 ? "needs" : "need"} you` : "", review ? `${review} to review` : "", overdue ? `${overdue}${late} overdue` : "", `${l.items.filter((it) => it.kind !== "more").length}${cut.length ? "+" : ""} in your list`].filter(Boolean).join(" · ");
}

/** Zeit rechts an der Zeile: Uhrzeit heute/morgen, sonst „Fri, Dec 12“; ganztägig ohne Uhrzeit. */
export function homeItemTime(it: Pick<HomeItem, "group" | "atMs" | "allDay" | "kind">, nowMs: number, short = false): string {
  if (it.group === "needs" || it.group === "review" || it.group === "open") return "";
  const d = new Date(it.atMs);
  const clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (it.group === "running" || it.group === "queued") {
    const mins = Math.max(0, Math.round((nowMs - it.atMs) / 60_000));
    return mins < 1 ? "just now" : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h`;
  }
  const sameDay = dayStart(it.atMs) === dayStart(nowMs);
  if (it.group === "earlier") return dayText(it.atMs, "weekdayDay");
  if (it.group === "today" || it.group === "tomorrow" || (it.group === "finished" && sameDay)) return it.allDay ? "" : clock;
  const day = dayText(it.atMs, short && it.group === "week" ? "weekday" : short && it.group === "overdue" ? "day" : "weekdayDay");
  return it.allDay || it.group === "overdue" ? day : `${day} ${clock}`;
}
