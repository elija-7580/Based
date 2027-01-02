// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, meetingInfo, plainText, WorkspaceStore, type Block, type BlockProps, type TranscriptSegment, type WireRecord } from "@based/core";
import type { MeetingHost, MeetingHostState } from "@based/editor";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageText, type NativeLine, type PageEdit, type PagePatch } from "./pageText.js";
import { PageThings, type ThingForm } from "./pageThings.js";

const block = (id: string, type: string, sk: string, parent: string, props?: BlockProps, text?: string): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk, ...(text === undefined ? {} : { text }), ...(props ? { props } : {}), createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } } as Block });
const IDLE: MeetingHostState = { meetingID: undefined, recording: false, paused: false, elapsed: 0, roles: [], processing: [], summarizing: [], error: undefined, warning: undefined, playback: undefined, transcription: "after" };
const seg = (id: string, s: number, t: string, sp?: string): TranscriptSegment => ({ id, s, e: s + 2, t, ...(sp ? { sp } : {}) });

class Tape {
  state = IDLE;
  calls: string[] = [];
  heard = new Set<() => void>();
  host = {
    getState: () => this.state, subscribe: (f: () => void) => { this.heard.add(f); return () => { this.heard.delete(f); }; },
    canRecord: () => true, canCaptureSystemAudio: () => false, hasTranscriber: () => true, hasSummaryEngine: () => true, errorFor: () => undefined,
    start: async (_: unknown, id: string) => { this.calls.push("start " + id); }, pause: () => this.calls.push("pause"), resume: () => this.calls.push("resume"), stop: async () => { this.calls.push("stop"); },
    summarize: async () => { this.calls.push("summarize"); }, transcribeNow: async () => { this.calls.push("transcribe"); }, play: (_: unknown, _id: string, at: number) => this.calls.push("play " + at), stopPlayback: () => this.calls.push("hush"),
  } as unknown as MeetingHost;
  set(next: Partial<MeetingHostState>) { this.state = { ...this.state, ...next }; for (const f of this.heard) f(); }
}

function open(over: { meeting?: BlockProps["meeting"]; more?: WireRecord[]; readOnly?: boolean; tape?: Tape | null } = {}) {
  let now = 1000, seq = 0;
  const store = new WorkspaceStore({ node: "n", now: () => (now += 10), persistence: new MemoryPersistence([
    block("P", "page", "a0", "w", undefined, "Page"), block("a", "text", "a0", "b:P", undefined, "Before"), block("m", "meeting", "a1", "b:P", { meeting: over.meeting ?? { status: "ready" } }, "Weekly"),
    block("ns", "meetingSection", "a0", "b:m", { meetingSection: "notes" }), block("ss", "meetingSection", "a1", "b:m", { meetingSection: "summary" }), ...(over.more ?? []),
  ]) });
  const tape = over.tape === null ? undefined : over.tape ?? new Tape(), forms: ThingForm[] = [], opened: string[] = [];
  let lines: NativeLine[] = [], last: PagePatch | undefined, patches = 0;
  const box: { text?: PageText } = {};
  const things = new PageThings({
    store, pageID: "P", readOnly: () => over.readOnly === true, page: (id) => plainText(store.blocks.get(id)?.text), pageExists: () => true, include: async () => false, later: () => box.text?.later(),
    open: (id) => { opened.push(id); }, form: (f) => { forms.push(f); }, web: () => undefined, confirm: async () => true, recording: () => tape?.state.recording === true, ...(tape ? { meetings: () => tape.host } : {}),
    asset: async () => ({ error: "" }), upload: async () => "", html: (c) => c,
  });
  const lead = { symbol: "doc.text" };
  const text = box.text = new PageText({ store, pageID: "P", send: (p) => { patches++; last = p; lines = p.first ? [...p.lines] : lines.toSpliced(p.at, p.gone, ...p.lines); }, page: () => ({ title: "", lead }), slash: [], slashLead: () => lead, mentions: async () => ({ items: [], failed: false }), mentionLead: () => lead, open: () => undefined, things });
  things.meetings.start();
  text.start();
  const settle = async () => { await Promise.resolve(); await Promise.resolve(); };
  return {
    store, tape, forms, opened, things, settle, patches: () => patches, last: () => last!,
    lines: () => lines, card: (id: string) => lines.find((l) => l.id === id)?.thing?.card, head: () => lines.find((l) => l.id === "m")!.thing!.card!.meeting!,
    shape: () => lines.map((l) => (l.runs ? l.runs.map((r) => r.t).join("") : l.id)),
    act: async (id: string, what: string, value?: string) => { const out = await things.act(id, what, value); await settle(); return out; },
    edit: (e: PageEdit) => text.edit(text.feed, last!.rev, ++seq, e),
  };
}
afterEach(() => { vi.useRealTimers(); });

const TALK = [
  block("t1", "transcript", "a2", "b:m", { segments: [seg("1", 0, "Morning.", "s1"), seg("2", 3, "Hi.", "s2")] }),
  block("t2", "transcript", "a3", "b:m", { segments: [seg("3", 6, "How are you?", "s2"), seg("4", 60, "Fine.")] }),
];
const DONE: BlockProps["meeting"] = { status: "ready", tracks: [{ role: "microphone" }] as never, duration: 75, speakers: [{ id: "s1", name: "Ada", color: "blue" }, { id: "s2", name: "Bo" }] as never };

describe("Besprechung auf einer Seite der App", () => {
  it("steht mit Kopf, Notizen und Fuß da und beginnt mit einer Zeile zum Schreiben", async () => {
    const a = open();
    expect(a.shape()).toEqual(["Before", "m", "ns"]);
    expect(a.head()).toMatchObject({ tab: "notes", buttons: [{ id: "start", label: "Start transcribing", primary: true }], add: { label: "Add context" } });
    expect(a.card("ns")).toMatchObject({ look: "meetingFoot", meeting: { notes: [{ action: { id: "write", label: "Type notes…" } }] } });
    a.edit({ op: "write", id: "ns" });
    const made = a.lines()[2]!;
    expect([made.kind, a.last().caret]).toEqual(["text", { from: 9, to: 9 }]);
    a.edit({ op: "text", from: 9, to: 9, insert: "Budget" });
    expect(a.shape()).toEqual(["Before", "m", "Budget", "ns"]);
    expect(a.card("ns")!.meeting!.notes).toBeUndefined();
    // Noch einmal: eine neue Zeile; ist die letzte leer, dieselbe.
    a.edit({ op: "write", id: "m" });
    a.edit({ op: "write", id: "ns" });
    expect(a.shape()).toEqual(["Before", "m", "Budget", "", "ns"]);
  });

  it("zeigt die laufende Aufnahme, ohne jede Sekunde eine neue Karte zu schicken", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
    const a = open(), { tape } = a;
    await a.act("m", "start");
    expect(tape!.calls).toEqual(["start m"]);
    tape!.set({ recording: true, meetingID: "m", roles: ["microphone"] });
    await a.settle();
    expect(a.head()).toMatchObject({ status: { state: "recording", label: "Recording", detail: "Transcript when you stop" }, clock: { since: 1_000_000 }, beside: "Microphone", buttons: [{ id: "pause" }, { id: "stop", primary: true }],
      notes: [{ text: "Let everyone know this conversation is being recorded and transcribed.", tone: "banner" }] });
    const before = a.patches();
    for (let i = 1; i < 6; i++) { vi.setSystemTime(1_000_000 + i * 1000); tape!.set({ elapsed: i }); await a.settle(); }
    expect(a.patches()).toBe(before);
    tape!.set({ paused: true, elapsed: 6 });
    await a.settle();
    expect(a.head()).toMatchObject({ clock: { at: 6 }, beside: "Paused", status: { state: "paused" } });
    await a.act("m", "resume");
    expect(await a.act("m", "delete")).toEqual({ say: "Stop the recording first. Then you can delete this meeting." });
    await a.act("m", "stop");
    expect(tape!.calls.slice(1)).toEqual(["resume", "stop"]);
    // Auch keine Auswahl nimmt sie mit.
    a.edit({ op: "delete", from: 0, to: 12 });
    expect(a.shape()).toEqual(["m", "ns"]);
  });

  it("lässt sich auch auf einer inzwischen gesperrten Seite anhalten", async () => {
    const a = open({ readOnly: true });
    a.tape!.set({ recording: true, meetingID: "m", roles: ["microphone"] });
    await a.settle();
    expect(a.head().buttons).toMatchObject([{ id: "pause" }, { id: "stop", primary: true }]);
    await a.act("m", "stop");
    expect(a.tape!.calls).toEqual(["stop"]);
  });

  it("nimmt woanders auf: kein zweiter Start, kein Griff in die fremde Aufnahme", async () => {
    const a = open({ meeting: DONE });
    a.tape!.set({ recording: true, meetingID: "other" });
    await a.settle();
    expect(a.head()).toMatchObject({ buttons: [{ id: "start", label: "Continue recording", disabled: true }, { id: "play", disabled: true }], notes: [{ text: "Another meeting is recording." }] });
    for (const what of ["start", "pause", "stop"]) await a.act("m", what);
    expect(await a.act("m", "play")).toEqual({ say: "Stop the recording first. Then this plays." });
    expect(a.tape!.calls).toEqual([]);
  });

  it("lässt nichts klingen, sobald eine Aufnahme gewollt ist, und beginnt sie nur einmal", async () => {
    const a = open({ meeting: DONE }), tape = a.tape!;
    let go = () => {};
    tape.host.start = async () => { tape.calls.push("start"); await new Promise<void>((done) => { go = done; }); };
    expect(a.things.sounds()).toBe(true);
    const first = a.act("m", "start");
    await a.act("m", "start");
    expect(a.things.sounds()).toBe(false);
    expect(await a.act("m", "play")).toEqual({ say: "Stop the recording first. Then this plays." });
    tape.set({ recording: true, meetingID: "m" });
    go();
    await first;
    expect([a.things.sounds(), tape.calls]).toEqual([false, ["start"]]);
    tape.set({ recording: false });
    expect(a.things.sounds()).toBe(true);
  });

  it("zeigt das Transkript in Stücken, nach der Zeit, und spielt ab einer Stelle", async () => {
    const a = open({ meeting: DONE, more: TALK });
    expect(a.shape()).toEqual(["Before", "m", "t1", "t2"]);
    expect(a.card("t1")!.rows).toEqual([{ id: "0:1", title: "Morning.", detail: "Ada", color: "blue", end: "0:00" }, { id: "3:2", title: "Hi.", detail: "Bo", end: "0:03" }]);
    expect(a.card("t2")!.rows).toEqual([{ id: "6:3", title: "How are you?", end: "0:06" }, { id: "60:4", title: "Fine.", detail: "Unknown", end: "1:00" }]);
    expect(a.head().voices!.map((v) => v.label)).toEqual(["Ada", "Bo", "Unknown"]);
    await a.act("t2", "row", "60:4");
    expect(a.tape!.calls).toEqual(["play 60"]);
    a.tape!.set({ playback: { meetingID: "m", from: 60, position: 61, playing: true } });
    await a.settle();
    expect(a.head()).toMatchObject({ playing: { label: "Playing" }, buttons: [{ id: "start" }, { id: "hush", label: "Stop playback" }] });
    expect(a.card("t2")!.rows!.map((r) => r.on)).toEqual([undefined, true]);
    // Was nicht spielt, lässt sich nicht anhalten, nur noch einmal versuchen.
    a.tape!.set({ playback: { meetingID: "m", from: 60, position: 60, playing: false, error: "Can't play the recording." } });
    await a.settle();
    expect(a.head()).toMatchObject({ playing: { problem: "Can't play the recording." }, buttons: [{ id: "start" }, { id: "play", label: "Play recording" }] });
    await a.act("m", "voice", "s2");
    expect(a.forms).toEqual([{ kind: "speaker", id: "m", speaker: "s2" }]);
  });

  it("wechselt den Reiter von selbst, aber nicht unter einer Hand, die schreibt", async () => {
    const add = (a: ReturnType<typeof open>) => a.store.transact("Words", (tx) => { for (const r of TALK) tx.put(r as never); });
    const a = open({ more: [block("n", "text", "a0", "b:ns", undefined, "Budget")] });
    add(a);
    await a.settle();
    expect(a.head().tab).toBe("transcript");
    const b = open({ more: [block("n", "text", "a0", "b:ns", undefined, "Budget")] });
    b.edit({ op: "text", from: 9, to: 9, insert: "A" });
    add(b);
    await b.settle();
    expect(b.shape()).toEqual(["Before", "m", "ABudget", "ns"]);
    await b.act("m", "tab", "summary");
    expect(b.card("ss")).toMatchObject({ look: "meetingFoot", meeting: { buttons: [{ id: "summarize", label: "Generate summary", primary: true }] } });
  });

  it("löscht, färbt und verschiebt über Notizen hinweg nie das Transkript", async () => {
    const a = open({ meeting: DONE, more: TALK });
    a.edit({ op: "delete", from: 7, to: 12 });
    a.edit({ op: "color", from: 9, to: 12, color: "red" });
    a.edit({ op: "duplicate", from: 9, to: 10 });
    a.edit({ op: "down", from: 9, to: 10 });
    await a.settle();
    // Kopf und alle Stücke waren gewählt: die Besprechung geht als Ganzes, und „Rückgängig“ bringt sie zurück.
    expect(a.shape()).toEqual(["Before"]);
    a.edit({ op: "undo" });
    expect(a.shape()).toEqual(["Before", "m", "t1", "t2"]);
    a.edit({ op: "delete", from: 9, to: 12 });
    a.edit({ op: "color", from: 9, to: 12, color: "red" });
    expect(a.shape()).toEqual(["Before", "m", "t1", "t2"]);
    expect(a.store.blocks.get("t1")!.props!.color).toBeUndefined();
  });

  it("hält nur die eigene Wiedergabe an und sagt beim Löschen, worauf es wartet", async () => {
    const a = open({ meeting: DONE!, more: TALK });
    a.tape!.set({ playback: { meetingID: "other", from: 0, position: 1, playing: true } });
    await a.act("m", "hush");
    expect(a.tape!.calls).not.toContain("hush");
    a.tape!.set({ playback: { meetingID: "m", from: 0, position: 1, playing: true }, processing: ["m"] });
    await a.act("m", "hush");
    expect(a.tape!.calls).toContain("hush");
    expect((await a.act("m", "delete"))!.say).toContain("still being transcribed");
  });

  it("ist ohne Rechte und ohne Aufnahmegerät nur zu lesen", async () => {
    const a = open({ meeting: { ...DONE!, context: [{ id: "c", kind: "page", pageID: "Q", title: "Agenda" }] as never }, more: TALK, readOnly: true, tape: null });
    const head = a.head();
    expect([head.buttons, head.add, a.card("m")!.taps, a.card("m")!.menu, a.card("t1")!.taps]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(head.notes).toEqual([{ text: "Recording works in the Based app." }]);
    await a.act("m", "chip", "c");
    await a.act("m", "remove", "c");
    await a.act("m", "tap");
    expect([a.opened, a.forms, meetingInfo(a.store, "m")!.context!.length]).toEqual([["Q"], [], 1]);
    await a.act("m", "tab", "notes");
    expect(a.card("ns")!.meeting!.notes).toEqual([{ text: "No notes." }]);
    expect(open({ readOnly: true }).card("ns")!.meeting!.notes).toEqual([{ text: "No notes." }]);
  });

  it("löscht keine Besprechung, deren Aufnahme gerade beginnt", async () => {
    const a = open();
    let go = () => {};
    a.tape!.host.start = () => new Promise<void>((done) => { go = done; });
    const first = a.act("m", "start");
    expect((await a.act("m", "delete")).say).toContain("Stop the recording first");
    expect(a.store.blocks.get("m")!.trashedAt).toBeUndefined();
    go();
    await first;
    expect(await a.act("m", "delete")).toEqual({});
    expect(a.shape()).toEqual(["Before"]);
  });

  it("bestellt ein Transkript nur einmal und bietet es nur an einer Stelle an", async () => {
    const a = open({ meeting: { ...DONE!, error: "Transcription failed: offline" } as never }), tape = a.tape!;
    await a.act("m", "tab", "transcript");
    const actions = () => [...a.head().notes ?? [], ...a.head().under ?? []].flatMap((n) => (n.action ? [n.action.label] : []));
    expect(actions()).toEqual(["Try again"]);
    expect(a.head().under).toEqual([{ text: "This recording has no transcript yet." }]);
    let go = () => {};
    tape.host.transcribeNow = async () => { tape.calls.push("transcribe"); await new Promise<void>((done) => { go = done; }); };
    await a.act("m", "transcribe");
    await a.act("m", "transcribe");
    expect(tape.calls).toEqual(["transcribe"]);
    go();
    await a.settle();
    await a.settle();
    await a.act("m", "transcribe");
    expect(tape.calls).toEqual(["transcribe", "transcribe"]);
  });

  it("zeigt während der ersten Zusammenfassung nur, dass sie entsteht", async () => {
    const a = open({ meeting: DONE, more: TALK });
    a.store.transact("Drop", (tx) => tx.remove("block:ss"));
    await a.act("m", "tab", "summary");
    expect(a.head().under).toMatchObject([{ action: { id: "summarize" } }]);
    a.tape!.set({ summarizing: ["m"] });
    await a.settle();
    expect(a.head().under).toBeUndefined();
    expect(a.head().notes).toEqual([{ text: "Writing summary…" }]);
  });
});
