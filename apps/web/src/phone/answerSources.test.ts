// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { answerSources } from "./answerSources.js";

it("nennt jedes Ding einmal, erst aus der Antwort, dann aus der Frage", () => {
  const answer = "Bis 31. März, siehe [Lease](based://page/p1) und noch einmal [here](based://page/p1). [Web](https://example.invalid) ![x](based://page/p9)";
  expect(answerSources(answer, "Wann?\n\nAbout: [Studio](based://person/c1)")).toEqual([
    { title: "Lease", type: "page", route: { name: "page", id: "p1" } }, { title: "Studio", type: "person", route: { name: "customer", id: "c1" } },
  ]);
  expect(answerSources("Nichts verlinkt.")).toEqual([]);
});
