// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereiche „Notifications“ und „For you“: was die Oberfläche rechnet – rein, ohne DOM. Die Liste mit Datums-Gruppen,
// wohin eine Zeile führt, welche Taste was tut, und die Auswahl nach „erledigt“. Die Daten selbst kommen aus
// @based/brain (inbox/).
import { dateText } from "@based/core";
import { dateBucket, type InboxCategory, type InboxRow, type NotificationTarget, type SuggestionAbout, type SuggestionData } from "@based/brain";
import type { CircleState } from "@based/ui";
import type { IconName } from "../icons.js";
import type { Route } from "../shell/router.js";

export type InboxLine = { kind: "divider"; label: string } | { kind: "row"; row: InboxRow };

/** Zeilen mit Überschriften je Datums-Gruppe (Last hour, Earlier today, Yesterday, …). */
export function inboxLines(rows: readonly InboxRow[], nowMs: number): InboxLine[] {
  const out: InboxLine[] = [];
  let last = "";
  for (const row of rows) {
    const label = dateBucket(row.atMs, nowMs);
    if (label !== last) out.push({ kind: "divider", label });
    last = label;
    out.push({ kind: "row", row });
  }
  return out;
}

/** Wohin ein Klick auf „Open“ führt. Unbekannte Ziele (neuere App) haben keins. */
export function targetRoute(t: NotificationTarget | SuggestionAbout | undefined): Route | undefined {
  switch (t?.type) {
    case "run": return { name: "agent", id: t.id };
    // Ein Auftrag an den Hauptagenten (nicht eine Zeile im Tracker): er steht unter Tasks → Requests.
    case "task": return { name: "tasks", request: t.id };
    case "row": case "page": return { name: "page", id: t.id, ...("blockID" in t && t.blockID ? { block: t.blockID } : {}) };
    case "event": return { name: "calendar", event: t.id };
    case "conversation": return { name: "chat", id: t.id };
    case "routine": return { name: "team", tab: "routines", item: t.id };
    default: return undefined;
  }
}

/** Beschriftung des Knopfs dazu. */
export function targetLabel(t: NotificationTarget | SuggestionAbout | undefined): string {
  switch (t?.type) {
    case "run": return "Open run";
    case "task": return "Open task";
    case "row": return "Open page";
    case "page": return "Open page";
    case "event": return "Open calendar";
    case "conversation": return "Open chat";
    case "routine": return "Open routines";
    default: return "Open";
  }
}

export function categoryIcon(c: InboxCategory): IconName {
  switch (c) {
    case "captures": return "inbox";
    case "approvals": return "perm";
    case "routines": return "history";
    case "tasks": return "tasks";
    case "calendar": return "calendar";
    case "comments": return "comments";
    default: return "agent";
  }
}

/** Kreis vor einer Zeile, wo der Stand mehr sagt als das Gesicht: wartet auf dich, gescheitert, noch offen (elements.md v13, Punkt 3). */
export function inboxCircle(kind: string): CircleState | undefined {
  switch (kind) {
    case "needsYou": case "taskQuestion": return "needs";
    case "runFailed": case "routineFailed": return "failed";
    case "due": return "open";
    default: return undefined;
  }
}

export function suggestionIcon(d: SuggestionData): IconName {
  if (d.status === "done") return "check";
  if (d.kind === "routine") return "history";
  if (d.kind === "prompt") return "agent";
  switch (d.about?.[0]?.type) {
    case "row": return "tasks";
    case "event": return "calendar";
    case "task": case "run": return "perm";
    default: return "page";
  }
}

/** Ansichten des Eingangs, am Rechner und am Handy dieselben (22. 12. 2026, Vorbild Linear). */
export type InboxView = "forYou" | "all" | "needsYou" | "ideas" | "suggestions";

export type InboxKey =
  | { do: "move"; by: 1 | -1 }
  /** `beside`: mit ⌥ – öffnet in der geteilten Ansicht (wie in jeder Liste, shell/listKeys.ts). */
  | { do: "open"; beside?: boolean }
  | { do: "done" }
  | { do: "undo" }
  | { do: "expand"; open: boolean }
  | { do: "view"; view: InboxView }
  | { do: "clearSelection" };

/** Tasten der Liste (wie Macro): j/k und Pfeile wandern, Enter öffnet, e erledigt, z nimmt zurück (⌘Z überall: shell/pageUndo.ts), l/→ und h/← klappen einen Stapel, 0–4 schalten For you/All/Needs you/Ideas/Suggestions. */
export function inboxKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }): InboxKey | undefined {
  if (e.altKey) return e.key === "Enter" && !e.metaKey && !e.ctrlKey ? { do: "open", beside: true } : undefined;
  if (e.metaKey || e.ctrlKey) return undefined;
  switch (e.key) {
    case "j": case "ArrowDown": return { do: "move", by: 1 };
    case "k": case "ArrowUp": return { do: "move", by: -1 };
    case "Enter": return { do: "open" };
    case "e": return { do: "done" };
    case "z": return { do: "undo" };
    case "l": case "ArrowRight": return { do: "expand", open: true };
    case "h": case "ArrowLeft": return { do: "expand", open: false };
    case "0": return { do: "view", view: "forYou" };
    case "1": return { do: "view", view: "all" };
    case "2": return { do: "view", view: "needsYou" };
    case "3": return { do: "view", view: "ideas" };
    // Codex-Review F21: Vorschläge im Eingang
    case "4": return { do: "view", view: "suggestions" };
    case "Escape": return { do: "clearSelection" };
    default: return undefined;
  }
}

export type ForYouKey = { do: "move"; by: 1 | -1 } | { do: "done" } | { do: "dismiss" } | { do: "undo" } | { do: "refresh" } | { do: "leave" } | { do: "list"; list: "today" | "toDo" | "suggestions" | "done" };

/** Tasten in „For you“ – dieselben wie in Notifications, dazu D = verwerfen (X bleibt der Mehrfachauswahl vorbehalten), R = auffrischen, 1–4 = Listen. ↵ gehört der Zeile. */
export function forYouKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }): ForYouKey | undefined {
  if (e.altKey) return undefined;
  if (e.metaKey || e.ctrlKey) return undefined;
  switch (e.key) {
    case "j": case "ArrowDown": return { do: "move", by: 1 };
    case "k": case "ArrowUp": return { do: "move", by: -1 };
    case "e": return { do: "done" };
    case "d": return { do: "dismiss" };
    case "z": return { do: "undo" };
    case "r": return { do: "refresh" };
    case "1": return { do: "list", list: "today" };
    case "2": return { do: "list", list: "toDo" };
    case "3": return { do: "list", list: "suggestions" };
    case "4": return { do: "list", list: "done" };
    case "Escape": return { do: "leave" };
    default: return undefined;
  }
}

/** Nächste Auswahl beim Wandern: ohne Auswahl die erste bzw. letzte Zeile; am Rand bleibt sie stehen. */
export function moveSelection(keys: readonly string[], current: string | undefined, by: 1 | -1): string | undefined {
  if (!keys.length) return undefined;
  const i = current === undefined ? -1 : keys.indexOf(current);
  if (i < 0) return by > 0 ? keys[0] : keys[keys.length - 1];
  return keys[Math.max(0, Math.min(keys.length - 1, i + by))];
}

/** Auswahl, nachdem die Zeile `gone` erledigt wurde: die nächste darunter, sonst die darüber. */
export function selectionAfterDone(keys: readonly string[], gone: string): string | undefined {
  const i = keys.indexOf(gone);
  if (i < 0) return undefined;
  return keys[i + 1] ?? keys[i - 1];
}

/** Zwei Zeilen je Eintrag: oben worum es geht, darunter was passiert ist („Main agent finished · Three phases …“). */
export function inboxText(h: { title: string; subject?: string; body?: string; kind?: string; actor?: { name: string } }): { title: string; detail?: string } {
  // „Writer wants to create a page“ statt „Writer needs your approval · Wants to create a page“
  if (h.kind === "needsYou" && h.subject && h.actor && h.body?.startsWith("Wants to ")) return { title: h.subject, detail: `${h.actor.name} w${h.body.slice(1)}` };
  const detail = [h.subject ? h.title : undefined, h.body].filter(Boolean).join(" · ");
  return { title: h.subject ?? h.title, ...(detail ? { detail } : {}) };
}

/** „3 unread“, „All read“, „No notifications“ – die Zahl neben dem Titel. */
export function inboxCountLabel(total: number, unread: number): string {
  if (total === 0) return "No notifications";
  return unread === 0 ? "All read" : `${unread} unread`;
}

/** „Thursday 11 December“, wenn nichts wartet mit dem Zusatz dahinter. */
export function forYouDateLine(nowMs: number, waiting: number): string {
  const date = dateText(nowMs, { weekday: "long", day: "numeric", month: "long" });
  return waiting === 0 ? `${date} · Nothing needs you right now` : date;
}

/** „in 42 min“ – wann „Refresh“ wieder geht. */
export function refreshWaitLabel(waitMs: number): string {
  return `Suggestions can be refreshed once an hour. Next in ${Math.max(1, Math.ceil(waitMs / 60_000))} min.`;
}
