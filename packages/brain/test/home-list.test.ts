// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite als eine Liste (home/list.ts): Gruppen nach Zeit, Reihenfolge, „e“, j/k.
import { describe, expect, it } from "vitest";
import { dueKey, homeItemTime, homeList, homeListSummary, moveSelection, selectionAfterDone, type ArcCard, type DueItem, type NeedsYou, type RingCard } from "../src/home/index.js";

const NOW = new Date(2026, 11, 11, 10, 0).getTime();
const at = (dayOffset: number, h = 0, m = 0) => new Date(2026, 11, 11 + dayOffset, h, m).getTime();
const due = (rowID: string, dueMs: number, allDay = true): DueItem => ({ rowID, title: rowID, databaseID: "db", databaseTitle: "Tasks", dueMs, allDay });
const ev = (id: string, startMs: number, endMs: number, allDay = false) => ({ id, title: id, startMs, endMs, allDay, calendar: "Work" });

describe("homeList", () => {
  it("gruppiert Fälliges nach Tag und lässt weg, was später als sieben Tage kommt", () => {
    const l = homeList({ nowMs: NOW, due: [due("late", at(-3)), due("today", at(0)), due("timed", at(0, 15), false), due("tomorrow", at(1)), due("week", at(4)), due("far", at(7))] });
    expect(l.groups.map((g) => [g.id, g.items.map((i) => i.title)])).toEqual([
      ["overdue", ["late"]], ["today", ["today", "timed"]], ["tomorrow", ["tomorrow"]], ["week", ["week"]],
    ]);
    expect(l.waiting).toBe(1);
    expect(homeListSummary(l)).toBe("1 overdue · 5 in your list");
  });

  it("stellt, was auf den Nutzer wartet, an den Anfang und Fertiges ans Ende (neueste zuerst, nur 24 h)", () => {
    const needsYou: NeedsYou[] = [{ kind: "approval", id: "approval:r1:c1", runID: "r1", callID: "c1", title: "Research", tool: "create_page" }];
    const running: RingCard[] = [{ id: "run:r2", runID: "r2", title: "Summarise", kind: "subagent", status: "running", startedMs: NOW - 5 * 60_000, costEUR: 0 }];
    const done: ArcCard[] = [
      { id: "task:a", kind: "task", title: "Old", atMs: NOW - 30 * 3_600_000, state: "done" },
      { id: "g", kind: "group", title: "Project", atMs: NOW - 1000, state: "done", items: [
        { id: "task:b", kind: "task", title: "B", atMs: NOW - 2000, state: "done", pageID: "p1" },
        { id: "run:c", kind: "run", title: "C", atMs: NOW - 1000, state: "failed", runID: "c" },
      ] },
    ];
    const l = homeList({ nowMs: NOW, model: { needsYou, running, done }, due: [due("today", at(0))] });
    expect(l.groups.map((g) => g.id)).toEqual(["needs", "running", "today", "finished"]);
    expect(l.groups[0]!.items[0]).toMatchObject({ kind: "approval", context: "Wants to create a page", canDone: false, agent: true });
    expect(l.groups[3]!.items.map((i) => i.title)).toEqual(["C", "B"]);
    expect(l.groups[3]!.items[0]!.context).toBe("Failed");
    expect(l.items.map((i) => i.key)).toEqual(["approval:r1:c1", "running:r2", dueKey(due("today", at(0))), "finished:run:c", "finished:task:b"]);
  });

  it("zeigt laufende und kommende Termine, keine vergangenen; ganztägig steht vor der Uhrzeit", () => {
    const l = homeList({ nowMs: NOW, events: [ev("past", at(0, 8), at(0, 9)), ev("now", at(0, 9, 30), at(0, 10, 30)), ev("allday", at(0), at(1), true), ev("next", at(1, 9), at(1, 10)), ev("far", at(9, 9), at(9, 10))] });
    expect(l.groups.map((g) => [g.id, g.items.map((i) => i.title)])).toEqual([["today", ["allday", "now"]], ["tomorrow", ["next"]]]);
    expect(l.groups[0]!.items[1]!.context).toBe("Work");
  });

  it("nimmt Erledigtes heraus; ein verschobenes Datum ist ein neuer Eintrag", () => {
    const d = due("row", at(0));
    expect(homeList({ nowMs: NOW, due: [d], hidden: new Set([dueKey(d)]) }).items).toHaveLength(0);
    expect(homeList({ nowMs: NOW, due: [{ ...d, dueMs: at(1) }], hidden: new Set([dueKey(d)]) }).items).toHaveLength(1);
    expect(homeListSummary(homeList({ nowMs: NOW }))).toBe("You are all caught up");
  });

  it("nimmt Einträge anderer Quellen auf (Benachrichtigungen) und zeigt jeden Schlüssel einmal", () => {
    const extra = { key: "n1", kind: "notification" as const, group: "today" as const, title: "Mentioned you", atMs: at(0, 9), canDone: true };
    expect(homeList({ nowMs: NOW, extra: [extra, extra] }).items.map((i) => i.key)).toEqual(["n1"]);
  });
});

describe("Benachrichtigungen aus dem Eingang", () => {
  const entry = (id: string, atMs: number, target?: { type: string; id: string }, unseen = true) => ({ id, kind: "ping", category: "updates" as never, unseen, atMs, title: "Researcher finished", subject: "Launch plan", ...(target ? { target } : {}) });
  const inboxRow = (key: string, atMs: number, target?: { type: string; id: string }, unseen = true) => {
    const head = entry(key + "-n", atMs, target, unseen);
    return { key, head, items: [head], ids: [head.id], unseen, atMs, category: "updates" as never };
  };
  it("hängen sich an den Eintrag mit demselben Ziel, statt doppelt zu stehen", () => {
    const d = due("row1", at(0));
    const l = homeList({ nowMs: NOW, due: [d], events: [ev("e1", at(0, 12), at(0, 13))], inbox: [inboxRow("row:row1", at(0, 8), { type: "row", id: "row1" }), inboxRow("event:e1", at(0, 9), { type: "event", id: "e1" }, false)] });
    expect(l.items.map((i) => [i.kind, i.inboxIDs, !!i.unseen])).toEqual([["due", ["row:row1-n"], true], ["event", ["event:e1-n"], false]]);
  });
  it("stehen sonst als eigener Eintrag: heute unter Today, Älteres unter Earlier (neueste zuerst)", () => {
    const l = homeList({ nowMs: NOW, inbox: [inboxRow("a", at(0, 9), { type: "page", id: "p1" }), inboxRow("b", at(-2, 9), { type: "run", id: "r9" }), inboxRow("c", at(-1, 9))] });
    expect(l.groups.map((g) => [g.id, g.items.map((i) => i.key)])).toEqual([["today", ["inbox:a"]], ["earlier", ["inbox:c", "inbox:b"]]]);
    expect(l.items[0]).toMatchObject({ kind: "notification", title: "Launch plan", context: "Researcher finished", pageID: "p1", canDone: true, unseen: true });
    expect(l.items[2]!.runID).toBe("r9");
    expect(homeItemTime(l.items[1]!, NOW)).toBe("Thu, Dec 10");
  });
  it("ein lokal weggelegter Eintrag holt seine Benachrichtigung nicht als eigene Zeile zurück", () => {
    const e = ev("e1", at(0, 12), at(0, 13));
    expect(homeList({ nowMs: NOW, events: [e], inbox: [inboxRow("event:e1", at(0, 9), { type: "event", id: "e1" })], hidden: new Set([`event:e1:${e.startMs}`]) }).items).toEqual([]);
  });
  it("der Auftrag am Composer meldet sich erst, wenn seine Karte gelandet ist", () => {
    const inbox = [inboxRow("task:t1", at(0, 9), { type: "task", id: "t1" }), inboxRow("run:r1", at(0, 9), { type: "run", id: "r1" }), inboxRow("x", at(0, 8))];
    expect(homeList({ nowMs: NOW, inbox, held: new Set(["task:t1", "run:r1"]) }).items.map((i) => i.key)).toEqual(["inbox:x"]);
    expect(homeList({ nowMs: NOW, inbox }).items).toHaveLength(3);
  });
});

describe("Auswahl", () => {
  const items = [{ key: "a" }, { key: "b" }, { key: "c" }];
  it("j/k: ohne Auswahl der erste bzw. letzte, an den Enden bleibt sie stehen", () => {
    expect(moveSelection(items, undefined, 1)).toBe("a");
    expect(moveSelection(items, undefined, -1)).toBe("c");
    expect(moveSelection(items, "a", 1)).toBe("b");
    expect(moveSelection(items, "c", 1)).toBe("c");
    expect(moveSelection(items, "a", -1)).toBe("a");
    expect(moveSelection(items, "gone", 1)).toBe("a");
    expect(moveSelection([], undefined, 1)).toBeUndefined();
  });
  it("nach „e“ rückt der nächste nach, am Ende der davor", () => {
    expect(selectionAfterDone(items, "b")).toBe("c");
    expect(selectionAfterDone(items, "c")).toBe("b");
    expect(selectionAfterDone([{ key: "a" }], "a")).toBeUndefined();
  });
});

describe("Idee auf Home", () => {
  it("heißt wie ihre Seite, auch nach dem Umbenennen; andere Meldungen behalten ihren Satz", () => {
    const row = (kind: string) => {
      const head = { id: kind, v: 1, kind, state: "seen", at: 0, key: kind, title: "Lamp made of driftwood", target: { type: "page", id: "p1" } } as never;
      return { key: kind, head, items: [head], ids: [kind], unseen: false, atMs: at(0, 9), category: "updates" as never };
    };
    const titles = (pageTitle?: (id: string) => string | undefined) => homeList({ nowMs: NOW, inbox: [row("capture"), row("comment")], ...(pageTitle ? { pageTitle } : {}) }).items.map((i) => i.title);
    expect(titles((id) => (id === "p1" ? "Driftwood lamp" : undefined))).toEqual(["Driftwood lamp", "Lamp made of driftwood"]);
    // Seite noch ohne Titel oder unbekannt: der Text der Aufnahme
    expect(titles(() => " ")[0]).toBe("Lamp made of driftwood");
    expect(titles()[0]).toBe("Lamp made of driftwood");
  });
});

describe("homeItemTime", () => {
  it("Uhrzeit heute, Datum bei Überfälligem, Dauer bei Laufendem", () => {
    expect(homeItemTime({ group: "today", atMs: at(0, 15, 5), kind: "due" }, NOW)).toBe("15:05");
    expect(homeItemTime({ group: "today", atMs: at(0), allDay: true, kind: "due" }, NOW)).toBe("");
    expect(homeItemTime({ group: "overdue", atMs: at(-3), allDay: true, kind: "due" }, NOW)).toBe("Tue, Dec 8");
    expect(homeItemTime({ group: "week", atMs: at(4, 9), kind: "event" }, NOW)).toBe("Tue, Dec 15 09:00");
    // Agenda auf Home: in den nächsten Tagen reicht der Wochentag, Überfälliges behält sein Datum
    expect(homeItemTime({ group: "week", atMs: at(4, 9), kind: "event" }, NOW, true)).toBe("Tue 09:00");
    expect(homeItemTime({ group: "week", atMs: at(4), allDay: true, kind: "due" }, NOW, true)).toBe("Tue");
    expect(homeItemTime({ group: "overdue", atMs: at(-3), allDay: true, kind: "due" }, NOW, true)).toBe("Dec 8");
    expect(homeItemTime({ group: "running", atMs: NOW - 5 * 60_000, kind: "running" }, NOW)).toBe("5 min");
    expect(homeItemTime({ group: "needs", atMs: NOW, kind: "approval" }, NOW)).toBe("");
  });
});
