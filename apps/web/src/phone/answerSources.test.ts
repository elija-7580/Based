// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { answerSources } from "./answerSources.js";

it("nennt jedes Ding einmal, erst aus der Antwort, dann aus der Frage", () => {
  const answer = "Bis 31. März, siehe [Lease](based://page/p1) und noch einmal [here](based://page/p1). [Web](https://example.invalid) ![x](based://page/p9)";
  expect(answerSources(answer, "Wann?\n\nAbout: [Studio](based://person/c1)")).toEqual([
    { key: "pagep1", title: "Lease", type: "page", route: { name: "page", id: "p1" } }, { key: "personc1", title: "Studio", type: "person", route: { name: "customer", id: "c1" } },
  ]);
  expect(answerSources("Nichts verlinkt.")).toEqual([]);
});

it("nimmt keine Beispiele aus Code, auch nicht aus einem offenen Block, und verliert die Frage dabei nicht", () => {
  const answer = "So: `[a](based://page/p1)`\n```md\n[b](based://page/p2)\n```\n[Echt](based://page/p3)\n```\n[c](based://page/p4)";
  expect(answerSources(answer, "About: [Studio](based://person/c1)").map((s) => s.title)).toEqual(["Echt", "Studio"]);
});

it("liest Code wie die Anzeige daneben und nimmt auch eine bloße Adresse", () => {
  const answer = "````md\n```\n[a](based://page/p1)\n```\n[b](based://page/p2)\n````\nSee based://page/p3 and `based://page/p4`.";
  expect(answerSources(answer, "", (ref) => (ref.id === "p3" ? "Budget" : "?")).map((s) => [s.key, s.title])).toEqual([["pagep3", "Budget"]]);
});

it("zählt das Ziel eines Bilds, das selbst ein Link ist, einmal und mit dem Namen des Bilds (Astra R4-016)", () => {
  const answer = "[![Plan](https://example.org/a.png)](based://page/p1) [![](https://example.org/b_(1).png)](based://page/p2) ![x](based://page/p9)";
  expect(answerSources(answer, "", () => "Page").map((s) => [s.key, s.title])).toEqual([["pagep1", "Plan"], ["pagep2", "Page"]]);
});
