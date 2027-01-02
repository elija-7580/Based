// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: mit dem Stift in Textblöcke schreiben. Nach einer Pause liest das Modell die Striche, und der Text steht im
// Block. Hier der Ablauf ohne DOM: Striche sammeln, zu Stapeln je Block teilen, der Reihe nach lesen. Die Tinte bleibt
// stehen, bis ihr Text eingefügt ist oder jemand sie verwirft; bis dahin liegt sie auch auf dem Gerät.
import { makeRecordID } from "@based/core";
import { TooMuchInk, type PictureStroke } from "./picture.js";
import { CutOffReading, UNREADABLE, type HandwritingReader, type InkPicture } from "./reader.js";

/** So lange nach dem Absetzen gilt das Geschriebene als fertig. */
export const PEN_PAUSE_MS = 1100;
/** Länger wartet niemand auf eine Antwort. Ein Modell auf dem Gerät braucht ohne Grafikkarte oft über eine Minute. */
export const CHECK_LIMIT_MS = 20_000, READ_LIMIT_MS = 60_000, LOCAL_READ_LIMIT_MS = 180_000;
/** So nah an der angefangenen Schrift gehört ein Strich noch dazu (i-Punkt über der Zeile, Unterlänge darunter). */
const NEAR = 28;

/**
 * `target`: Block, in dem der erste Strich begann; `undefined`: unter dem letzten Block. `origin`: wo der Block beim
 * Schreiben stand. `read`: schon gelesen, wartet auf „Use text“. `id`: bleibt gleich, solange der Stapel lebt.
 */
export interface PenBatch { id: string; target: string | undefined; strokes: readonly PictureStroke[]; origin?: { x: number; y: number } | undefined; read?: { model: string; text: string } | undefined }

/** Offene Tinte einer Seite auf diesem Gerät. Sie ist kein Teil der Seite und wird nicht synchronisiert. */
export interface PenInkStore {
  /** `found`: liegen gebliebene Tinte dieser Seite, auch später noch. `cleared`: abgemeldet oder Seite gelöscht. */
  open(on: {
    found: (batches: readonly PenBatch[]) => void;
    cleared: () => void;
    /** Dieselbe Seite geht wieder auf, während hier nach dem Verlassen noch gelesen wird: Die Tinte gehört jetzt dorthin. */
    reopened: () => void;
  }): PenInkSession;
  /** Ablegen, ohne dass die Seite offen ist. */
  keep(batches: readonly PenBatch[]): void;
}
export interface PenInkSession {
  /** `false`: kein Platz, es gilt der vorige Stand. */
  save(batches: readonly PenBatch[]): boolean;
  /** Seite verlassen oder wieder da. `true`: Sie steht in diesem Fenster noch einmal offen. */
  away(on: boolean): boolean;
  /** Was gesichert ist, bleibt für das nächste Öffnen. */
  close(): void;
}
export interface PenWritingHost {
  reader: HandwritingReader;
  /** Hat der Mensch zugestimmt, dass dieses Modell laufend Bilder bekommt? Ein anderes Modell fragt neu. */
  approved(id: string): boolean;
  approve(id: string): void;
  /** Meldet jede Änderung der Zustimmung, auch das Ausschalten. */
  watch?: ((changed: () => void) => () => void) | undefined;
  /** `false`: Die Seite nimmt gerade keinen Text an. Dann geht nichts hinaus und nichts hinein, die Tinte bleibt. */
  writable?: (() => boolean) | undefined;
  ink?: PenInkStore | undefined;
  /** „Discard“ wurde gewählt; `undo` holt die Tinte zurück, solange `valid`. */
  discarded?: ((undo: () => void, valid: () => boolean) => void) | undefined;
}
export type PenState =
  | { step: "idle" }
  | { step: "checking" }
  | { step: "ask"; id: string; model: string; local: boolean; server?: boolean | undefined }
  | { step: "reading"; model: string }
  | { step: "unclear"; model: string; text: string }
  | { step: "stuck"; message: string };

const NOT_YET = "This handwriting is not text yet.";
/** Seite gesperrt, im Papierkorb, ohne Rechte oder Speicher voll. */
class PageClosed extends Error {
  constructor() { super("This page cannot be changed right now. Your handwriting is still here."); }
}
class TookTooLong extends Error {
  constructor() { super("The model did not answer in time. Your handwriting is still here."); }
}

/** Auf einer Seite gibt es keine Auswahl, die jemand kleiner machen könnte. */
function messageOf(e: unknown): string {
  if (e instanceof TooMuchInk) return "This is too much handwriting for one picture. Write less before you pause.";
  if (e instanceof CutOffReading) return "The model stopped in the middle. Try again, or write less before you pause.";
  return e instanceof Error && e.message ? e.message : "The handwriting could not be read. Try again.";
}

/** Nach `ms` scheitert es, auch wenn `work` den Abbruch überhört. */
function within<T>(work: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TookTooLong()), ms), stop = () => clearTimeout(timer);
    signal.addEventListener("abort", stop, { once: true });
    work.finally(stop).then(resolve, reject);
  });
}

export function inkBounds(strokes: readonly PictureStroke[]): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const all = strokes.flatMap((s) => s.points);
  if (!all.length) return undefined;
  return all.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
}

export class PenWriting {
  state: PenState = { step: "idle" };
  /** Der erste Stapel wird gelesen, in den letzten wird geschrieben. */
  batches: readonly PenBatch[] = [];
  /** Auf dem Gerät ist kein Platz: diese Tinte übersteht das Verlassen der Seite nicht. */
  unkept = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stop: AbortController | undefined;
  private ink: PenInkSession | undefined;
  private unwatch: (() => void) | undefined;
  /** Dieses Modell liest gerade. */
  private asked: string | undefined;
  private down = false;
  private left = false;
  /** Zählt Abmelden und Löschen: Was davor verworfen wurde, kommt nicht wieder. */
  private cleared = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly host: PenWritingHost, private readonly picture: (strokes: readonly PictureStroke[]) => InkPicture | undefined,
    private readonly insert: (target: string | undefined, text: string) => void, private readonly onIdle: () => void = () => undefined,
    private readonly place: (batch: PenBatch) => PenBatch = (b) => b) {}

  subscribe = (f: () => void): (() => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = (): PenState => this.state;

  get pending(): boolean { return this.batches.length > 0; }

  /** Liegt der Punkt bei der Schrift, an der gerade geschrieben wird? */
  near(x: number, y: number): boolean {
    const b = this.open && inkBounds(this.open.strokes);
    return !!b && x > b.x0 - NEAR && x < b.x1 + NEAR && y > b.y0 - NEAR && y < b.y1 + NEAR;
  }

  /** Stift aufgesetzt: weiterschreiben, nicht lesen. */
  begin(): void {
    this.down = true;
    clearTimeout(this.timer);
  }

  /** Stift abgesetzt; ohne Strich nur die Pause neu beginnen. */
  end(stroke?: PictureStroke, target?: string, origin?: PenBatch["origin"]): void {
    this.down = false;
    const first = stroke?.points[0];
    if (stroke && first) {
      const open = this.open, same = open && (open.target === target || this.near(first.x, first.y));
      this.put(same ? [...this.batches.slice(0, -1), { ...open, strokes: [...open.strokes, stroke] }] : [...this.batches, { id: makeRecordID(), target, strokes: [stroke], origin }]);
      this.emit();
    }
    this.wait();
  }

  /** „Allow“: dieses Modell darf ab jetzt lesen. */
  allow(): void {
    if (this.state.step !== "ask") return;
    this.host.approve(this.state.id);
    void this.read();
  }
  again(): void {
    if (this.state.step !== "stuck" && this.state.step !== "unclear") return;
    const [batch, ...rest] = this.batches;
    // Gelesenes, das nicht hineinging, wird nicht noch einmal gesendet.
    if (batch?.read && this.state.step === "unclear") this.put([{ ...batch, read: undefined }, ...rest]);
    void this.read();
  }
  /** Text mit `[?]` trotzdem übernehmen. */
  accept(): void {
    if (this.state.step === "unclear") this.done({ model: this.state.model, text: this.state.text });
  }
  /** „Stop“: nicht weiter lesen, die Tinte bleibt. */
  halt(): void {
    if (this.state.step !== "reading" && this.state.step !== "checking") return;
    this.abort();
    this.set({ step: "stuck", message: `Stopped. ${NOT_YET}` });
  }
  /** Den ersten Stapel verwerfen. */
  discard(): void {
    const [batch] = this.batches, when = this.cleared;
    if (!batch) return;
    this.abort();
    this.done();
    this.host.discarded?.(() => this.bringBack(batch), () => this.cleared === when);
  }

  /** Die Schicht steht (wieder): ab jetzt kann jemand antworten. */
  enter(): void {
    this.left = false;
    this.ink ??= this.host.ink?.open({ found: (b) => this.found(b), cleared: () => this.clear(), reopened: () => { if (this.left) this.finish(); } });
    this.ink?.away(false);
    this.unwatch ??= this.host.watch?.(() => this.approvalChanged());
  }
  /**
   * Die Seite geht zu: Geschriebenes noch lesen und Gelesenes einsetzen. Was eine Antwort bräuchte, bleibt auf dem Gerät,
   * ebenso alles, wenn die Seite keinen Text mehr annimmt. Steht sie nebenan noch offen, geht es dort weiter.
   */
  leave(): void {
    this.left = true;
    clearTimeout(this.timer);
    const shared = this.ink?.away(true) === true, { step } = this.state;
    if (!this.pending || !this.writable || step === "ask" || step === "stuck") return this.finish();
    if (step === "unclear") return this.accept();
    if (shared) return this.finish();
    if (step === "idle") void this.read();
  }

  private get writable(): boolean { return this.host.writable?.() !== false; }

  /** Ausgeschaltet oder ein anderes Modell erlaubt, während dieses liest: abbrechen, dann gilt wieder die Frage. */
  private approvalChanged() {
    if (this.asked === undefined || this.host.approved(this.asked)) return;
    this.abort();
    if (this.left) return this.finish();
    void this.read();
  }

  /** Stapel, an dem weitergeschrieben werden darf: nie der, der gerade gelesen wird oder auf eine Antwort wartet. */
  private get open(): PenBatch | undefined {
    return this.batches.length > (this.state.step === "idle" ? 0 : 1) ? this.batches.at(-1) : undefined;
  }

  private wait() {
    clearTimeout(this.timer);
    if (!this.pending || this.down || this.state.step !== "idle") return;
    this.timer = setTimeout(() => void this.read(), PEN_PAUSE_MS);
  }

  private async read(): Promise<void> {
    const batch = this.batches[0];
    if (!batch) return;
    if (!this.writable) return this.set({ step: "stuck", message: messageOf(new PageClosed()) });
    if (batch.read) return this.left || !batch.read.text.includes(UNREADABLE) ? this.done(batch.read) : this.set({ step: "unclear", ...batch.read });
    const stop = (this.stop = new AbortController()), gone = () => this.stop !== stop;
    this.set({ step: "checking" });
    try {
      const ready = await within(this.host.reader.readiness(), CHECK_LIMIT_MS, stop.signal);
      if (gone()) return;
      if (!ready.ready) return this.set({ step: "stuck", message: ready.reason });
      if (!this.host.approved(ready.id)) return this.set({ step: "ask", id: ready.id, model: ready.model, local: ready.local, server: ready.server });
      if (!this.writable) throw new PageClosed();
      this.asked = ready.id;
      this.set({ step: "reading", model: ready.model });
      const picture = this.picture(batch.strokes);
      const text = picture ? (await within(this.host.reader.read(picture, ready.id, stop.signal), ready.local ? LOCAL_READ_LIMIT_MS : READ_LIMIT_MS, stop.signal)).trim() : "";
      if (gone()) return;
      if (!text) return this.set({ step: "stuck", message: `${ready.model} found no handwriting here.` });
      const read = { model: ready.model, text };
      this.asked = undefined;
      if (!text.includes(UNREADABLE) || this.left) return this.done(read);
      this.put([{ ...batch, read }, ...this.batches.slice(1)]);
      this.set({ step: "unclear", ...read });
    } catch (e) {
      if (gone()) return;
      this.abort();
      this.set({ step: "stuck", message: messageOf(e) });
    }
  }

  /** Ohne `read` nur wegnehmen. */
  private done(read?: NonNullable<PenBatch["read"]>) {
    const [batch, ...rest] = this.batches;
    if (!batch) return;
    if (read) {
      // Kann der Text nicht hinein, bleiben Tinte und Gelesenes.
      try {
        if (!this.writable) throw new PageClosed();
        this.insert(batch.target, read.text);
      } catch (e) {
        this.put([{ ...batch, read }, ...rest]);
        return this.set({ step: "stuck", message: messageOf(e) });
      }
    }
    this.put(rest);
    this.set({ step: "idle" });
    if (this.left) void (rest.length && this.ink?.away(true) !== true ? this.read() : this.finish());
    else if (rest.length) this.wait();
    else this.onIdle();
  }

  /** Liegen gebliebene Tinte steht wieder da. Gesendet wird sie erst auf Wunsch. */
  private found(batches: readonly PenBatch[]) {
    const back = batches.map(this.place);
    if (this.state.step !== "idle") { this.put([...this.batches, ...back]); return this.emit(); }
    clearTimeout(this.timer);
    this.put([...back, ...this.batches]);
    this.show();
  }
  private show() {
    const read = this.batches[0]?.read;
    this.set(read ? { step: "unclear", ...read } : { step: "stuck", message: NOT_YET });
  }

  /** „Undo“ nach „Discard“, auch wenn die Seite inzwischen zu ist. */
  private bringBack(batch: PenBatch) {
    if (this.left) {
      if (!this.host.ink) throw new Error("The page is closed.");
      return this.host.ink.keep([batch]);
    }
    const [first, ...rest] = this.batches;
    if (first && this.state.step !== "idle") { this.put([first, batch, ...rest]); return this.emit(); }
    clearTimeout(this.timer);
    this.put([batch, ...this.batches]);
    this.show();
  }

  private clear() {
    this.cleared++;
    clearTimeout(this.timer);
    this.abort();
    this.batches = [];
    this.unkept = false;
    if (this.left) return this.finish();
    this.set({ step: "idle" });
    this.onIdle();
  }

  /** Die Seite ist zu und nichts läuft mehr. Offenes liegt auf dem Gerät. */
  private finish() {
    this.abort();
    this.ink?.close();
    this.ink = undefined;
    this.unwatch?.();
    this.unwatch = undefined;
    this.batches = [];
    this.state = { step: "idle" };
    this.onIdle();
  }

  private abort() {
    this.stop?.abort();
    this.stop = undefined;
    this.asked = undefined;
  }

  private put(batches: readonly PenBatch[]) {
    this.batches = batches;
    this.unkept = this.ink?.save(batches) === false;
  }

  private set(state: PenState) {
    this.state = state;
    // Ist die Seite zu, kann niemand mehr antworten.
    if (this.left && (state.step === "ask" || state.step === "stuck")) this.finish();
    this.emit();
  }
  private emit() { for (const f of [...this.listeners]) f(); }
}
