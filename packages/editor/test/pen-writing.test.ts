// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PictureStroke } from "../src/handwriting/picture.js";
import { PEN_PAUSE_MS, PenWriting } from "../src/handwriting/penWriting.js";
import type { HandwritingReader } from "../src/handwriting/reader.js";

const at = (x: number, y: number): PictureStroke => ({ width: 2, sim: false, points: [{ x, y, p: 0.5 }, { x: x + 20, y: y + 10, p: 0.5 }] });

function setup(answers: (string | Error | Promise<string>)[], o: { approved?: string[]; ready?: Awaited<ReturnType<HandwritingReader["readiness"]>> } = {}) {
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
  const pen = new PenWriting({ reader, approved: (id) => approved.includes(id), approve: (id) => void approved.push(id) },
    (s) => { strokes = s.length; return { mimeType: "image/png", data: "x" }; }, (target, text) => void inserted.push([target, text]), () => { idle++; });
  const write = (s: PictureStroke, target?: string) => { pen.begin(); pen.end(s, target); };
  return { pen, sent, inserted, approved, write, idle: () => idle };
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
});
