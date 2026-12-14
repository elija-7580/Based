// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { readableDiff, SELECTION_ACTIONS, WRITE_ACTIONS, wordDiff } from "../src/ui/ai.js";

describe("Ask AI: Vorher/Nachher (wordDiff)", () => {
  const join = (parts: ReturnType<typeof wordDiff>, keep: "removed" | "added") => parts.filter(([k]) => k === "same" || k === keep).map(([, s]) => s).join("");

  it("ergibt aus den Teilen wieder alt und neu", () => {
    const old = "This sentence is much longer than it needs to be.";
    const neu = "This sentence is short.";
    const d = wordDiff(old, neu);
    expect(join(d, "removed")).toBe(old);
    expect(join(d, "added")).toBe(neu);
    expect(d[0]).toEqual(["same", "This sentence is "]);
  });

  it("markiert nur das geänderte Wort", () => {
    expect(wordDiff("Ich gehe morgen.", "Ich gehe heute.")).toEqual([["same", "Ich gehe "], ["removed", "morgen."], ["added", "heute."]]);
    expect(wordDiff("same", "same")).toEqual([["same", "same"]]);
    expect(wordDiff("", "neu")).toEqual([["added", "neu"]]);
  });

  it("zeigt Umschreiben als alt und neu im Ganzen, Korrekturen als Wort-Diff", () => {
    expect(readableDiff("We went to Lisbon and it was really very nice.", "A lovely trip to Lisbon.")).toEqual([["removed", "We went to Lisbon and it was really very nice."], ["added", "A lovely trip to Lisbon."]]);
    expect(readableDiff("Ich gehe morgen nach Hause.", "Ich gehe heute nach Hause.")).toEqual(wordDiff("Ich gehe morgen nach Hause.", "Ich gehe heute nach Hause."));
  });

  it("bleibt bei großen Texten schnell", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(" ");
    const other = Array.from({ length: 3000 }, (_, i) => `x${i}`).join(" ");
    const d = wordDiff(big, other);
    expect(join(d, "removed")).toBe(big);
    expect(join(d, "added")).toBe(other);
  });

  it("Erklären und Zusammenfassen ersetzen nie die Auswahl", () => {
    expect(SELECTION_ACTIONS.filter((a) => a.kind === "answer").map((a) => a.label)).toEqual(["Summarize", "Explain"]);
    expect(WRITE_ACTIONS.every((a) => a.kind === "answer")).toBe(true);
  });
});
