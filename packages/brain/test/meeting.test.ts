// BSD-226: Aufnahmedienst der Meeting-Notizen mit Fake-Aufnahme, festem Transkript und ScriptedEngine.
import { describe, expect, it } from "vitest";
import {
  createMeeting, findMeetingSection, meetingInfo, meetingSummaryTexts, meetingTranscript, replaceTranscript, MemoryPersistence, citations, micLostNote, recordingCutNote, updateMeeting, WorkspaceStore,
  type AudioTrackRole,
} from "@based/core";
import {
  buildMeetingSummaryPrompt, FixedTranscriber, MeetingRecorder, MIC_HINT_MAC, ScriptedEngine, stripFence, type AudioCapture, type AudioChunk, type CaptureOptions,
  type CapturedTrack, type SavedAudio,
} from "../src/index.js";

class FakeCapture implements AudioCapture {
  t = 0;
  paused = false;
  get target() { return this.opts.meeting; }
  constructor(readonly roles: AudioTrackRole[], private readonly opts: CaptureOptions, readonly warning?: string) {}
  end() { this.opts.onEnded?.(); }
  advance(seconds: number) {
    const start = this.t;
    if (!this.paused) this.t += seconds;
    for (const role of this.roles) {
      const c: AudioChunk = { role, start, end: this.t, data: "bytes" };
      this.opts.onChunk(c);
    }
  }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  elapsed() { return this.t; }
  stop(): Promise<CapturedTrack[]> {
    return Promise.resolve(this.roles.map((role) => ({ role, data: "audio-" + role, mime: "audio/webm", duration: this.t, name: role + ".webm" })));
  }
}

const LINES = [
  { start: 0.5, end: 2, text: "Welcome everyone.", speaker: "me" },
  { start: 3, end: 5, text: "The release ships on Friday.", speaker: "others" },
];

function setup(opts: { transcriber?: boolean; engine?: ScriptedEngine; roles?: AudioTrackRole[]; defer?: () => boolean } = {}) {
  let now = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", now: () => now });
  const m = createMeeting(store, { parent: "w", title: "Weekly" });
  let capture: FakeCapture | undefined;
  const saved: SavedAudio[] = [];
  const transcriber = new FixedTranscriber(LINES);
  const rec = new MeetingRecorder({
    capture: async (o) => (capture = new FakeCapture(opts.roles ?? ["microphone"], o)),
    saveAudio: async (t) => {
      const ref = { id: "asset-" + t.role, name: t.name, mime: t.mime };
      saved.push(ref);
      return ref;
    },
    loadAudio: async (a) => "loaded:" + a.id,
    transcriber: () => (opts.transcriber === false ? undefined : transcriber),
    engine: () => opts.engine,
    ...(opts.defer ? { deferTranscription: opts.defer } : {}),
    tickMs: 0,
  });
  return { store, m, rec, saved, transcriber, cap: () => capture!, tick: (d: number) => (now += d) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("MeetingRecorder", () => {
  it("BSD-226: Aufnahme hochladen – Spur „upload“ hinter dem Bisherigen, Transkript, nicht während der Aufnahme", async () => {
    const { store, m, rec, saved, cap } = setup();
    await rec.start(store, m);
    expect(await rec.importRecording(store, m, { data: "file", mime: "audio/mpeg", duration: 30, name: "call.mp3" })).toBe(false);
    cap().advance(4);
    await rec.stop();
    expect(await rec.importRecording(store, m, { data: "file", mime: "audio/mpeg", duration: 0, name: "broken.mp3" })).toBe(false);
    expect(rec.errorFor(m)).toMatch(/length/);
    expect(await rec.importRecording(store, m, { data: "file", mime: "audio/mpeg", duration: 30, name: "call.mp3" })).toBe(true);
    const info = meetingInfo(store, m)!;
    expect(info.tracks?.map((t) => [t.role, t.offset, t.duration])).toEqual([["microphone", 0, 4], ["upload", 4, 30]]);
    expect(saved[saved.length - 1]).toMatchObject({ id: "asset-upload", name: "call.mp3", mime: "audio/mpeg" });
    expect(info.duration).toBe(34);
    expect(info.status).toBe("done");
    expect(rec.errorFor(m)).toBeUndefined();
    expect(meetingTranscript(store, m).length).toBeGreaterThan(0);
  });


  it("Transkript fehlgeschlagen und wiederholt: der Grund steht einmal da und verschwindet, wenn es klappt", async () => {
    const { store, m, rec, transcriber } = setup();
    const final = transcriber.final.bind(transcriber);
    transcriber.final = () => Promise.reject(new Error("Transcription failed: HTTP 500"));
    await rec.importRecording(store, m, { data: "file", mime: "audio/mpeg", duration: 30, name: "call.mp3" });
    expect(meetingInfo(store, m)).toMatchObject({ status: "failed", error: "Transcription failed: HTTP 500" });
    expect(rec.errorFor(m)).toBe("Transcription failed: HTTP 500");
    transcriber.final = final;
    await rec.finalize(store, m, { force: true });
    expect(meetingInfo(store, m)?.status).toBe("done");
    expect(meetingInfo(store, m)?.error).toBeUndefined();
    expect(rec.errorFor(m)).toBeUndefined();
  });

  it("Start → Live-Transkript → Notiz mit Zeit → Stop → Spur gespeichert, finaler Durchlauf", async () => {
    const { store, m, rec, saved, cap, tick } = setup();
    await rec.start(store, m);
    expect(meetingInfo(store, m)?.status).toBe("recording");
    expect(meetingInfo(store, m)?.startedAt).toBe(1000);
    cap().advance(1);
    await flush();
    expect(meetingTranscript(store, m).map((s) => s.t)).toEqual(["Welcome everyone."]);
    cap().advance(3.2);
    tick(4);
    // Notiz schreiben (wie der Editor im Notiz-Abschnitt)
    const notes = findMeetingSection(store, m, "notes")!;
    store.transact("type", (tx) => tx.put({ kind: "block", data: { id: "n1", type: "text", parent: "b:" + notes, sk: "a0", createdAt: store.now(), updatedAt: store.now(), text: "Ship Friday" } }));
    await flush();
    expect(store.blocks.get("n1")?.props?.meetingTime).toBe(4.2);
    await rec.stop();
    const info = meetingInfo(store, m)!;
    expect(info.tracks).toEqual([{ role: "microphone", asset: saved[0], offset: 0, duration: 4.2 }]);
    expect(info.status).toBe("done");
    expect(info.engine).toBe("test.fixed");
    expect(meetingTranscript(store, m).map((s) => [s.id, s.t, s.sp])).toEqual([["t-0", "Welcome everyone.", "me"], ["t-1", "The release ships on Friday.", "others"]]);
    expect(info.speakers?.map((s) => s.name)).toEqual(["Me", "Others"]);
    expect(rec.getState().recording).toBe(false);
  });

  it("Feedback 18. 11.: der Zustand sagt, wie die Aufnahme zum Transkript kommt (live, nach dem Stop, später, gar nicht)", async () => {
    const live = setup();
    expect(live.rec.getState().transcription).toBe("off");
    await live.rec.start(live.store, live.m);
    expect(live.rec.getState().transcription).toBe("live");
    await live.rec.stop();
    expect(live.rec.getState().transcription).toBe("off");

    const deferred = setup({ defer: () => true });
    await deferred.rec.start(deferred.store, deferred.m);
    expect(deferred.rec.getState().transcription).toBe("deferred");
    await deferred.rec.stop();

    const none = setup({ transcriber: false });
    await none.rec.start(none.store, none.m);
    expect(none.rec.getState().transcription).toBe("off");
    await none.rec.stop();

    // Whisper auf dem Server: nur `final`, kein `live` → Transkript erst nach dem Stop
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    const m = createMeeting(store, { parent: "w" });
    const after = new MeetingRecorder({
      capture: async (o) => new FakeCapture(["microphone"], o),
      saveAudio: async (t) => ({ id: "a-" + t.role, name: t.name, mime: t.mime }),
      loadAudio: async () => "x",
      transcriber: () => ({ id: "test.final", final: async () => ({ segments: [] }) }),
      engine: () => undefined,
      tickMs: 0,
    });
    await after.start(store, m);
    expect(after.getState().transcription).toBe("after");
    await after.stop();
  });

  it("Feedback 14. 11.: später transkribieren (Akku) – kein Live-Transkript, Aufnahme gesichert, am Strom bzw. von Hand nachholen", async () => {
    let onBattery = true;
    const { store, m, rec, cap } = setup({ defer: () => onBattery });
    await rec.start(store, m);
    cap().advance(4);
    await flush();
    expect(meetingTranscript(store, m)).toEqual([]);
    await rec.stop();
    let info = meetingInfo(store, m)!;
    expect(info.tracks?.length).toBe(1);
    expect(info.status).toBe("done");
    expect(info.transcribePending).toBe(true);
    expect(meetingTranscript(store, m)).toEqual([]);
    // Ohne force wartet es weiter, solange der Host „später“ sagt
    await rec.finalize(store, m);
    expect(meetingInfo(store, m)!.transcribePending).toBe(true);
    onBattery = false;
    await rec.finalize(store, m);
    info = meetingInfo(store, m)!;
    expect(info.transcribePending).toBeUndefined();
    expect(meetingTranscript(store, m).map((s) => s.t)).toEqual(["Welcome everyone.", "The release ships on Friday."]);
    // Von Hand („Transcribe now“) auch auf Akku
    onBattery = true;
    const b = setup({ defer: () => onBattery });
    await b.rec.start(b.store, b.m);
    b.cap().advance(3);
    await b.rec.stop();
    expect(meetingInfo(b.store, b.m)!.transcribePending).toBe(true);
    await b.rec.finalize(b.store, b.m, { force: true });
    expect(meetingInfo(b.store, b.m)!.transcribePending).toBeUndefined();
    expect(meetingTranscript(b.store, b.m).length).toBe(2);
    // Sprachnotiz: Der Server war während der Umwandlung schneller, sein Text bleibt der einzige
    const c = setup({ defer: () => onBattery });
    await c.rec.start(c.store, c.m);
    c.cap().advance(3);
    await c.rec.stop();
    const going = c.rec.finalize(c.store, c.m, { force: true, first: true });
    replaceTranscript(c.store, c.m, [{ id: "server", s: 0, e: 3, t: "From the server" }], "whisper.cpp");
    await going;
    expect(meetingTranscript(c.store, c.m).map((s) => s.t)).toEqual(["From the server"]);
    expect(meetingInfo(c.store, c.m)).toMatchObject({ status: "done" });
    expect(meetingInfo(c.store, c.m)!.transcribePending).toBeUndefined();
  });

  it("Pause stempelt nicht; Mikrofon + Systemton als getrennte Spuren (Me/Others)", async () => {
    const { store, m, rec, saved, cap } = setup({ roles: ["microphone", "system"] });
    await rec.start(store, m, { systemAudio: true });
    expect(meetingInfo(store, m)?.speakers?.map((s) => s.id)).toEqual(["me", "others"]);
    rec.pause();
    expect(meetingInfo(store, m)?.status).toBe("paused");
    const notes = findMeetingSection(store, m, "notes")!;
    store.transact("type", (tx) => tx.put({ kind: "block", data: { id: "n1", type: "text", parent: "b:" + notes, sk: "a0", createdAt: 0, updatedAt: 0, text: "x" } }));
    await flush();
    expect(store.blocks.get("n1")?.props?.meetingTime).toBeUndefined();
    rec.resume();
    cap().advance(2);
    await rec.stop();
    expect(saved.map((s) => s.id)).toEqual(["asset-microphone", "asset-system"]);
    expect(meetingInfo(store, m)?.tracks?.map((t) => t.role)).toEqual(["microphone", "system"]);
  });

  it("ohne Transcriber: Aufnahme und Notizen funktionieren, kein Transkript", async () => {
    const { store, m, rec, cap } = setup({ transcriber: false });
    expect(rec.hasTranscriber()).toBe(false);
    await rec.start(store, m);
    cap().advance(2);
    await rec.stop();
    expect(meetingTranscript(store, m)).toEqual([]);
    expect(meetingInfo(store, m)?.status).toBe("done");
    expect(meetingInfo(store, m)?.tracks).toHaveLength(1);
  });

  it("Aufnahme verweigert: Fehler am Meeting, kein Status-Wechsel", async () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    const m = createMeeting(store, { parent: "w" });
    const err = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    const rec = new MeetingRecorder({ capture: () => Promise.reject(err), saveAudio: () => Promise.reject(new Error("x")), tickMs: 0 });
    await rec.start(store, m);
    expect(rec.getState().recording).toBe(false);
    expect(meetingInfo(store, m)?.status).toBe("ready");
    expect(meetingInfo(store, m)?.error).toBe("Microphone access is blocked. Allow it for this site in the browser settings.");
    // BSD-453: In der Mac-App gibt es keine „browser settings“ – der Host nennt den richtigen Ort.
    const m2 = createMeeting(store, { parent: "w" });
    const mac = new MeetingRecorder({ capture: () => Promise.reject(err), saveAudio: () => Promise.reject(new Error("x")), tickMs: 0, micBlockedHint: MIC_HINT_MAC });
    await mac.start(store, m2);
    expect(meetingInfo(store, m2)?.error).toBe("Microphone access is blocked. Allow it in System Settings → Privacy & Security → Microphone, then try again.");
  });

  it("Zusammenfassung über die Engine mit [m:ss]-Zitaten; Prompt enthält Transkript und Notizen", async () => {
    const engine = new ScriptedEngine({ script: [{ text: "```markdown\n## Summary\nRelease on Friday [0:03].\n\n## Action items\n- [ ] Me: Ship it [0:03]\n```" }], label: "Scripted" });
    const { store, m, rec, cap } = setup({ engine });
    await rec.start(store, m);
    cap().advance(4);
    await rec.stop();
    expect(buildMeetingSummaryPrompt(store, m)).toContain("[0:03] Others: The release ships on Friday.");
    await rec.summarize(store, m);
    expect(engine.requests[0]?.prompt).toContain("<transcript>");
    expect(engine.requests[0]?.system).toMatch(/meeting notes from a transcript/);
    const info = meetingInfo(store, m)!;
    expect(info.summary).toBe("done");
    expect(info.summaryEngine).toBe("Scripted");
    const texts = meetingSummaryTexts(store, m);
    expect(texts).toContain("Release on Friday [0:03].");
    expect(texts.flatMap((t) => citations(t).map((c) => c.seconds))).toEqual([3, 3]);
  });

  it("ohne Engine: Zusammenfassung 'unavailable'; Fehler der Engine landen am Meeting", async () => {
    const { store, m, rec } = setup();
    await rec.summarize(store, m);
    expect(meetingInfo(store, m)?.summary).toBe("unavailable");
    const failing = new ScriptedEngine({ script: [{ fail: "HTTP 401" }] });
    const s2 = setup({ engine: failing });
    await s2.rec.start(s2.store, s2.m);
    s2.cap().advance(4);
    await s2.rec.stop();
    await s2.rec.summarize(s2.store, s2.m);
    expect(meetingInfo(s2.store, s2.m)?.summary).toBe("failed");
    expect(meetingInfo(s2.store, s2.m)?.error).toBe("Summary failed: HTTP 401");
  });

  it("Transkription scheitert: eine Meldung ohne doppelten Vorsatz, die Aufnahme bleibt, der zweite Versuch räumt auf", async () => {
    let now = 1000, fail = true;
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", now: () => now++ });
    const m = createMeeting(store, { parent: "w", title: "Voice note — Dec 22, 2026, 12:42 PM", info: { status: "done", voiceNote: true,
      tracks: [{ role: "upload", asset: { id: "asset", name: "Voice note.webm", mime: "audio/webm" }, offset: 0, duration: 3 }] } });
    const good = new FixedTranscriber([{ start: 0, end: 2, text: "Abo-Kiste anbieten." }]);
    const rec = new MeetingRecorder({
      capture: async () => { throw new Error("unused"); },
      saveAudio: async () => ({ id: "asset", name: "x" }),
      loadAudio: async () => "bytes",
      transcriber: () => ({ id: "whisper.cpp (server)", final: async (...a: Parameters<typeof good.final>) => {
        if (fail) throw new Error("Transcription failed: whisper failed: error: failed");
        return good.final(...a);
      } }),
    });
    await rec.finalize(store, m);
    expect(meetingInfo(store, m)).toMatchObject({ status: "failed", error: "Transcription failed: whisper failed: error: failed" });
    expect(rec.errorFor(m)).toBe("Transcription failed: whisper failed: error: failed");
    expect(meetingInfo(store, m)?.tracks).toHaveLength(1);
    fail = false;
    await rec.finalize(store, m, { force: true });
    expect(rec.errorFor(m)).toBeUndefined();
    expect(meetingInfo(store, m)).toMatchObject({ status: "done" });
    expect(meetingInfo(store, m)?.error).toBeUndefined();
    expect(meetingTranscript(store, m).map((x) => x.t)).toEqual(["Abo-Kiste anbieten."]);
    expect(store.blocks.get(m)?.text).toBe("Abo-Kiste anbieten");
  });

  it("stripFence", () => {
    expect(stripFence("```markdown\n# A\n```")).toBe("# A");
    expect(stripFence("plain")).toBe("plain");
  });
});

describe("Abgerissene Aufnahme", () => {
  it("die Aufnahme sagt dem Host, zu welchem Meeting und ab wann ihre Stücke gehören", async () => {
    const { store, m, rec, cap } = setup({ transcriber: false });
    await rec.start(store, m);
    expect(cap().target).toEqual({ id: m, offset: 0 });
    cap().advance(4);
    await rec.stop();
    await rec.start(store, m);
    expect(cap().target).toEqual({ id: m, offset: 4 });
    await rec.stop();
  });

  it("der Hinweis, bis wohin sie reicht, bleibt nach dem Transkribieren stehen", async () => {
    const { store, m, rec, cap } = setup();
    await rec.start(store, m);
    cap().advance(6);
    await rec.stop();
    updateMeeting(store, m, (i) => { i.error = recordingCutNote("0:06"); i.transcribePending = true; });
    await rec.finalize(store, m, { force: true });
    expect(meetingInfo(store, m)).toMatchObject({ status: "done", error: recordingCutNote("0:06") });
    expect(meetingInfo(store, m)!.transcribePending).toBeUndefined();
    // Eine neue Aufnahme räumt ihn weg
    await rec.start(store, m);
    expect(meetingInfo(store, m)!.error).toBeUndefined();
    await rec.stop();
  });
});

describe("MeetingRecorder: Start und Mikrofon (Prüfung 26.12.2026)", () => {
  it("zweimal Record, während noch nach dem Mikrofon gefragt wird: eine Aufnahme", async () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    const m = createMeeting(store, { parent: "w" });
    let asked = 0, allow = () => {};
    const rec = new MeetingRecorder({
      capture: async (o) => { asked += 1; await new Promise<void>((r) => { allow = r; }); return new FakeCapture(["microphone"], o); },
      saveAudio: async (t) => ({ id: "a", name: t.name, mime: t.mime }), tickMs: 0,
    });
    const first = rec.start(store, m), second = rec.start(store, m);
    await second;
    await expect.poll(() => asked).toBe(1);
    allow();
    await first;
    expect(rec.getState().recording).toBe(true);
    await rec.stop();
    // Danach geht ein neuer Start wieder.
    const again = rec.start(store, m);
    await expect.poll(() => asked).toBe(2);
    allow();
    await again;
    expect(rec.getState().recording).toBe(true);
    await rec.stop();
  });

  it("Mikrofon abgezogen: die Aufnahme endet, das Bisherige ist gesichert, und der Block sagt warum", async () => {
    const { rec, store, m, cap, saved } = setup({ transcriber: false });
    await rec.start(store, m);
    cap().advance(12);
    cap().end();
    await expect.poll(() => meetingInfo(store, m)?.status).toBe("done");
    expect(rec.getState().recording).toBe(false);
    expect(saved).toHaveLength(1);
    expect(meetingInfo(store, m)).toMatchObject({ duration: 12, error: micLostNote("0:12") });
  });
});
