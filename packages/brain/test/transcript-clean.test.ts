// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { TranscriptSegment } from "@based/core";
import { cleanTranscript, dropEcho, dropHallucinations, isSubtitleCredit } from "../src/transcript-clean.js";

const seg = (id: string, s: number, t: string, tr: TranscriptSegment["tr"] = "microphone"): TranscriptSegment => ({ id, s, e: s + 3, t, tr });
const texts = (xs: TranscriptSegment[]) => xs.map((x) => x.t);

describe("erfundene Zeilen", () => {
  it("stehende Untertitel-Zeilen und Abspänne fallen immer weg", () => {
    const out = dropHallucinations([seg("a", 0, "Let's start with the roadmap."), seg("b", 4, "Thanks for watching!"), seg("c", 8, "Subtitles by the Amara.org community"), seg("d", 12, "Untertitel im Auftrag des ZDF, 2020"), seg("e", 16, " ")]);
    expect(texts(out)).toEqual(["Let's start with the roadmap."]);
  });

  it("ein einzelnes „Thank you“ bleibt, eine Schleife daraus nicht", () => {
    expect(texts(dropHallucinations([seg("a", 0, "That was it from my side."), seg("b", 4, "Thank you.")]))).toEqual(["That was it from my side.", "Thank you."]);
    expect(texts(dropHallucinations([seg("a", 0, "Thank you."), seg("b", 4, "Thank you."), seg("c", 8, "Thank you."), seg("d", 12, "Okay, next point.")]))).toEqual(["Okay, next point."]);
  });

  it("live: die Wiederholung einer schon gespeicherten Zeile fällt weg", () => {
    expect(dropHallucinations([seg("b", 4, "Thank you.")], [seg("a", 0, "Thank you.")])).toEqual([]);
    expect(dropHallucinations([seg("b", 4, "Thank you.", "system")], [seg("a", 0, "Thank you.")])).toHaveLength(1);
  });

  it("ein Satz über Untertitel ist kein Abspann", () => {
    expect(isSubtitleCredit("Subtitles by Jane Doe")).toBe(true);
    expect(isSubtitleCredit("The subtitles by default are off, and we should change that in the next release of the player app.")).toBe(false);
  });
});

describe("Echo vom Lautsprecher", () => {
  const them = seg("t", 10, "We should move the launch to the second week of March.", "system");
  it("die Kopie auf dem Mikrofon fällt weg, die eigene Antwort bleibt", () => {
    const out = dropEcho([them, seg("m1", 10.4, "we should move the launch to the second week of march"), seg("m2", 14, "Sounds good, I can do that.")]);
    expect(out.map((x) => x.id)).toEqual(["t", "m2"]);
  });
  it("dieselben Wörter viel später sind die eigenen", () => {
    expect(dropEcho([them, seg("m", 40, "We should move the launch to the second week of March.")])).toHaveLength(2);
  });
  it("ohne Systemton wird nichts verglichen", () => {
    const a = seg("a", 0, "one two three four five six seven"), b = seg("b", 1, "one two three four five six seven");
    expect(cleanTranscript([a, b])).toHaveLength(2);
  });
});
