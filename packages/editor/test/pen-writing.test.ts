// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooMuchInk, type PictureStroke } from "../src/handwriting/picture.js";
import { CHECK_LIMIT_MS, LOCAL_READ_LIMIT_MS, PEN_PAUSE_MS, PenWriting, READ_LIMIT_MS, type PenBatch, type PenInkStore } from "../src/handwriting/penWriting.js";
import type { HandwritingReader } from "../src/handwriting/reader.js";

const at = (x: number, y: number): PictureStroke => ({ width: 2, sim: false, points: [{ x, y, p: 0.5 }, { x: x + 20, y: y + 10, p: 0.5 }] });

/** Ablage auf dem Gerät, wie apps/web/src/shell/penInk.ts sie führt: `kept` überlebt das Schließen der Seite. */
function device(room = true) {
  const box: { kept: readonly PenBatch[]; clear: () => void } = { kept: [], clear: () => undefined };
  const ink: PenInkStore = {
    open: ({ found, cleared }) => {
      box.clear = () => { box.kept = []; cleared(); };
      if (box.kept.length) found(box.kept);
      return { save: (b) => { if (room) box.kept = b; return room; }, close: () => undefined };
    },
    keep: (b) => { box.kept = [...box.kept, ...b]; },
  };
  return { box, ink };
}

function setup(answers: (string | Error | Promise<string>)[], o: { approved?: string[]; ready?: Awaited<ReturnType<HandwritingReader["readiness"]>> | Promise<never>; ink?: PenInkStore; picture?: () => never } = {}) {
  const undos: { undo: () => void; valid: () => boolean }[] = [];
  const sent: { id: string; strokes: number; signal: AbortSignal }[] = [], inserted: [string | undefined, string][] = [], approved = o.approved ?? ["m1"];
  let strokes = 0, idle = 0;
  const reader: HandwritingReader = {
    readiness: async () => o.ready ?? { ready: true, id: "m1", model: "Model A", local: false },
    read: async (_, id, signal) => {
      sent.push({ id, strokes, signal });
      const next = answers.shift() ?? "";
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const pen = new PenWriting({ reader, approved: (id) => approved.includes(id), approve: (id) => void approved.push(id), ink: o.ink, discarded: (undo, valid) => void undos.push({ undo, valid }) },
    (s) => { o.picture?.(); strokes = s.length; return { mimeType: "image/png", data: "x" }; }, (target, text) => void inserted.push([target, text]), () => { idle++; });
  const write = (s: PictureStroke, target?: string) => { pen.begin(); pen.end(s, target); };
  return { pen, sent, inserted, undos, approved, write, idle: () => idle };
}
const pause = () => vi.advanceTimersByTimeAsync(PEN_PAUSE_MS);

describe("Mit dem Stift in Text schreiben", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("liest erst nach der Pause, und weitere Striche schieben sie hinaus", async () => {
    const { pen, sent, inserted, write, idle } = setup(["Tee kaufen"]);
    write(at(0, 0), "b1");
    await vi.advanceTimersByTimeAsync(PEN_PAUSE_MS - 100);
    pen.begin();
    await pause();
    expect(sent).toHaveLength(0); // der Stift liegt noch auf
    pen.end(at(30, 0), "b1");
    await pause();
    expect(sent).toMatchObject([{ id: "m1", strokes: 2 }]);
    expect(inserted).toEqual([["b1", "Tee kaufen"]]);
    expect([pen.pending, pen.state.step, idle()]).toEqual([false, "idle", 1]);
  });
  it("sendet nichts, bis dieses Modell erlaubt ist; ein anderes fragt neu", async () => {
    const { pen, sent, approved, write } = setup(["Hallo"], { approved: ["m0"] });
    write(at(0, 0), "b1");
    await pause();
    expect(pen.state).toEqual({ step: "ask", id: "m1", model: "Model A", local: false });
    expect(sent).toHaveLength(0);
    pen.allow();
    await vi.runAllTimersAsync();
    expect(approved).toEqual(["m0", "m1"]);
    expect(sent).toHaveLength(1);
  });
  it("teilt nach Blöcken; ein i-Punkt neben der Zeile gehört zur Schrift", async () => {
    const { pen, inserted, write } = setup(["eins", "zwei"]);
    write(at(0, 100), "b1");
    write(at(5, 80), "b0");
    write(at(0, 300), "b2");
    expect(pen.batches.map((b) => [b.target, b.strokes.length])).toEqual([["b1", 2], ["b2", 1]]);
    await pause();
    await pause();
    expect(inserted).toEqual([["b1", "eins"], ["b2", "zwei"]]);
  });
  it("was während des Lesens dazukommt, wird ein eigener Stapel und kommt danach", async () => {
    let answer!: (t: string) => void;
    const { pen, sent, inserted, write } = setup([new Promise((r) => { answer = r; }), "zwei"]);
    write(at(0, 0), "b1");
    await pause();
    write(at(30, 0), "b1");
    await pause();
    expect(sent).toHaveLength(1);
    answer("eins");
    await vi.advanceTimersByTimeAsync(0);
    expect(pen.batches).toHaveLength(1);
    await pause();
    expect(inserted).toEqual([["b1", "eins"], ["b1", "zwei"]]);
  });
  it("Unleserliches steht erst zur Prüfung da", async () => {
    const { pen, inserted, write } = setup(["Ruf [?] an"]);
    write(at(0, 0), "b1");
    await pause();
    expect(pen.state).toEqual({ step: "unclear", model: "Model A", text: "Ruf [?] an" });
    expect(inserted).toEqual([]);
    pen.accept();
    expect(inserted).toEqual([["b1", "Ruf [?] an"]]);
  });
  it.each([["Fehler", new Error("HTTP 529"), "HTTP 529"], ["leere Antwort", "", "Model A found no handwriting here."]])("%s: die Tinte bleibt, „Try again“ liest sie noch einmal", async (_, first, message) => {
    const { pen, inserted, write } = setup([first, "Hallo"]);
    write(at(0, 0), "b1");
    await pause();
    expect(pen.state).toEqual({ step: "stuck", message });
    expect(pen.batches).toHaveLength(1);
    pen.again();
    await vi.runAllTimersAsync();
    expect(inserted).toEqual([["b1", "Hallo"]]);
  });
  it("offline steht der Grund da, und nichts geht hinaus", async () => {
    const { pen, sent, write } = setup([], { ready: { ready: false, reason: "You’re offline." } });
    write(at(0, 0), "b1");
    await pause();
    expect(pen.state).toEqual({ step: "stuck", message: "You’re offline." });
    expect(sent).toHaveLength(0);
  });
  it("Verwerfen bricht das Lesen ab, eine späte Antwort ändert nichts", async () => {
    let answer!: (t: string) => void;
    const { pen, sent, inserted, write } = setup([new Promise((r) => { answer = r; })]);
    write(at(0, 0), "b1");
    await pause();
    pen.discard();
    expect(sent[0]!.signal.aborted).toBe(true);
    answer("zu spät");
    await vi.runAllTimersAsync();
    expect([inserted, pen.pending]).toEqual([[], false]);
  });
  it("Seite verlassen: Geschriebenes wird noch gelesen, aber niemand mehr gefragt", async () => {
    const ok = setup(["Hallo"]);
    ok.write(at(0, 0), "b1");
    ok.pen.leave();
    await vi.runAllTimersAsync();
    expect([ok.inserted, ok.idle()]).toEqual([[["b1", "Hallo"]], 1]);
    const asks = setup(["Hallo"], { approved: [] });
    asks.write(at(0, 0), "b1");
    asks.pen.leave();
    await vi.runAllTimersAsync();
    expect([asks.sent.length, asks.inserted.length, asks.idle()]).toEqual([0, 0, 1]);
  });

  it("was offen ist, bleibt auf dem Gerät und steht beim Zurückkommen wieder da, ohne dass etwas gesendet wird", async () => {
    for (const first of [{ ready: { ready: false as const, reason: "You’re offline." } }, { approved: [] }]) {
      const { box, ink } = device(), away = setup([], { ...first, ink });
      away.pen.enter();
      away.write(at(0, 0), "b1");
      await pause();
      away.pen.leave();
      expect(away.pen.pending).toBe(false);
      expect(box.kept).toMatchObject([{ target: "b1", strokes: [at(0, 0)] }]);
      const back = setup(["Hallo"], { ink });
      back.pen.enter();
      expect(back.pen.state).toEqual({ step: "stuck", message: "This handwriting is not text yet." });
      await vi.runAllTimersAsync();
      expect(back.sent).toHaveLength(0);
      back.pen.again();
      await vi.runAllTimersAsync();
      expect(back.inserted).toEqual([["b1", "Hallo"]]);
      expect(box.kept).toEqual([]);
    }
  });
  it("ein Anbieterfehler beim Verlassen lässt die Tinte auf dem Gerät", async () => {
    const { box, ink } = device(), { pen, write, inserted } = setup([new Error("HTTP 529")], { ink });
    pen.enter();
    write(at(0, 0), "b1");
    pen.leave();
    await vi.runAllTimersAsync();
    expect([inserted, box.kept.length, pen.pending]).toEqual([[], 1, false]);
  });
  it("Gelesenes mit [?] steht beim Verlassen auf der Seite, auch wenn es noch gelesen wurde", async () => {
    let answer!: (t: string) => void;
    for (const wait of [true, false]) {
      const { box, ink } = device(), { pen, write, inserted, idle } = setup([wait ? "Ruf [?] an" : new Promise((r) => { answer = r; })], { ink });
      pen.enter();
      write(at(0, 0), "b1");
      await pause();
      pen.leave();
      if (!wait) answer("Ruf [?] an");
      await vi.runAllTimersAsync();
      expect([inserted, box.kept, idle()]).toEqual([[["b1", "Ruf [?] an"]], [], 1]);
    }
  });
  it("schon Gelesenes übersteht ein Neuladen und wird nicht noch einmal gesendet", async () => {
    const { box, ink } = device(), first = setup(["Ruf [?] an"], { ink });
    first.pen.enter();
    first.write(at(0, 0), "b1");
    await pause(); // und jetzt weg, ohne `leave`
    expect(box.kept).toHaveLength(1);
    const back = setup([], { ink });
    back.pen.enter();
    expect(back.pen.state).toEqual({ step: "unclear", model: "Model A", text: "Ruf [?] an" });
    back.pen.accept();
    expect([back.inserted, back.sent.length]).toEqual([[["b1", "Ruf [?] an"]], 0]);
  });
  it.each([["beim Lesen", false, READ_LIMIT_MS], ["beim Lesen auf dem Gerät", true, LOCAL_READ_LIMIT_MS]])("antwortet das Modell %s nicht, ist nach einer Weile Schluss und die Tinte bleibt", async (_, local, limit) => {
    const { pen, write, sent } = setup([new Promise(() => undefined)], { ready: { ready: true, id: "m1", model: "Model A", local } });
    write(at(0, 0), "b1");
    await pause();
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(pen.state.step).toBe("reading");
    await vi.advanceTimersByTimeAsync(1);
    expect(pen.state).toEqual({ step: "stuck", message: expect.stringContaining("did not answer in time") });
    expect([sent[0]!.signal.aborted, pen.batches.length]).toEqual([true, 1]);
  });
  it("auch die Frage nach dem Modell hat ein Limit", async () => {
    const { pen, write } = setup([], { ready: new Promise<never>(() => undefined) });
    write(at(0, 0), "b1");
    await pause();
    expect(pen.state.step).toBe("checking");
    await vi.advanceTimersByTimeAsync(CHECK_LIMIT_MS);
    expect([pen.state.step, pen.batches.length]).toEqual(["stuck", 1]);
  });
  it("„Stop“ bricht ab, die Tinte bleibt, eine späte Antwort ändert nichts", async () => {
    let answer!: (t: string) => void;
    const { pen, sent, inserted, write } = setup([new Promise((r) => { answer = r; }), "Hallo"]);
    write(at(0, 0), "b1");
    await pause();
    pen.halt();
    expect(sent[0]!.signal.aborted).toBe(true);
    answer("zu spät");
    await vi.runAllTimersAsync();
    expect([pen.state, inserted]).toEqual([{ step: "stuck", message: "Stopped. This handwriting is not text yet." }, []]);
    pen.again();
    await vi.runAllTimersAsync();
    expect(inserted).toEqual([["b1", "Hallo"]]);
  });
  it("„Discard“ lässt sich zurücknehmen, auch auf einer inzwischen geschlossenen Seite", async () => {
    const { box, ink } = device(), { pen, write, undos } = setup([], { approved: [], ink });
    pen.enter();
    write(at(0, 0), "b1");
    await pause();
    pen.discard();
    expect([pen.pending, box.kept]).toEqual([false, []]);
    expect(undos[0]!.valid()).toBe(true);
    undos[0]!.undo();
    expect([pen.batches.length, pen.state.step, box.kept.length]).toEqual([1, "stuck", 1]);
    pen.discard();
    pen.leave();
    undos[1]!.undo();
    expect(box.kept).toHaveLength(1);
  });
  it("beim Abmelden oder Löschen ist alles weg, und Verworfenes kommt nicht wieder", async () => {
    const { box, ink } = device(), { pen, write, undos } = setup([], { approved: [], ink });
    pen.enter();
    write(at(0, 0), "b1");
    write(at(0, 300), "b2");
    await pause();
    pen.discard();
    box.clear();
    expect([pen.pending, pen.state.step, undos[0]!.valid()]).toEqual([false, "idle", false]);
  });
  it("sagt, wenn das Gerät nichts behalten kann", () => {
    const { pen, write } = setup([], { ink: device(false).ink });
    pen.enter();
    write(at(0, 0), "b1");
    expect(pen.unkept).toBe(true);
  });
  it("spricht bei zu viel Schrift nicht von einer Auswahl", async () => {
    const { pen, write } = setup([], { picture: () => { throw new TooMuchInk(); } });
    write(at(0, 0), "b1");
    await pause();
    expect(pen.state).toEqual({ step: "stuck", message: "This is too much handwriting for one picture. Write less before you pause." });
  });
});
