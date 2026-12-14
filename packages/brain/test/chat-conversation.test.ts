// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Neue Chat-Ereignisse (14. 12. 2026, nach Odysseus): `answerVariants` und `compacted`, Anheften und Abzweigen im
// ChatStore. Nur additiv: alte Transkripte lesen sich wie vorher, neue Felder fehlen dort einfach.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { ChatStore, foldTranscript, historyFromEvents, parseChatEvents, type StoredChatEvent } from "../src/index.js";

const turn = (q: string, a: string): StoredChatEvent[] => [
  { type: "userMessage", text: q },
  { type: "text", text: a },
  { type: "result", text: a, isError: false },
];

describe("Chat-Ereignisse für Fassungen und /compact", () => {
  it("answerVariants hängt am Turn, kaputte Einträge fallen weg, Unbekanntes bleibt", () => {
    const raw = [
      { type: "userMessage", text: "q" },
      { type: "answerVariants", variants: [{ text: "old", label: "shorter", extra: 1 }], label: "again" },
      { type: "answerVariants", variants: "nope" },
      { type: "text", text: "new" },
      { type: "result", text: "new", isError: false },
    ];
    const events = parseChatEvents(raw);
    expect(events).toHaveLength(4);
    const item = foldTranscript(events).items[1];
    expect(item?.kind === "assistant" && item.turn.variants).toEqual([{ text: "old", label: "shorter" }]);
    expect(item?.kind === "assistant" && item.turn.variantLabel).toBe("again");
    expect(item?.kind === "assistant" && item.turn.text).toBe("new");
    expect(historyFromEvents(events).map((m) => m.content), "Varianten gehen nicht ins Modell").toEqual(["q", "new"]);
  });

  it("compacted: eigener Eintrag im Verlauf; das Modell sieht ab dort nur die Zusammenfassung", () => {
    const events: StoredChatEvent[] = [...turn("a", "A"), ...turn("b", "B"), { type: "compacted", summary: "S", turns: 2 }, ...turn("c", "C")];
    const t = foldTranscript(events);
    expect(t.items.map((i) => i.kind)).toEqual(["user", "assistant", "user", "assistant", "assistant", "user", "assistant"]);
    const marker = t.items[4];
    expect(marker?.kind === "assistant" && marker.turn.compacted).toEqual({ summary: "S", turns: 2 });
    const h = historyFromEvents(events);
    expect(h).toHaveLength(4);
    expect(h[0]?.content).toMatch(/2 earlier turns were compacted/);
    expect(h.slice(2).map((m) => m.content)).toEqual(["c", "C"]);
  });
});

describe("ChatStore: Anheften und Abzweigen", () => {
  it("pinned und forkedFrom sind optional und ändern nur ihr Feld", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const chats = new ChatStore(store);
    const a = chats.create();
    chats.save(a.id, 0, [...turn("one", "1"), ...turn("two", "2")]);
    expect(chats.get(a.id)?.pinned).toBeUndefined();
    chats.setPinned(a.id, true);
    expect(chats.get(a.id)?.pinned).toBe(true);
    expect(chats.get(a.id)?.events, "Anheften lässt das Transkript stehen").toBe(6);
    const f = chats.fork(a.id, 3);
    expect(f.forkedFrom).toBe(a.id);
    expect(f.title).toBe("one (fork)");
    expect(chats.load(f.id).map((e) => e.type)).toEqual(["userMessage", "text", "result"]);
    expect(chats.load(a.id)).toHaveLength(6);
    chats.setPinned(a.id, false);
    expect(chats.get(a.id)?.pinned).toBeUndefined();
  });
});
