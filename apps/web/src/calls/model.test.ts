// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { CallListItem } from "../worker/calls.js";
import { snippetAround } from "../worker/calls.js";
import { activeIndex, askPrompt, callMarkdown, fileName, bucketOf, callRows, cleanTitle, countLabel, durationLabel, groupCalls, isDefaultTitle, rangeLabel, rowDuration, speakersLabel, statusBadge, titlePrompt } from "./model.js";

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const call = (id: string, atMs: number, over: Partial<CallListItem> = {}): CallListItem =>
  ({ id, pageID: "p" + id, title: "Call " + id, kind: "meeting", status: "done", atMs, speakers: [], attendees: [], ...over });

describe("Calls: Modell", () => {
  const now = at(2026, 12, 11, 15);

  it("Gruppen nach Datum: heute, gestern, letzte 7 Tage, früher im Monat, letzter Monat, älter", () => {
    expect(bucketOf(at(2026, 12, 11, 0, 1), now)).toBe("Today");
    expect(bucketOf(at(2026, 12, 10, 23), now)).toBe("Yesterday");
    expect(bucketOf(at(2026, 12, 5, 9), now)).toBe("Last 7 days");
    expect(bucketOf(at(2026, 12, 2, 9), now)).toBe("Earlier this month");
    expect(bucketOf(at(2026, 11, 20, 9), now)).toBe("Last month");
    expect(bucketOf(at(2026, 10, 31, 9), now)).toBe("Older");
    // Monatsanfang: die letzten 7 Tage reichen in den Vormonat
    expect(bucketOf(at(2026, 11, 29), at(2026, 12, 2))).toBe("Last 7 days");
  });

  it("Zeilen: Filter nach Art, Suche zeigt nur Treffer mit Fundstelle, Gruppen ohne Leere", () => {
    const calls = [call("a", at(2026, 12, 11, 9)), call("b", at(2026, 12, 10, 9), { kind: "voiceNote" }), call("c", at(2026, 9, 1))];
    expect(callRows(calls, "voice", undefined).map((r) => r.id)).toEqual(["b"]);
    expect(callRows(calls, "meetings", undefined).map((r) => r.id)).toEqual(["a", "c"]);
    const rows = callRows(calls, "meetings", [{ id: "c", snippet: "…the export…", seconds: 14, speaker: "Dana" }, { id: "a" }]);
    expect(rows.map((r) => [r.id, r.hit?.seconds])).toEqual([["a", undefined], ["c", 14]]);
    expect(groupCalls(calls, now).map((g) => [g.bucket, g.rows.length])).toEqual([["Today", 1], ["Yesterday", 1], ["Older", 1]]);
    expect(groupCalls([], now)).toEqual([]);
  });

  it("Dauer, Zustand, Zähler", () => {
    expect(durationLabel(3900)).toBe("1h 5m");
    expect(durationLabel(303)).toBe("5m");
    expect(durationLabel(3599)).toBe("1h 0m");
    expect(durationLabel(42)).toBe("42s");
    expect(rowDuration({ status: "recording" })).toBe("In progress");
    expect(rowDuration({ status: "done", durationS: 61 })).toBe("1m");
    expect(rowDuration({ status: "done" })).toBe("");
    expect(statusBadge("done")).toBeUndefined();
    expect(statusBadge("processing")).toBe("Processing");
    expect(speakersLabel(0)).toBe("");
    expect(speakersLabel(2)).toBe("2 speakers");
    expect(countLabel(1, "meetings")).toBe("1 meeting");
    expect(countLabel(1200, "voice")).toBe("1,200 voice notes");
  });

  it("Zeitspanne: Ende am selben Tag nur als Uhrzeit", () => {
    expect(rangeLabel(at(2025, 3, 4, 10), at(2025, 3, 4, 10, 45))).toBe("Tue, 4 Mar, 10:00 – 10:45");
    expect(rangeLabel(at(2025, 3, 4, 23, 30), at(2025, 3, 5, 0, 15))).toBe("Tue, 4 Mar, 23:30 – Wed, 5 Mar, 00:15");
    expect(rangeLabel(at(2025, 3, 4, 10), undefined)).toBe("Tue, 4 Mar, 10:00");
  });

  it("Titel: Standardtitel erkennen, Vorschlag säubern, nie leer", () => {
    expect(isDefaultTitle("Meeting notes — Dec 11, 2026, 3:00 PM")).toBe(true);
    expect(isDefaultTitle("Voice note — Dec 11, 2026, 3:00 PM")).toBe(true);
    expect(isDefaultTitle("Pricing review")).toBe(false);
    expect(cleanTitle("\"Pilot rollout and annual pricing.\"\n")).toBe("Pilot rollout and annual pricing");
    expect(cleanTitle("Title: Northwind export plan")).toBe("Northwind export plan");
    expect(cleanTitle("NONE")).toBeUndefined();
    expect(cleanTitle("  ")).toBeUndefined();
    expect(cleanTitle("word ".repeat(40))!.length).toBeLessThanOrEqual(80);
    expect(titlePrompt("x")).toContain("four to eight words");
    expect(askPrompt("M1")).toContain("meeting M1");
    expect(askPrompt("M1")).toContain("Cite the notes or timestamps");
  });

  it("aktive Transkriptzeile folgt der Wiedergabe; Ausschnitt um die Fundstelle", () => {
    expect(activeIndex([0, 14, 28], undefined)).toBe(-1);
    expect(activeIndex([0, 14, 28], 13.9)).toBe(0);
    expect(activeIndex([0, 14, 28], 14)).toBe(1);
    expect(activeIndex([0, 14, 28], 99)).toBe(2);
    const text = "For pricing we would prefer annual billing with a pilot discount, and we would like to start in the first week of January if that works for you.";
    const s = snippetAround(text, text.indexOf("pilot"), 5, 20, 20);
    expect(s).toContain("pilot");
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(snippetAround("short pilot text", 6, 5)).toBe("short pilot text");
  });
});

describe("Calls: Markdown-Export", () => {
  it("Titel, Zeit, Zusammenfassung und Transkript; leere Teile fehlen", () => {
    const md = callMarkdown({
      title: "Pricing with Acme", when: "11 Dec 2026, 10:00 – 10:30", speakers: ["Me", "Dana Okafor"],
      summary: [{ kind: "heading", text: "Decisions" }, { kind: "item", text: "Launch moves to March" }, { kind: "text", text: "Dana sends the numbers." }],
      transcript: "[0:00] Me: Shall we start?\n[0:04] Dana Okafor: Yes: the launch first.",
    });
    expect(md).toBe([
      "# Pricing with Acme", "", "11 Dec 2026, 10:00 – 10:30 · Me, Dana Okafor", "", "## Summary", "", "### Decisions", "", "- Launch moves to March", "Dana sends the numbers.", "",
      "## Transcript", "", "[0:00] **Me:** Shall we start?", "", "[0:04] **Dana Okafor:** Yes: the launch first.", "",
    ].join("\n"));
    expect(callMarkdown({ title: "", speakers: [], summary: [], transcript: "" })).toBe("# Call\n");
  });
  it("Dateiname ohne verbotene Zeichen", () => {
    expect(fileName("Q4: plan / budget?", "md")).toBe("Q4 plan budget.md");
    expect(fileName("  ", "md")).toBe("Call.md");
  });
});

it("„Meeting notes — Budget Wien“ ist ein eigener Titel, nur der mit genau dem Datum von Based nicht (E6-009)", () => {
  for (const own of ["Meeting notes — Budget Wien", "Voice note — idea for the app", "Meeting notes — Dec 11, 2026, 15:00, Budget"]) expect(isDefaultTitle(own)).toBe(false);
  for (const made of ["Meeting notes — Dec 11, 2026, 15:00", "Voice note — Dec 11, 09:05", ""]) expect(isDefaultTitle(made)).toBe(true);
});
