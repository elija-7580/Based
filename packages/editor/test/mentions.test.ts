// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Scheitert die Seitensuche hinter „@“, weiß niemand, ob es die Seite schon gibt: kein „New page“, und der Fehler ist
// zu erkennen. Die nächste Suche geht wieder.
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { findMentions } from "../src/blocks/mentions.js";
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
