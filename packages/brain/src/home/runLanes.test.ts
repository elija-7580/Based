// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { StoredChatEvent } from "../events.js";
import { runLanes } from "./runLanes.js";

const T = 1_000_000;
const ev = (e: Record<string, unknown>) => e as StoredChatEvent;

describe("Lauf als Zeitachse", () => {
  const events = [
    ev({ type: "userMessage", text: "Go", at: T }),
    ev({ type: "toolUse", id: "1", name: "search_pages", input: { query: "launch" }, at: T + 2000 }),
    ev({ type: "toolResult", id: "1", output: "3 pages", isError: false, at: T + 5000 }),
    ev({ type: "toolUse", id: "2", name: "create_page", input: { title: "Launch post" }, at: T + 6000 }),
    ev({ type: "toolResult", id: "2", output: "denied", isError: true, at: T + 6500 }),
    ev({ type: "text", text: "Done, see the page.", at: T + 9000 }),
  ];

  it("Bahnen Modell und Werkzeuge auf echter Uhr, Schritte mit Dauer", () => {
    const l = runLanes(events, { startMs: T, endMs: T + 9000, nowMs: T + 20_000 });
    expect(l.timed).toBe(true);
    expect(l.bars.map((b) => [b.lane, b.startMs - T, b.endMs - T, b.ok])).toEqual([
      ["model", 0, 2000, undefined], ["tool", 2000, 5000, true], ["model", 5000, 6000, undefined], ["tool", 6000, 6500, false], ["model", 6500, 9000, undefined],
    ]);
    expect(l.steps.map((s) => [s.label, s.detail, s.durationMs, s.ok])).toEqual([
      ["search pages", "launch", 3000, true], ["create page", "Launch post", 500, false], ["Wrote", "Done, see the page.", 2500, undefined],
    ]);
    expect(l.totals).toEqual({ modelMs: 5500, toolMs: 3500, calls: 2, failed: 1 });
  });

  it("läuft noch: offenes Werkzeug bis jetzt, als laufend markiert", () => {
    const l = runLanes(events.slice(0, 4), { startMs: T, nowMs: T + 8000 });
    expect(l.bars.at(-1)).toMatchObject({ lane: "tool", running: true, endMs: T + 8000 });
    expect(l.steps.at(-1)).toMatchObject({ running: true, durationMs: 2000 });
  });

  it("ohne Uhrzeiten (ältere Transkripte): nur Schritte", () => {
    const l = runLanes(events.map((e) => { const { at: _, ...rest } = e as Record<string, unknown>; return rest as StoredChatEvent; }), { startMs: T, endMs: T + 9000, nowMs: T });
    expect([l.timed, l.bars.length, l.steps.length, l.steps[0]!.atMs]).toEqual([false, 0, 3, undefined]);
  });
});
