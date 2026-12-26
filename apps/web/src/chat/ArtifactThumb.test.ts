// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { hasStillView } from "./ArtifactThumb.js";
import { keepStill, parseStill, stillOf } from "./stills.js";

describe("Standbild eines Ergebnisses", () => {
  it("gibt es nur, wenn ohne Skript etwas zu sehen ist", () => {
    expect(hasStillView("<h1>Garden budget for the spring season</h1>")).toBe(true);
    expect(hasStillView("<table><tr><td>1</td></tr></table>")).toBe(true);
    // Ein Skript zeichnet mit: ohne es fehlten Überschrift und Grafik.
    expect(hasStillView("<h1 id=t></h1><p>Pick a cloud to look inside, or drag it around.</p><canvas></canvas><script>t.textContent = 'Seeds'</script>")).toBe(false);
    expect(hasStillView("<title>A long enough title for this page</title><div id=app></div><script>document.body.innerHTML = '<table></table>'</script>")).toBe(false);
    expect(hasStillView("<style>body { background: white; color: black }</style>")).toBe(false);
  });
});

describe("Bild aus der geöffneten Vorschau", () => {
  it("nimmt nur an, was wie ein Bild aussieht", () => {
    expect(parseStill({ based: "still", ticket: "t", html: "<p>a</p>", width: 640, height: 480, more: 1 }, "t")).toEqual({ html: "<p>a</p>", width: 640, height: 480 });
    expect(parseStill({ based: "still", ticket: "old", html: "<p>a</p>", width: 640, height: 480 }, "t"), "Bild der vorigen Fassung").toBeUndefined();
    for (const bad of [null, "still", { based: "still", ticket: "t", html: 1, width: 640, height: 480 }, { based: "still", ticket: "t", html: "<p>", width: 1, height: 480 }, { based: "still", ticket: "t", html: "<p>", width: 640, height: Infinity }, { based: "still", ticket: "t", html: "x".repeat(4_000_001), width: 640, height: 480 }]) expect(parseStill(bad, "t")).toBeUndefined();
  });
  it("behält nur die letzten", () => {
    for (let i = 0; i < 14; i++) keepStill("s" + i, { html: "<p>", width: 100, height: 100 });
    expect(stillOf("s0")).toBeUndefined();
    expect(stillOf("s13")).toBeDefined();
  });
});
