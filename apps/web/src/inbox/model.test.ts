// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { InboxRow } from "@based/brain";
import { describe, expect, it } from "vitest";
import { forYouKey, inboxCircle, inboxKey, inboxLines, inboxText, moveSelection, refreshWaitLabel, selectionAfterDone, targetLabel, targetRoute } from "./model.js";

const NOW = new Date(2026, 11, 11, 15, 0).getTime();
const row = (key: string, agoMs: number): InboxRow => {
  const head = { id: key, kind: "runFinished", category: "agents" as const, unseen: true, atMs: NOW - agoMs, title: "Main agent finished" };
  return { key, head, items: [head], ids: [key], unseen: true, atMs: head.atMs, category: "agents" };
};

describe("Liste der Benachrichtigungen", () => {
  it("Überschrift je Datums-Gruppe, einmal", () => {
    const lines = inboxLines([row("a", 60_000), row("b", 120_000), row("c", 5 * 3_600_000), row("d", 30 * 3_600_000)], NOW);
    expect(lines.map((l) => (l.kind === "divider" ? l.label : l.row.key))).toEqual(["Last hour", "a", "b", "Earlier today", "c", "Yesterday", "d"]);
  });

  it("Ziele", () => {
    expect(targetRoute({ type: "run", id: "r" })).toEqual({ name: "agent", id: "r" });
    expect(targetRoute({ type: "row", id: "x", databaseID: "d" })).toEqual({ name: "page", id: "x" });
    expect(targetRoute({ type: "page", id: "p", blockID: "b" })).toEqual({ name: "page", id: "p", block: "b" });
    expect(targetRoute({ type: "event", id: "e" })).toEqual({ name: "calendar", event: "e" });
    expect(targetRoute({ type: "task", id: "t" })).toEqual({ name: "tasks", request: "t" });
    expect(targetRoute({ type: "routine", id: "s" })).toEqual({ name: "team", tab: "routines", item: "s" });
    expect(targetRoute({ type: "conversation", id: "main" })).toEqual({ name: "chat", id: "main" });
    expect(targetRoute({ type: "future", id: "?" })).toBeUndefined();
    expect(targetRoute(undefined)).toBeUndefined();
    expect(targetLabel({ type: "task", id: "t" })).toBe("Open task");
    expect(targetLabel(undefined)).toBe("Open");
  });

  it("Tasten", () => {
    expect(inboxKey({ key: "j" })).toEqual({ do: "move", by: 1 });
    expect(inboxKey({ key: "ArrowUp" })).toEqual({ do: "move", by: -1 });
    expect(inboxKey({ key: "e" })).toEqual({ do: "done" });
    expect(inboxKey({ key: "z" })).toEqual({ do: "undo" });
    // ⌘Z gehört der ganzen App (shell/pageUndo.ts)
    expect(inboxKey({ key: "z", metaKey: true })).toBeUndefined();
    expect(inboxKey({ key: "z", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(inboxKey({ key: "e", metaKey: true })).toBeUndefined();
    expect(inboxKey({ key: "2" })).toEqual({ do: "view", view: "needsYou" });
    expect(inboxKey({ key: "Enter", altKey: true })).toEqual({ do: "open", beside: true });
    expect(inboxKey({ key: "j", altKey: true })).toBeUndefined();
    expect(inboxKey({ key: "x" })).toBeUndefined();
  });

  it("Auswahl wandert und rückt nach „erledigt“ nach", () => {
    const keys = ["a", "b", "c"];
    expect(moveSelection(keys, undefined, 1)).toBe("a");
    expect(moveSelection(keys, undefined, -1)).toBe("c");
    expect(moveSelection(keys, "b", 1)).toBe("c");
    expect(moveSelection(keys, "c", 1)).toBe("c");
    expect(moveSelection([], "c", 1)).toBeUndefined();
    expect(selectionAfterDone(keys, "b")).toBe("c");
    expect(selectionAfterDone(keys, "c")).toBe("b");
    expect(selectionAfterDone(["a"], "a")).toBeUndefined();
  });

  it("Beschriftungen", () => {
    expect(refreshWaitLabel(41.2 * 60_000)).toBe("Suggestions refresh once an hour. Next in 42 min.");
  });

  it("For you: dieselben Tasten wie Notifications, dazu D, R und 1–4", () => {
    expect(forYouKey({ key: "j" })).toEqual({ do: "move", by: 1 });
    expect(forYouKey({ key: "k" })).toEqual({ do: "move", by: -1 });
    expect(forYouKey({ key: "e" })).toEqual({ do: "done" });
    expect(forYouKey({ key: "d" })).toEqual({ do: "dismiss" });
    expect(forYouKey({ key: "z" })).toEqual({ do: "undo" });
    expect(forYouKey({ key: "z", metaKey: true })).toBeUndefined();
    expect(forYouKey({ key: "3" })).toEqual({ do: "list", list: "suggestions" });
    expect(forYouKey({ key: "j", altKey: true })).toBeUndefined();
    expect(forYouKey({ key: "Enter" })).toBeUndefined();
  });
});

it("Eingang: oben worum es geht, darunter was passiert ist", () => {
  const run = (name: string, kind: string, body?: string) => inboxText({ title: `${name} ${kind === "runFailed" ? "could not finish" : "finished"}`, subject: "Draft the plan", kind, actor: { name }, ...(body ? { body } : {}) }).detail;
  expect(run("Main agent", "runFinished", "Three phases")).toBe("Three phases");
  expect(run("Main agent", "runFinished")).toBe("Main agent finished");
  expect(run("Writer", "runFinished", "Three phases")).toBe("Writer · Three phases");
  expect(run("Main agent", "runFailed", "The model did not answer.")).toBe("Failed · The model did not answer.");
  expect(run("Writer", "runFailed")).toBe("Writer failed");
  expect(inboxText({ title: "Lamp oil", kind: "capture", body: "Note · Inbox" })).toEqual({ title: "Lamp oil", detail: "Note" });
  expect(inboxText({ title: "Morning briefing finished", body: "3 meetings" })).toEqual({ title: "Morning briefing finished", detail: "3 meetings" });
  expect(inboxText({ title: "Writer needs your approval", subject: "Send the issue", body: "Wants to create page", kind: "needsYou", actor: { name: "Writer" } })).toEqual({ title: "Send the issue", detail: "Writer wants to create page" });
  expect(inboxText({ title: "Main agent needs your approval", subject: "Send the issue", body: "Wants to create page", kind: "needsYou", actor: { name: "Main agent" } }).detail).toBe("Wants to create page");
  expect(inboxText({ title: "Idea" })).toEqual({ title: "Idea" });
});

it("zeigt den Stand als Kreis, wo die Meldung einen hat, sonst Gesicht oder Icon", () => {
  expect(["needsYou", "taskQuestion", "runFailed", "routineFailed", "due", "runDone", undefined].map((k) => inboxCircle(k as Parameters<typeof inboxCircle>[0])))
    .toEqual(["needs", "needs", "failed", "failed", "open", undefined, undefined]);
});
