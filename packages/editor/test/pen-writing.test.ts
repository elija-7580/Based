// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooMuchInk, type PictureStroke } from "../src/handwriting/picture.js";
import { CHECK_LIMIT_MS, LOCAL_READ_LIMIT_MS, PEN_PAUSE_MS, PenWriting, READ_LIMIT_MS, type PenBatch, type PenInkStore } from "../src/handwriting/penWriting.js";
import type { HandwritingReader } from "../src/handwriting/reader.js";

const at = (x: number, y: number): PictureStroke => ({ width: 2, sim: false, points: [{ x, y, p: 0.5 }, { x: x + 20, y: y + 10, p: 0.5 }] });

/** Ablage auf dem Gerät, wie apps/web/src/shell/penInk.ts sie führt: `kept` überlebt das Schließen der Seite. */
function device(room = true) {
  type Session = Parameters<PenInkStore["open"]>[0] & { away: boolean };
  const open = new Set<Session>();
  const box = {
    kept: [] as readonly PenBatch[],
    clear: () => { box.kept = []; for (const s of [...open]) s.cleared(); },
    /** Das Fenster ist weg, ohne dass die Seite zuging. */
    crash: () => open.clear(),
  };
  const ink: PenInkStore = {
    open: (on) => {
      for (const s of [...open]) if (s.away) s.reopened();
      const me: Session = { ...on, away: false };
      if (box.kept.length && !open.size) on.found(box.kept);
      open.add(me);
      return {
        save: (b) => { if (room && open.has(me)) box.kept = b; return room; },
        away: (is) => { me.away = is; return [...open].some((s) => s !== me && !s.away); },
        close: () => {
          open.delete(me);
          const other = [...open].find((s) => !s.away);
          if (other && box.kept.length) other.found(box.kept);
        },
      };
    },
    keep: (b) => { box.kept = [...box.kept, ...b]; },
  };
  return { box, ink };
}

function setup(answers: (string | Error | Promise<string>)[], o: { approved?: string[]; ready?: Awaited<ReturnType<HandwritingReader["readiness"]>> | Promise<never>; ink?: PenInkStore; picture?: () => never; writable?: () => boolean } = {}) {
  const undos: { undo: () => void; valid: () => boolean }[] = [];
  const sent: { id: string; strokes: number; signal: AbortSignal }[] = [], inserted: [string | undefined, string][] = [], approved = o.approved ?? ["m1"];
  const watching = new Set<() => void>();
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
  const pen = new PenWriting({ reader, approved: (id) => approved.includes(id), approve: (id) => void approved.push(id), ink: o.ink, writable: o.writable, watch: (f) => { watching.add(f); return () => { watching.delete(f); }; }, discarded: (undo, valid) => void undos.push({ undo, valid }) },
    (s) => { o.picture?.(); strokes = s.length; return { mimeType: "image/png", data: "x" }; }, (target, text) => void inserted.push([target, text]), () => { idle++; });
  const write = (s: PictureStroke, target?: string) => { pen.begin(); pen.end(s, target); };
  /** Die Zustimmung gilt ab jetzt nur noch für `models`. */
  const allowOnly = (...models: string[]) => { approved.splice(0, approved.length, ...models); for (const f of [...watching]) f(); };
  return { pen, sent, inserted, undos, approved, write, allowOnly, idle: () => idle };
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
    box.crash();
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

/**
 * Die Tabelle aus dem PR (BSD-268): was mit der Tinte geschieht, wenn sich die Seite oder die Zustimmung ändert, während
 * sie wartet, gelesen wird, unklar gelesen ist oder nicht gelesen werden konnte. Jede Zeile läuft durch alle vier Stände.
 */
describe("Übergänge der Seite", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const STANDS = ["wartend", "beim Lesen", "unklar", "nach Fehler"] as const;
  type Stand = (typeof STANDS)[number];
  const TEXT = "Ruf [?] an";
  /** Eine offene Seite mit Tinte in diesem Stand. `answer`: Das Modell antwortet jetzt doch. */
  async function at4(stand: Stand) {
    const page = { open: true }, { box, ink } = device();
    let answer: (t: string) => void = () => undefined;
    const held = new Promise<string>((r) => { answer = r; });
    const first = { wartend: "Hallo", "beim Lesen": held, unklar: TEXT, "nach Fehler": new Error("HTTP 529") }[stand];
    const w = setup([first, "Zweite Antwort"], { ink, writable: () => page.open });
    w.pen.enter();
    w.write(at(0, 0), "b1");
    if (stand !== "wartend") await pause();
    expect(w.pen.state.step).toBe({ wartend: "idle", "beim Lesen": "reading", unklar: "unclear", "nach Fehler": "stuck" }[stand]);
    const before = w.sent.length;
    /** Alles zu Ende laufen lassen, auch eine späte Antwort. */
    const settle = async () => { await vi.runAllTimersAsync(); answer("Hallo"); await vi.runAllTimersAsync(); };
    /** Die Seite geht (wieder) auf. */
    const back = () => { const b = setup([], { ink, writable: () => page.open }); b.pen.enter(); return b; };
    return { ...w, page, box, settle, back, sentSince: () => w.sent.length - before };
  }
  /** Die Tinte steht da und wartet auf eine Entscheidung; gesendet wurde dafür nichts. */
  const shown = (b: ReturnType<typeof setup>, stand: Stand) => {
    expect(b.pen.batches).toMatchObject([{ target: "b1", strokes: [at(0, 0)] }]);
    expect(b.pen.state).toEqual(stand === "unklar" ? { step: "unclear", model: "Model A", text: TEXT } : { step: "stuck", message: "This handwriting is not text yet." });
    expect(b.sent).toHaveLength(0);
  };

  for (const stand of STANDS) describe(stand, () => {
    it.each(["gesperrt und entsperrt", "Papierkorb und wiederhergestellt"])("%s: nichts geht hinaus oder hinein, danach steht die Tinte wieder da", async () => {
      const w = await at4(stand);
      w.page.open = false;
      w.pen.leave(); // die Schicht verschwindet mit dem Recht zu schreiben
      await w.settle();
      expect([w.sentSince(), w.inserted, w.pen.pending, w.box.kept.length]).toEqual([0, [], false, 1]);
      if (stand === "beim Lesen") expect(w.sent[0]!.signal.aborted).toBe(true);
      w.page.open = true;
      shown(w.back(), stand);
    });

    it("gesperrt, während die Schicht noch steht: ebenso, und danach ohne zweites Senden", async () => {
      const w = await at4(stand);
      w.page.open = false;
      if (stand === "unklar") w.pen.accept();
      if (stand === "nach Fehler") w.pen.again();
      if (stand === "beim Lesen") await w.settle(); else await pause();
      expect([w.inserted, w.pen.batches.length, w.box.kept.length]).toEqual([[], 1, 1]);
      expect(w.sentSince()).toBe(0);
      if (stand === "beim Lesen") return; // ohne Antwort abgelaufen
      expect(w.pen.state).toEqual({ step: "stuck", message: "This page cannot be changed right now. Your handwriting is still here." });
      w.page.open = true;
      w.pen.again();
      await vi.runAllTimersAsync();
      if (stand === "unklar") { // gelesen ist es schon
        expect([w.sentSince(), w.pen.state.step]).toEqual([0, "unclear"]);
        w.pen.accept();
      }
      expect(w.inserted).toEqual([["b1", { wartend: "Hallo", unklar: TEXT, "nach Fehler": "Zweite Antwort" }[stand]]]);
    });

    it("endgültig gelöscht oder abgemeldet: alles weg", async () => {
      const w = await at4(stand);
      w.page.open = false;
      w.box.clear();
      expect([w.pen.pending, w.pen.state.step]).toEqual([false, "idle"]);
      w.pen.leave();
      await w.settle();
      expect([w.sentSince(), w.inserted, w.box.kept]).toEqual([0, [], []]);
      expect(w.back().pen.pending).toBe(false);
    });

    it("verlassen: Geschriebenes wird Text, nach einem Fehler bleibt es auf dem Gerät", async () => {
      const w = await at4(stand);
      w.pen.leave();
      if (stand === "beim Lesen") expect(w.pen.pending).toBe(true);
      await vi.advanceTimersByTimeAsync(10);
      if (stand === "beim Lesen") await w.settle(); else await vi.runAllTimersAsync();
      if (stand === "nach Fehler") { expect([w.inserted, w.box.kept.length]).toEqual([[], 1]); return shown(w.back(), stand); }
      if (stand === "beim Lesen") return; // siehe „gleich zurück“ und den Test darunter
      expect([w.inserted, w.box.kept]).toEqual([[["b1", stand === "unklar" ? TEXT : "Hallo"]], []]);
    });

    it("verlassen und gleich zurück: Die Tinte ist sofort da, oder ihr Text", async () => {
      const w = await at4(stand);
      w.pen.leave();
      const b = w.back();
      if (stand === "unklar") { // beim Verlassen eingesetzt
        expect([w.inserted, b.pen.pending]).toEqual([[["b1", TEXT]], false]);
        return;
      }
      shown(b, stand);
      await w.settle(); // eine späte Antwort ändert nichts mehr
      expect([w.inserted, w.pen.pending, w.box.kept.length]).toEqual([[], false, 1]);
      shown(b, stand);
      if (stand === "beim Lesen") expect(w.sent[0]!.signal.aborted).toBe(true);
    });

    it("dieselbe Seite steht im Fenster noch einmal offen: dort geht es weiter", async () => {
      const w = await at4(stand), other = w.back();
      expect(other.pen.pending).toBe(false); // solange die erste Seite sie hat
      w.pen.leave();
      await w.settle();
      if (stand === "unklar") return void expect([w.inserted, other.pen.pending]).toEqual([[["b1", TEXT]], false]);
      shown(other, stand);
      expect(w.inserted).toEqual([]);
    });

    it("neu geladen oder abgestürzt: Die Tinte steht wieder da, ohne dass etwas gesendet wird", async () => {
      const w = await at4(stand);
      w.box.crash();
      shown(w.back(), stand);
    });

    it("ausgeschaltet: kein Bild mehr, Gelesenes wird noch Text", async () => {
      const w = await at4(stand);
      w.allowOnly();
      w.pen.leave(); // die Schicht verschwindet mit der Einstellung
      await w.settle();
      expect(w.sentSince()).toBe(0);
      if (stand === "beim Lesen") expect(w.sent[0]!.signal.aborted).toBe(true);
      if (stand === "unklar") return void expect([w.inserted, w.box.kept]).toEqual([[["b1", TEXT]], []]);
      expect([w.inserted, w.box.kept.length]).toEqual([[], 1]);
      shown(w.back(), stand);
    });

    it("Zustimmung widerrufen: Vor dem nächsten Bild fragt Based wieder", async () => {
      const w = await at4(stand);
      w.allowOnly("m2");
      await pause();
      expect(w.sentSince()).toBe(0);
      if (stand === "beim Lesen") expect(w.sent[0]!.signal.aborted).toBe(true);
      if (stand === "unklar" || stand === "nach Fehler") {
        expect(w.pen.state.step).toBe(stand === "unklar" ? "unclear" : "stuck");
        w.pen.again();
        await pause();
      }
      expect([w.pen.state.step, w.sentSince(), w.inserted, w.pen.batches.length]).toEqual(["ask", 0, [], 1]);
    });
  });

  it("gelesen, aber die Seite nimmt es nicht mehr: Der Text bleibt bei der Tinte und wird nicht noch einmal gesendet", async () => {
    for (const left of [false, true]) {
      const page = { open: true }, { box, ink } = device();
      let answer!: (t: string) => void;
      const w = setup([new Promise((r) => { answer = r; })], { ink, writable: () => page.open });
      w.pen.enter();
      w.write(at(0, 0), "b1");
      await pause();
      if (left) w.pen.leave(); // erst verlassen, dann sperrt jemand
      page.open = false;
      answer("Tee kaufen");
      await vi.advanceTimersByTimeAsync(0);
      expect([w.inserted, box.kept]).toMatchObject([[], [{ read: { text: "Tee kaufen" } }]]);
      page.open = true;
      let now = w;
      if (left) { now = setup([], { ink, writable: () => page.open }); now.pen.enter(); now.pen.accept(); } else w.pen.again();
      await vi.advanceTimersByTimeAsync(0);
      expect([now.inserted, now.sent.length, box.kept]).toEqual([[["b1", "Tee kaufen"]], left ? 0 : 1, []]);
    }
  });
  it("beim Lesen verlassen und weggeblieben: Der Text steht in der Seite", async () => {
    const { box, ink } = device();
    let answer!: (t: string) => void;
    const w = setup([new Promise((r) => { answer = r; })], { ink });
    w.pen.enter();
    w.write(at(0, 0), "b1");
    await pause();
    w.pen.leave();
    answer("Hallo");
    await vi.runAllTimersAsync();
    expect([w.inserted, box.kept]).toEqual([[["b1", "Hallo"]], []]);
  });
});
