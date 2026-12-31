// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { homeListSummary, type HomeItem, type HomeList } from "@based/brain/home";
import { MAIL_REVIEW, questionKey, todayList } from "./today.js";

const now = 1_800_000_000_000;
const item = (key: string, group: HomeItem["group"], more: Partial<HomeItem> = {}): HomeItem => ({ key, kind: "approval", group, atMs: now, title: key, canDone: false, ...more });
const ask = item("ask", "needs"), late = item("late", "overdue", { kind: "due" }), idea = item("idea", "earlier", { kind: "notification", inboxIDs: ["n1"] });
const source: HomeList = { waiting: 2, items: [ask, late, idea], groups: [
  { id: "needs", label: "Needs you", items: [ask] }, { id: "overdue", label: "Overdue", items: [late] }, { id: "earlier", label: "Earlier", items: [idea] },
] };
const notes = [{ id: "n1", data: { captureIdea: { status: "queued" } } }] as unknown as Parameters<typeof todayList>[1];

test("Ideen und Mail stehen unter „To review“, „Needs you“ zählt nur Freigaben und Fragen", () => {
  const list = todayList(source, notes, 2, new Map(), now);
  expect(list.groups.map((g) => [g.id, g.items.map((i) => i.key)])).toEqual([["needs", ["ask"]], ["review", [MAIL_REVIEW, "idea"]], ["overdue", ["late"]]]);
  expect(list.waiting).toBe(2);
  expect(homeListSummary(list)).toBe("1 needs you · 2 to review · 1 overdue · 4 in your list");
});

test("ohne Freigabe gibt es kein „Needs you“", () => {
  const list = todayList({ ...source, items: [idea], groups: [source.groups[2]!] }, notes, 0, new Map(), now);
  expect(list.groups.map((g) => g.id)).toEqual(["review"]);
  expect(list.waiting).toBe(0);
});

test("dismissal and snooze cover one question only, never an approval", () => {
  const q = { ...ask, kind: "question", needs: { kind: "task", id: "q", taskID: "t", card: { phase: "question", question: { text: "Which file?", options: [] } } } } as unknown as HomeItem;
  // Home rebuilds a pending row with the current clock on every tick.
  expect(questionKey({ ...q, atMs: now + 15000 })).toBe(questionKey(q));
  const next = structuredClone(q);
  if (next.needs?.kind !== "task" || !next.needs.card.question) throw new Error("Missing question");
  next.needs.card.question.text = "Which project?";
  const list = { ...source, groups: [{ ...source.groups[0]!, items: [ask, q, next] }] };
  const key = questionKey(q)!;
  expect(key).not.toContain("Which file");
  expect(todayList(list, undefined, 0, new Map(), now, new Set([key])).items).toEqual([ask, next]);
  const later = new Map([[key, now + 1]]);
  expect(todayList(list, undefined, 0, later, now).waiting).toBe(2);
  expect(todayList(list, undefined, 0, later, now + 1).waiting).toBe(3);
});
