// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Besprechung auf einer Seite der iPhone-App: Kopf mit Aufnahme, Wiedergabe und Reitern, darunter Notizen oder
// Zusammenfassung als Text der Seite (packages/core, commands/flat.ts) und deren Fuß, oder das Transkript in Stücken.
// Dieselben Records, Texte und Regeln wie im Browser (packages/editor, blocks/meeting.tsx); aufgenommen und abgespielt wird
// weiter hier im Web. Gezeichnet in apps/mobile/ios/App/Screens/PageMeeting.swift.
import {
  blockCommands as cmd, citations, findMeetingSection, isRecordingCutNote, meetingContaining, meetingInfo, meetingSection, meetingSummaryTexts, meetingTranscript, noteBreadcrumb,
  plainText, removeMeetingContext, speakerName, speakerOf, stampedNotes, timecode, transcriptChunks, transcriptParagraphs, type Block, type EditorFocus, type MeetingInfo, type TranscriptSegment, type WorkspaceStore,
} from "@based/core";
import { liveStatus, type MeetingHost, type MeetingHostState, type MEETING_BREADCRUMBS } from "@based/editor";
import type { NativeAction } from "./nativeScreens.js";
import type { NativeCardRow, NativeThingErrand, ThingForm } from "./pageThings.js";
import type { NativeThing } from "./pageText.js";

/** Läuft seit `since` (Millisekunden seit 1970) oder steht bei `at` Sekunden. So zählt iOS selbst, und nicht jede Sekunde kommt eine neue Karte. */
export type NativeClock = { since: number } | { at: number };
export interface NativeMeetingButton { id: string; label: string; symbol?: string; primary?: true; disabled?: true; busy?: true }
export interface NativeMeetingNote { text: string; /** `banner`: auf eigenem Grund; `danger`: gescheitert. */ tone?: "banner" | "danger"; action?: { id: string; label: string } }
export interface NativeMeetingChip { id: string; label: string; color?: string; /** Ein Tipp öffnet etwas. */ taps?: true; actions?: NativeAction[] }
/** Was über die Zeilen hinaus auf Kopf, Fuß und Transkript einer Besprechung steht. */
export interface NativeMeeting {
  status?: { state: string; label: string; detail?: string }; clock?: NativeClock;
  buttons?: NativeMeetingButton[]; /** Neben den Knöpfen, leise: „Microphone“. */ beside?: string;
  playing?: { label: string; clock?: NativeClock; problem?: string };
  notes?: NativeMeetingNote[]; chips?: NativeMeetingChip[]; /** Kontext hinzufügen. */ add?: { label: string; actions: NativeAction[] };
  tabs?: { id: string; label: string }[]; tab?: string; /** Sprecher, unter den Reitern. */ voices?: NativeMeetingChip[];
  /** Unter den Reitern, wenn dort keine eigene Zeile folgt. */ under?: NativeMeetingNote[]; /** Überschrift der Zeilen oder Zeitmarken. */ title?: string; /** „Jump to“: Zeitmarken nebeneinander. */ marks?: NativeMeetingChip[];
}

const TABS: { id: cmd.FlatMeetingPart; label: string }[] = [{ id: "summary", label: "Summary" }, { id: "notes", label: "Notes" }, { id: "transcript", label: "Transcript" }];
/** Ein Absatz über diese Länge geht an der nächsten Pause als neue Zeile weiter. */
const LONG = 600;
const crumb = (name: (typeof MEETING_BREADCRUMBS)[number]) => noteBreadcrumb(name);
const later = (reason: string | undefined) => (!reason || reason === "comes later" ? "later" : reason);

export interface PageMeetingsHost {
  store: WorkspaceStore;
  readOnly(): boolean;
  /** Aufnahme und Wiedergabe der App; ohne sie ist eine Besprechung nur zu lesen. */
  meetings?: (() => MeetingHost | undefined) | undefined;
  page(id: string): string;
  later(): void;
  open(pageID: string): void;
  form(ask: ThingForm): void;
}

export class PageMeetings implements cmd.FlatMeetings {
  /** Von Hand gewählt, oder festgehalten, weil jemand darin schreibt. Nur für diese Ansicht, wie im Browser. */
  private chosen = new Map<string, cmd.FlatMeetingPart>();
  private since = new Map<string, number>();
  private slices = new Map<string, { key: unknown[]; rows: Map<string, Slice> }>();
  private off: (() => void) | undefined;
  private seen = "";
  /** Zwischen dem Tipp und der ersten Sekunde: Für diese Besprechung ist das Mikrofon gefragt, aufgenommen wird noch nicht. */
  starting: string | undefined;
  /** Hier ist ein Transkript bestellt. Bis die App es angefangen und beendet hat, bestellt kein Tipp ein zweites. */
  private transcribing = new Set<string>();

  constructor(private readonly host: PageMeetingsHost) {}

  private get tape(): MeetingHost | undefined { return this.host.meetings?.(); }
  private get now(): MeetingHostState | undefined { return this.tape?.getState(); }

  /** Aufnahme, Wiedergabe und Fehler ändern keinen Block. Der Zähler allein ist keine Änderung. */
  start(): void {
    const tape = this.tape;
    if (!tape || this.off) return;
    this.off = tape.subscribe(() => {
      const { elapsed, playback, ...rest } = tape.getState();
      const seen = JSON.stringify([rest, this.clock("tape", elapsed, !rest.recording || rest.paused), playback && { ...playback, position: this.clock("play", playback.position, !playback.playing) }]);
      if (seen === this.seen) return;
      this.seen = seen;
      this.host.later();
    });
  }

  stop(): void { this.off?.(); this.off = undefined; this.slices.clear(); }

  recording(): boolean { return this.now?.recording === true; }
  recordingHere(id: string): boolean { return this.recording() && this.now?.meetingID === id; }
  /** Etwas anderes auf der Seite spielt gleich. */
  hush(): void { if (this.now?.playback) this.tape?.stopPlayback(); }

  // MARK: Welcher Teil offen ist

  busy(id: string): boolean { const s = this.now; return this.starting === id || !!s && ((s.recording && s.meetingID === id) || s.processing.includes(id)); }

  private tabs(id: string): typeof TABS { return this.tape?.summaryAvailable?.() === false && !this.summaryCount(id) ? TABS.filter((t) => t.id !== "summary") : TABS; }

  private summaryCount(id: string): number {
    const section = findMeetingSection(this.host.store, id, "summary");
    return section ? cmd.liveChildren(this.host.store, section).length : 0;
  }

  part(id: string): cmd.FlatMeetingPart {
    const s = this.now;
    const wanted = this.chosen.get(id) ?? (s?.recording && s.meetingID === id ? "notes" : this.summaryCount(id) ? "summary" : transcriptChunks(this.host.store, id).length ? "transcript" : "notes");
    return this.tabs(id).some((t) => t.id === wanted) ? wanted : "notes";
  }

  /** Hier schreibt gerade jemand: Der Text bleibt da, auch wenn inzwischen ein Transkript oder eine Zusammenfassung kommt. */
  hold(blockID: string | undefined): void {
    const id = blockID && meetingContaining(this.host.store, blockID);
    if (id && id !== blockID) this.chosen.set(id, this.part(id));
  }

  /** Die Zeile zum Schreiben: die letzte Notiz, wenn sie leer ist, sonst eine neue. */
  write(blockID: string): EditorFocus | undefined {
    const { store } = this.host, id = meetingContaining(store, blockID);
    if (!id || this.host.readOnly()) return undefined;
    this.chosen.set(id, "notes");
    const section = meetingSection(store, id, "notes"), last = store.blocks.get(cmd.liveChildren(store, section).at(-1) ?? "");
    return last?.type === "text" && plainText(last.text) === "" && !cmd.liveChildren(store, last.id).length ? { blockId: last.id, offset: 0 } : cmd.insertBlock(store, { inside: section }, "text");
  }

  // MARK: Was zu sehen ist

  describe(b: Block): NativeThing | undefined {
    if (b.type === "meeting") return this.head(b);
    const id = meetingContaining(this.host.store, b.id);
    if (!id) return undefined;
    return b.type === "transcript" ? this.words(b, id) : b.props?.meetingSection === "summary" ? this.summary(id) : this.notes(id);
  }

  private playable(id: string): boolean { return !!this.tape && (meetingInfo(this.host.store, id)?.tracks?.length ?? 0) > 0; }

  private clock(key: string, seconds: number, still: boolean): NativeClock {
    if (still) { this.since.delete(key); return { at: Math.floor(seconds) }; }
    const at = Math.round(Date.now() - seconds * 1000), old = this.since.get(key);
    // Der Zähler im Web kommt nur ungefähr jede Sekunde; darunter bleibt die Uhr von iOS, wie sie ist.
    const since = old !== undefined && Math.abs(old - at) < 1500 ? old : at;
    this.since.set(key, since);
    return { since };
  }

  private head(b: Block): NativeThing {
    const { store } = this.host, { id } = b, tape = this.tape, s = this.now, still = this.host.readOnly(), info: MeetingInfo = meetingInfo(store, id) ?? { status: "ready" };
    const here = !!s?.recording && s.meetingID === id, elsewhere = !!s?.recording && !here, processing = !!s?.processing.includes(id), waits = info.transcribePending === true && !processing && !here;
    const tracks = this.playable(id), playback = s?.playback?.meetingID === id ? s.playback : undefined, part = this.part(id), can = !!tape && !still && tape.canRecord();
    const live = liveStatus({ recording: here, paused: !!s?.paused, processing, pending: waits, transcription: s?.transcription, pendingReason: s?.transcription === "deferred" ? tape?.pendingReason?.() : undefined });
    const buttons: NativeMeetingButton[] = here
      // Auch auf einer inzwischen gesperrten Seite: Eine laufende Aufnahme muss man immer anhalten können.
      ? [s!.paused ? { id: "resume", label: "Resume", symbol: "play.fill" } : { id: "pause", label: "Pause", symbol: "pause.fill" }, { id: "stop", label: "Stop", symbol: "stop.fill", primary: true }]
      : [
        ...(can ? [{ id: "start", label: tracks ? "Continue recording" : tape.hasTranscriber() ? "Start transcribing" : "Start recording", symbol: "mic", primary: true as const, ...(elsewhere || processing ? { disabled: true as const } : {}) }] : []),
        ...(tracks && (!playback || playback.error) ? [{ id: "play", label: "Play recording", symbol: "play.fill", ...(elsewhere ? { disabled: true as const } : {}) }] : []),
        ...(playback && !playback.error ? [{ id: "hush", label: "Stop playback", symbol: "stop.fill" }] : []),
      ];
    const error = info.error ?? tape?.errorFor(id) ?? (here ? s?.error : undefined);
    const again = !!error?.startsWith("Transcription failed") && !!tape?.transcribeNow && !still && tracks && !processing && !here && !waits;
    const only = !here && !!s?.unsaved?.includes(id);
    const notes: NativeMeetingNote[] = [
      ...(!here && elsewhere ? [{ text: "Another meeting is recording." }] : []),
      ...(!here && !tape?.canRecord() ? [{ text: tape ? "Recording isn't available on this device." : "Recording works in the Based app." }] : []),
      ...(here && info.consentNotice !== false ? [{ text: `Let everyone know this conversation is being recorded${tape?.hasTranscriber() ? " and transcribed" : ""}.`, tone: "banner" as const }] : []),
      ...(here && s?.warning ? [{ text: s.warning, tone: "banner" as const }] : []),
      ...(waits ? [{ text: `Recording saved · transcript ${tape?.pendingReason?.() ?? "comes later"}`, ...(tape?.transcribeNow && !still ? { action: { id: "transcribe", label: "Transcribe now" } } : {}) }] : []),
      ...(s?.summarizing.includes(id) ? [{ text: "Writing summary…" }] : []),
      ...(error ? [{ text: error, ...(isRecordingCutNote(error) ? {} : { tone: "danger" as const }), ...(again ? { action: { id: "transcribe", label: "Try again" } } : only ? { action: { id: "saveAgain", label: "Try again" } } : {}) }] : []),
    ];
    const speakers = new Set(meetingTranscript(store, id, false).map((x) => x.sp).filter((x) => x !== undefined)).size;
    const detail = [
      info.startedAt !== undefined ? new Date(978_307_200_000 + info.startedAt * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : undefined,
      info.duration ? timecode(info.duration) : undefined, speakers ? `${speakers} speaker${speakers === 1 ? "" : "s"}` : undefined,
    ].filter(Boolean).join(" · ");
    const chips = (info.context ?? []).map((c): NativeMeetingChip => {
      const page = c.kind === "page" ? c.pageID : undefined;
      return { id: c.id, label: (page && this.host.page(page)) || c.title || c.text || (page ? "Page" : "Item"), ...(page || c.text ? { taps: true } : {}), ...(still ? {} : { actions: [{ id: "remove", label: "Remove", symbol: "xmark" }] }) };
    });
    const voices = part === "transcript" ? this.voices(id, info, still, here || processing) : [], under = this.under(id, info, part, still, here, processing, again);
    return {
      title: plainText(b.text) || "Meeting notes", ...(detail ? { detail } : {}),
      card: {
        look: "meeting", ...(still ? {} : { taps: true as const }),
        meeting: {
          ...(live ? { status: live } : {}), ...(here ? { clock: this.clock("tape", s!.elapsed, s!.paused), beside: s!.paused ? "Paused" : s!.roles.includes("system") ? "Microphone + shared audio" : "Microphone" } : {}),
          ...(buttons.length ? { buttons } : {}),
          ...(playback && !here ? { playing: { label: playback.playing ? "Playing" : "Paused", ...(playback.error ? { problem: playback.error } : { clock: this.clock("play", playback.position, !playback.playing) }) } } : {}),
          ...(notes.length ? { notes } : {}), ...(chips.length ? { chips } : {}),
          ...(still ? {} : { add: { label: chips.length ? "Add" : "Add context", actions: [{ id: "contextPage", label: "Link a page", symbol: "doc.text" }, { id: "contextNote", label: "Add a note", symbol: "text.quote" }] } }),
          tabs: this.tabs(id), tab: part, ...(voices.length ? { voices } : {}), ...(under.length ? { under } : {}),
        },
      },
    };
  }

  /** Was unter den Reitern steht, wenn dort noch keine eigene Zeile ist. */
  private under(id: string, info: MeetingInfo, part: cmd.FlatMeetingPart, still: boolean, here: boolean, processing: boolean, /** Oben steht schon „Try again“. */ again: boolean): NativeMeetingNote[] {
    const { store } = this.host, tape = this.tape;
    if (part === "summary") {
      if (this.summaryCount(id)) return [{ text: "Based · from your recording" }];
      // Dass sie gerade entsteht, steht schon oben.
      if (findMeetingSection(store, id, "summary") || this.now?.summarizing.includes(id)) return [];
      const why = this.unsummed(id, still);
      return why.length ? why : [{ text: "", action: { id: "summarize", label: "Generate summary" } }];
    }
    if (part === "notes") {
      const section = findMeetingSection(store, id, "notes");
      if (section && (!still || cmd.liveChildren(store, section).length)) return [];
      return [still ? { text: "No notes." } : { text: "", action: { id: "write", label: "Type notes…" } }];
    }
    if (transcriptChunks(store, id).length && meetingTranscript(store, id).length) return [];
    if (!tape?.hasTranscriber()) return [{ text: "Transcription isn't set up on this device yet. Set it up in Settings → Meeting notes. The recording and your timestamped notes are saved with the meeting." }];
    const mode = this.now?.transcription;
    if (here) return [{ text: mode === "after" ? "Recording. The transcript is made when you stop." : mode === "deferred" ? `Recording. The transcript is made ${later(tape.pendingReason?.())}.` : "Listening… text appears after the first sentence." }];
    if (processing) return [{ text: "Transcribing the recording…" }];
    if (tape.transcribeNow && !still && this.playable(id) && !info.transcribePending) return [{ text: "This recording has no transcript yet.", ...(again ? {} : { action: { id: "transcribe", label: "Transcribe recording" } }) }];
    return [{ text: still || !tape.canRecord() ? "No transcript yet." : "No transcript yet. Start transcribing to get one." }];
  }

  private hasWords(id: string): boolean {
    const { store } = this.host, section = findMeetingSection(store, id, "notes");
    return meetingTranscript(store, id).length > 0 || (!!section && store.descendants(section).some((d) => plainText(store.blocks.get(d)?.text).trim() !== ""));
  }

  private unsummed(id: string, still: boolean): NativeMeetingNote[] {
    if (!this.tape?.hasSummaryEngine()) return [{ text: "Connect an AI under Settings → Models to get a summary with key points, decisions and action items. Recording and notes work without it." }];
    return still ? [{ text: "No summary yet." }] : this.hasWords(id) ? [] : [{ text: "Record or write notes first." }];
  }

  /** Der Fuß unter den Notizen. */
  private notes(id: string): NativeThing {
    const { store } = this.host, still = this.host.readOnly(), s = this.now, here = !!s?.recording && s.meetingID === id, play = this.playable(id);
    const section = findMeetingSection(store, id, "notes"), empty = !section || !store.descendants(section).some((d) => { const b = store.blocks.get(d); return b?.trashedAt === undefined && (!cmd.isTextBlock(b) || plainText(b?.text).trim() !== ""); });
    const rows = stampedNotes(store, id).map((n): NativeCardRow => ({ id: `${n.time}:${n.id}`, title: n.text, end: timecode(n.time) }));
    const notes: NativeMeetingNote[] = [
      ...(empty && !still ? [{ text: "", action: { id: "write", label: "Type notes…" } }] : []), ...(empty && still ? [{ text: "No notes." }] : []),
      ...(here ? [{ text: "Type notes — each one is linked to the moment in the recording." }] : []),
    ];
    return { title: "Notes", card: { look: "meetingFoot", ...(play ? { taps: true as const } : {}), ...(rows.length ? { rows } : {}), meeting: { ...(notes.length ? { notes } : {}), ...(rows.length ? { title: "In the recording" } : {}) } } };
  }

  private summary(id: string): NativeThing {
    const { store } = this.host, still = this.host.readOnly(), info = meetingInfo(store, id), count = this.summaryCount(id), busy = !!this.now?.summarizing.includes(id), engine = !!this.tape?.hasSummaryEngine(), words = this.hasWords(id);
    const cited = count ? [...new Set(meetingSummaryTexts(store, id).flatMap((t) => citations(t).map((c) => c.seconds)))].sort((a, b) => a - b).slice(0, 16) : [];
    const notes = count ? info?.summaryEngine ? [{ text: "Written by " + info.summaryEngine }] : [] : this.unsummed(id, still);
    const buttons: NativeMeetingButton[] = engine && !still ? [{ id: "summarize", label: busy ? "Writing summary…" : count ? "Regenerate summary" : "Generate summary", ...(count ? {} : { primary: true as const }), ...(busy ? { busy: true as const } : {}), ...(!words || busy ? { disabled: true as const } : {}) }] : [];
    return { title: "Summary", card: { look: "meetingFoot", ...(this.playable(id) ? { taps: true as const } : {}), meeting: {
      ...(cited.length ? { title: "Jump to", marks: cited.map((c) => ({ id: `${c}:cited`, label: timecode(c), ...(this.playable(id) ? { taps: true as const } : {}) })) } : {}),
      ...(notes.length ? { notes } : {}), ...(buttons.length ? { buttons } : {}),
    } } };
  }

  private voices(id: string, info: MeetingInfo, still: boolean, running: boolean): NativeMeetingChip[] {
    const words = meetingTranscript(this.host.store, id);
    if (!words.length) return [];
    // Text ohne Sprecher (eine Datei, nur das Mikrofon) lässt sich genauso benennen.
    const known = info.speakers ?? [], unnamed = !still && !running && words.some((w) => w.sp === undefined);
    return [...known, ...(unnamed ? [{ id: "", name: "Unknown", color: undefined }] : [])].map((v) => ({ id: v.id, label: v.name, ...(v.color && v.color !== "default" ? { color: v.color } : {}), ...(still ? {} : { taps: true as const }) }));
  }

  /** Ein Stück des Transkripts. Die Äußerungen stehen nach der Zeit; jeder Block zeigt davon so viele, wie in ihm liegen. */
  private words(b: Block, id: string): NativeThing {
    const { store } = this.host, chunks = transcriptChunks(store, id), info = meetingInfo(store, id);
    let made = this.slices.get(id);
    const key = [info, ...chunks];
    if (!made || made.key.length !== key.length || made.key.some((k, i) => k !== key[i])) this.slices.set(id, made = { key, rows: slice(chunks, meetingTranscript(store, id), info ?? { status: "ready" }) });
    const { rows = [], from = 0, until = 0 } = made.rows.get(b.id) ?? {}, at = this.now?.playback?.meetingID === id ? this.now.playback.from : undefined;
    const on = at !== undefined && at >= from && at <= until ? rows.findLast((r) => parseFloat(r.id) <= at) : undefined;
    return { title: "Transcript", card: { look: "transcript", ...(this.playable(id) ? { taps: true as const } : {}), rows: on ? rows.map((r) => (r === on ? { ...r, on: true as const } : r)) : rows } };
  }

  // MARK: Was ein Tipp bewirkt

  async act(b: Block, what: string, value: string | undefined): Promise<NativeThingErrand> {
    const { store } = this.host, id = b.type === "meeting" ? b.id : meetingContaining(store, b.id), tape = this.tape, still = this.host.readOnly();
    if (!id) return {};
    switch (what) {
      case "tab": {
        const tab = this.tabs(id).find((t) => t.id === value);
        if (tab) { crumb("meeting tab"); this.chosen.set(id, tab.id); this.host.later(); }
        return {};
      }
      case "play": case "row": {
        if (!tape || !this.playable(id)) return {};
        if (this.recording() || this.starting) return { say: "Stop the recording first. Then this plays." };
        const at = parseFloat(value ?? "0");
        crumb("meeting play");
        tape.play(store, id, Number.isFinite(at) ? at : 0);
        return {};
      }
      // Inzwischen kann eine andere Besprechung laufen.
      case "hush": if (this.now?.playback?.meetingID === id) { crumb("meeting stop playback"); tape?.stopPlayback(); } return {};
      case "chip": {
        const item = meetingInfo(store, id)?.context?.find((c) => c.id === value);
        if (item?.kind === "page" && item.pageID) this.host.open(item.pageID); else if (item?.text) this.host.form({ kind: "contextText", id, item: item.id });
        return {};
      }
      // Nur die eigene Aufnahme: Die Karte kann einen Augenblick alt sein.
      case "pause": case "resume": case "stop":
        if (!tape || !this.now?.recording || this.now.meetingID !== id) return {};
        crumb(`meeting ${what}`);
        if (what === "pause") tape.pause(); else if (what === "resume") tape.resume(); else await tape.stop();
        return {};
    }
    if (still) return {};
    switch (what) {
      case "tap": this.host.form({ kind: "meeting", id }); return {};
      case "remove": if (value) removeMeetingContext(store, id, value); return {};
      case "contextPage": case "contextNote": this.host.form({ kind: what, id }); return {};
      case "voice": this.host.form({ kind: "speaker", id, speaker: value ?? "" }); return {};
    }
    if (!tape) return {};
    switch (what) {
      case "start":
        if (this.recording() || this.starting || !tape.canRecord()) return {};
        crumb("meeting start");
        this.chosen.set(id, "notes");
        this.starting = id;
        try { await tape.start(store, id, { systemAudio: tape.systemAudioByDefault?.() === true }); } finally { this.starting = undefined; }
        return {};
      case "transcribe":
        if (this.transcribing.has(id) || this.now?.processing.includes(id)) return {};
        crumb("meeting transcribe now");
        this.transcribing.add(id);
        void (async () => { try { await tape.transcribeNow?.(store, id); } finally { this.transcribing.delete(id); } })();
        return {};
      case "saveAgain": void tape.saveAgain?.(id); return {};
      case "summarize": if (!this.now?.summarizing.includes(id)) { crumb("meeting summarize"); void tape.summarize(store, id); } return {};
    }
    return {};
  }
}

interface Slice { rows: NativeCardRow[]; from: number; until: number }

function slice(chunks: readonly Block[], all: readonly TranscriptSegment[], info: MeetingInfo): Map<string, Slice> {
  const out = new Map<string, Slice>();
  let at = 0, last: { speaker: string | undefined; end: number } | undefined;
  for (const chunk of chunks) {
    const count = chunk.props?.segments?.length ?? 0, part = all.slice(at, at + count), rows: NativeCardRow[] = [];
    at += count;
    for (const p of transcriptParagraphs(part)) {
      const goesOn = last !== undefined && last.speaker === p.speaker && p.start - last.end <= 8;
      const pieces: TranscriptSegment[][] = [[]];
      let length = 0;
      for (const s of p.segments) {
        if (length + s.t.length > LONG && pieces.at(-1)!.length) { pieces.push([]); length = 0; }
        pieces.at(-1)!.push(s);
        length += s.t.length + 1;
      }
      pieces.forEach((piece, i) => {
        // Eine Sprachnotiz hat eine Stimme: „Unknown“ davor sagt nichts.
        const named = i === 0 && !goesOn && !(p.speaker === undefined && info.voiceNote), color = speakerOf(info, p.speaker)?.color;
        rows.push({
          id: `${piece[0]!.s}:${piece[0]!.id}`, title: piece.map((s) => s.t).join(" "), end: timecode(piece[0]!.s), ...(named ? { detail: speakerName(info, p.speaker), ...(color && color !== "default" ? { color } : {}) } : {}),
          ...(piece.some((s) => s.p === true) ? { soft: true as const } : {}),
        });
      });
      last = { speaker: p.speaker, end: p.end };
    }
    out.set(chunk.id, { rows, from: part[0]?.s ?? 0, until: part.at(-1)?.e ?? 0 });
  }
  return out;
}
