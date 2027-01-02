// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Scheitert die Seitensuche hinter „@“, weiß niemand, ob es die Seite schon gibt: kein „New page“, und der Fehler ist
// zu erkennen. Die nächste Suche geht wieder.
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { findMentions, mentionAnswer, type MentionItem } from "../src/blocks/mentions.js";
import type { PageDirectory } from "../src/ui/env.js";

it("bietet „New page“ nur an, wenn die Seitensuche geantwortet hat", async () => {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
  const pageID = createPage(store, { title: "Here" });
  let offline = true;
  const pages: PageDirectory = { get: () => undefined, subscribe: () => () => undefined, search: async () => { if (offline) throw new Error("Part of Based couldn't load."); return []; } };
  const ask = (query: string) => findMentions(store, pageID, query, { pages, mayCreate: true });

  const broken = await ask("tomorrow");
  expect(broken.failed).toBe(true);
  expect(broken.items.map((i) => i.kind)).toEqual(["date"]); // was ohne Suche geht, bleibt
  offline = false;
  const fine = await ask("tomorrow");
  expect(fine.failed).toBe(false);
  expect(fine.items.at(-1)).toEqual({ kind: "new", title: "tomorrow" });
});

const pageHit = (id: string): MentionItem => ({ kind: "page", ref: { id, title: id } as never });
const thing = (link: string): MentionItem => ({ kind: "object", ref: { link, title: link, noun: "Person" } as never });
const day = (label: string, remind = false): MentionItem => ({ kind: "date", label, date: new Date(), remind });

it("„Retry“ behält den inzwischen gewählten Treffer, wo immer er in der neuen Antwort steht", () => {
  const before = [thing("based://person/a"), day("Tomorrow"), day("Tomorrow", true)];
  const after = [pageHit("p1"), pageHit("p2"), ...[thing("based://person/a"), day("Tomorrow"), day("Tomorrow", true)], { kind: "new", title: "tom" } as const];
  for (const [index, want] of [[0, 2], [1, 3], [2, 4]] as const) expect(mentionAnswer({ items: before, index, fails: 1 }, { items: after, failed: false }, true).index).toBe(want);
  // Stand „Retry“ selbst oder nichts davon zur Wahl, gilt der erste Treffer
  expect(mentionAnswer({ items: before, index: 3, fails: 1 }, { items: after, failed: false }, true).index).toBe(0);
  // Ohne „Retry“ beginnt jede Eingabe wieder oben
  expect(mentionAnswer({ items: before, index: 2, fails: 1 }, { items: after, failed: false }, false).index).toBe(0);
});

it("scheitert „Retry“ und der gewählte Treffer ist weg, bleibt „Retry“ gewählt und kein fremder Treffer", () => {
  const before = [thing("based://person/a"), thing("based://person/b"), day("Tomorrow")];
  const left = [thing("based://person/b"), day("Tomorrow")];
  const again = (index: number, items = left) => mentionAnswer({ items: before, index, fails: 1 }, { items, failed: true }, true).index;
  expect(again(0)).toBe(2);
  expect(again(1)).toBe(0);
  expect(again(2)).toBe(1);
  expect(again(3)).toBe(2);
  expect(again(0, [])).toBe(0);
});
