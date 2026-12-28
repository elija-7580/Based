// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { createMeeting, createPage, meetingInfo, meetingTranscript, MemoryPersistence, replaceTranscript, speakerName, updateMeeting, WorkspaceStore } from "@based/core";
import { exportTranscript, importTranscript, parseTranscript, TRANSCRIPT_FORMATS } from "./transcriptFiles.js";

const source = [
  { id: "1", s: 0.2, e: 2.567, sp: "Anna", t: "Planning & <design>" },
  { id: "2", s: 3723, e: 3725.08, sp: "Müller", t: "Wir brauchen Fotos." },
  { id: "pending", s: 3726, e: 3727, t: "not final", p: true },
];
const cues = [
  { start: 0.2, end: 2.567, speaker: "Anna", text: "Planning & <design>" },
  { start: 3723, end: 3725.08, speaker: "Müller", text: "Wir brauchen Fotos." },
];

describe("transcript interchange", () => {
  for (const { id } of TRANSCRIPT_FORMATS) {
    it("round-trips times, speaker names and special characters as " + id, () => {
      const content = exportTranscript(id, source);
      expect(content).not.toContain("not final");
      expect(parseTranscript("meeting." + id, content)).toEqual(cues);
    });
  }

  it("reads real-world WebVTT cues, comments, cue settings, speaker tags, line breaks and BOM", () => {
    const content = "\uFEFFWEBVTT\r\n\r\nNOTE comment\r\n\r\nA\r\n00:03.025 --> 00:05.700 align:start\r\n<v Anna>One\r\n<i>two</i></v>";
    expect(parseTranscript("test.VTT", content)).toEqual([{ speaker: "Anna", start: 3.025, end: 5.7, text: "One\ntwo" }]);
  });

  it("does not make up timings or accept negative durations, invalid JSON fields and empty cues", () => {
    expect(parseTranscript("call.txt", "Free text")).toEqual([{ start: 0, end: 0, text: "Free text" }]);
    expect(() => exportTranscript("vtt", [{ id: "1", s: 0, e: 0, t: "Text" }])).toThrow(/timing/);
    expect(() => parseTranscript("broken.srt", "1\n00:00:10,000 --> 00:00:09,000\nNo")).toThrow();
    expect(() => parseTranscript("broken.vtt", "WEBVTT")).toThrow();
    expect(() => parseTranscript("empty.txt", " \n")).toThrow(/empty/);
    expect(() => parseTranscript("broken.json", '{"version":1,"segments":[{"start":-1,"end":2,"text":"x"}]}')).toThrow();
  });

  it("imports as a real transcript and refuses to overwrite edits made while the file picker was open", () => {
    const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
    const page = createPage(store, { title: "Meeting" });
    const meeting = createMeeting(store, { parent: "b:" + page, title: "Planning" });
    importTranscript(store, meeting, cues, []);
    const records = meetingTranscript(store, meeting);
    expect(records.map(segment => segment.t)).toEqual(cues.map(cue => cue.text));
    expect(speakerName(meetingInfo(store, meeting), records[1]?.sp)).toBe("Müller");
    expect(meetingInfo(store, meeting)?.status).toBe("done");
    replaceTranscript(store, meeting, [{ id: "new", s: 1, e: 3, t: "Recent edit" }]);
    expect(() => importTranscript(store, meeting, cues, records)).toThrow(/changed/);
    expect(meetingTranscript(store, meeting)[0]?.t).toBe("Recent edit");
  });

  it("ersetzt kein Transkript, solange die Aufnahme läuft, pausiert oder verarbeitet wird", () => {
    const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
    const meeting = createMeeting(store, { parent: "b:" + createPage(store, { title: "Meeting" }), title: "Planning" });
    for (const status of ["recording", "paused", "processing"] as const) {
      updateMeeting(store, meeting, (m) => { m.status = status; m.transcribePending = true; m.error = "Waiting"; });
      expect(() => importTranscript(store, meeting, cues, [])).toThrow(/changed/);
      expect(meetingInfo(store, meeting)).toMatchObject({ status, transcribePending: true, error: "Waiting" });
      expect(meetingTranscript(store, meeting)).toEqual([]);
    }
  });
});

it("zwei Stimmen in einem Zeitblock bleiben zwei (E6-010)", () => {
  const block = (text: string) => parseTranscript("a.vtt", "WEBVTT\n\n00:01.000 --> 00:03.000\n" + text);
  expect(block("<v Eva>Ja</v>\n<v Tom>Nein</v>")).toEqual([{ start: 1, end: 3, speaker: "Eva", text: "Ja" }, { start: 1, end: 3, speaker: "Tom", text: "Nein" }]);
  expect(block("<v.loud Eva>Ja\n<v Tom>Nein <i>nie</i>")).toMatchObject([{ speaker: "Eva", text: "Ja" }, { speaker: "Tom", text: "Nein nie" }]);
});

it("eine Zeile mit nur einer Startzeit behält sie über Export und Import (E6-025)", () => {
  const read = parseTranscript("a.txt", "[00:02:15] Eva: Ja\nOhne Zeit");
  const text = exportTranscript("txt", read.map((c, i) => ({ id: String(i), s: c.start, e: c.end, t: c.text, ...(c.speaker ? { sp: c.speaker } : {}) })));
  expect(text).toBe("[00:02:15.000] Eva: Ja\nOhne Zeit\n");
  expect(parseTranscript("b.txt", text)).toEqual(read);
});
