// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Das Budget (scripts/bundle-budget.mjs) zählt alles, was ein Startskript fest importiert, egal wie der Teil heißt.
import { expect, it } from "vitest";
import { withEagerChunks } from "../../scripts/eager-chunks.mjs";

it("fest importierte Teile zählen einmal mit, auch über Umwege; nachgeladene nicht", () => {
  const files: Record<string, string> = {
    "store.worker-a.js": 'import"./store.worker-b.js";',
    "store.worker-b.js": 'import{x as y}from"./search-c.js";const f=()=>import("./features-d.js");export{y}from"./ids-e.js";',
    "search-c.js": 'import "./ids-e.js";',
    "ids-e.js": "",
    "features-d.js": 'import"./ids-e.js";',
  };
  expect(withEagerChunks(["store.worker-a.js", "store.worker-b.js"], (f) => files[f]!).sort())
    .toEqual(["ids-e.js", "search-c.js", "store.worker-a.js", "store.worker-b.js"]);
});
