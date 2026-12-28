// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {
  derivedID, isTrashed, meetingInfo, meetingTranscript, mergedSpeakers, replaceTranscript, speakerName, updateMeeting,
  type MeetingInfo, type TranscriptSegment, type WorkspaceStore,
} from "@based/core";

export const TRANSCRIPT_FORMATS = [
  { id: "txt", label: "Plain text (.txt)", mime: "text/plain" },
  { id: "srt", label: "SubRip subtitles (.srt)", mime: "application/x-subrip" },
  { id: "vtt", label: "WebVTT captions (.vtt)", mime: "text/vtt" },
  { id: "json", label: "Structured transcript (.json)", mime: "application/json" },
] as const;
export type TranscriptFormat = typeof TRANSCRIPT_FORMATS[number]["id"];
export interface Cue { start: number; end: number; text: string; speaker?: string }
export const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;

function stamp(seconds: number, separator = ".") {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const two = (v: number) => String(Math.floor(v)).padStart(2, "0");
  return two(ms / 3_600_000) + ":" + two(ms / 60_000 % 60) + ":" + two(ms / 1000 % 60)
    + separator + String(ms % 1000).padStart(3, "0");
}

function time(value: string) {
  const match = /^(?:(\d{1,4}):)?(\d{1,2}):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(value);
  if (!match || Number(match[2]) > 59) throw new Error("Invalid transcript timestamp.");
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number("0." + (match[4] ?? "0"));
}

function escapeText(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function decode(value: string) {
  return value.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function exportTranscript(format: TranscriptFormat, segments: readonly TranscriptSegment[], info?: MeetingInfo): string {
  const cues: Cue[] = segments.filter(s => !s.p && s.t.trim()).map(s => ({
    start: s.s, end: s.e, text: s.t.trim(), ...(s.sp ? { speaker: speakerName(info, s.sp) } : {}),
  }));
  if (!cues.length) throw new Error("No finalized transcript to export.");
  if (format === "json") return JSON.stringify({ version: 1, segments: cues }, null, 2) + "\n";
  if (format === "txt") return cues.map(cue => {
    const timing = cue.end > cue.start ? "[" + stamp(cue.start) + " --> " + stamp(cue.end) + "] " : cue.start > 0 ? "[" + stamp(cue.start) + "] " : "";
    return timing + (cue.speaker ? cue.speaker + ": " : "") + cue.text.replace(/\r?\n/g, " ");
  }).join("\n") + "\n";
  const srt = format === "srt";
  const separator = srt ? "," : ".";
  return (srt ? "" : "WEBVTT\n\n") + cues.map((cue, i) => {
    if (cue.end <= cue.start) throw new Error("Subtitles need timing. Choose plain text or JSON for an untimed transcript.");
    const speaker = cue.speaker ? escapeText(cue.speaker.replace(/[\r\n]/g, " ")) : "";
    const text = escapeText(cue.text.replace(/\r?\n\s*\n/g, "\n"));
    const payload = !speaker ? text : srt ? speaker + ": " + text : "<v " + speaker + ">" + text + "</v>";
    return (srt ? String(i + 1) + "\n" : "") + stamp(cue.start, separator) + " --> " + stamp(cue.end, separator) + "\n" + payload;
  }).join("\n\n") + "\n";
}

function speech(raw: string, markup: boolean): Pick<Cue, "text" | "speaker"> {
  const voice = markup ? /^<v(?:\.[^ >]+)?\s+([^>]+)>/i.exec(raw) : null;
  const payload = markup ? decode(raw).trim() : raw.trim();
  if (voice) return { speaker: decode(voice[1]!).trim(), text: payload };
  const named = /^([\p{L}][\p{L}\p{N} .'’-]{0,70}):\s+([\s\S]+)$/u.exec(payload);
  return named ? { speaker: named[1]!, text: named[2]! } : { text: payload };
}

/** Sprechen in einem Zeitblock mehrere (`<v Eva>Ja</v>`, darunter `<v Tom>Nein</v>`), bekommt jede Stimme ihren eigenen Eintrag. */
function voices(raw: string): string[] {
  const parts = raw.split(/(?=<v[.\s])|<\/v>/i).map(part => part.trim()).filter(part => decode(part).trim());
  return parts.length ? parts : [raw];
}

export function parseTranscript(name: string, source: string): Cue[] {
  const ext = name.split(".").pop()?.toLowerCase();
  const content = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!content) throw new Error("This file is empty. Choose another one.");
  if (content.includes("\u0000") || content.length > MAX_TRANSCRIPT_BYTES) throw new Error("Choose a UTF-8 transcript up to 4 MB.");
  let cues: Cue[] = [];
  if (ext === "json") {
    const data = JSON.parse(content) as { version?: unknown; segments?: unknown };
    if (data?.version !== 1 || !Array.isArray(data.segments)) throw new Error("Expected version 1 JSON with a segments array.");
    cues = data.segments;
  } else if (ext === "txt") {
    for (const line of content.split("\n").filter(row => row.trim())) {
      const timed = /^\[([\d:.,]+)(?:\s+-->\s+([\d:.,]+))?\]\s*/.exec(line);
      const start = timed ? time(timed[1]!) : 0;
      cues.push({ start, end: timed?.[2] ? time(timed[2]) : start, ...speech(line.slice(timed?.[0].length ?? 0), false) });
    }
  } else if (ext === "srt" || ext === "vtt") {
    if (ext === "vtt" && !/^WEBVTT(?:\s|$)/.test(content)) throw new Error("A WebVTT transcript must begin with WEBVTT.");
    for (const part of content.split(/\n[ \t]*\n+/)) {
      if (ext === "vtt" && /^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(part)) continue;
      const lines = part.split("\n");
      const row = lines[0]?.includes("-->") ? 0 : 1;
      const timing = /^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines[row]?.trim() ?? "");
      if (!timing) throw new Error("Invalid timing in cue " + (cues.length + 1) + ".");
      const start = time(timing[1]!), end = time(timing[2]!);
      if (end <= start) throw new Error("A subtitle must end after it starts.");
      for (const part of voices(lines.slice(row + 1).join("\n").trim())) cues.push({ start, end, ...speech(part, true) });
    }
  } else throw new Error("Choose a TXT, SRT, WebVTT or JSON transcript.");
  if (cues.length < 1 || cues.length > 30_000) throw new Error("A transcript needs between 1 and 30,000 segments.");
  return cues.map((cue, index) => {
    if (!cue || typeof cue.text !== "string" || !cue.text.trim() || cue.text.length > 50_000
      || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end < cue.start || cue.end > 3_600_000
      || (cue.speaker !== undefined && (typeof cue.speaker !== "string" || cue.speaker.length > 128))) {
      throw new Error("Invalid transcript segment " + (index + 1) + ".");
    }
    return { start: cue.start, end: cue.end, text: cue.text.trim(), ...(cue.speaker?.trim() ? { speaker: cue.speaker.trim() } : {}) };
  });
}

/** Preserve the original notes, recording and summary. The caller confirms the transcript replacement. */
export function importTranscript(store: WorkspaceStore, id: string, cues: readonly Cue[], expected: readonly TranscriptSegment[]) {
  const info = meetingInfo(store, id);
  if (!info || isTrashed(store, id) || store.isReadOnly || ["recording", "paused", "processing"].includes(info.status)
    || JSON.stringify(meetingTranscript(store, id)) !== JSON.stringify(expected)) {
    throw new Error("The meeting has changed. Reopen it and choose your file again.");
  }
  const names = new Map<string, string>();
  const records = cues.map((cue, index) => {
    const name = cue.speaker;
    const sp = name ? info.speakers?.find(s => s.name === name)?.id ?? derivedID("transcript-speaker", id, name) : undefined;
    if (name && sp) names.set(sp, name);
    return { id: "import-" + String(index).padStart(6, "0") + "-" + derivedID(id, String(cue.start), cue.text), s: cue.start, e: cue.end, t: cue.text, ...(sp ? { sp } : {}) };
  });
  if (!records.length || names.size > 256) throw new Error("Choose a transcript with up to 256 speakers.");
  store.atomic("Import transcript", () => {
    replaceTranscript(store, id, records, "import");
    updateMeeting(store, id, value => {
      value.status = "done";
      delete value.transcribePending;
      delete value.error;
      value.speakers = mergedSpeakers(value.speakers ?? [], [...names.keys()]).map(s => ({ ...s, name: names.get(s.id) ?? s.name }));
    });
  });
}
