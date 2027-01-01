// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: mit dem Stift in Textblöcke schreiben. Nach einer Pause liest das Modell die Striche, und der Text steht im
// Block. Hier der Ablauf ohne DOM: Striche sammeln, zu Stapeln je Block teilen, der Reihe nach lesen. Die Tinte bleibt
// stehen, bis ihr Text eingefügt ist oder jemand sie verwirft.
import type { PictureStroke } from "./picture.js";
import { UNREADABLE, type HandwritingReader, type InkPicture } from "./reader.js";

/** So lange nach dem Absetzen gilt das Geschriebene als fertig. */
export const PEN_PAUSE_MS = 1100;
/** So nah an der angefangenen Schrift gehört ein Strich noch dazu (i-Punkt über der Zeile, Unterlänge darunter). */
const NEAR = 28;

/** `target`: Block, in dem der erste Strich begann; `undefined`: unter dem letzten Block. */
export interface PenBatch { target: string | undefined; strokes: PictureStroke[] }
export interface PenWritingHost {
  reader: HandwritingReader;
  /** Hat der Mensch zugestimmt, dass dieses Modell laufend Bilder bekommt? Ein anderes Modell fragt neu. */
  approved(id: string): boolean;
  approve(id: string): void;
}
export type PenState =
  | { step: "idle" }
  | { step: "checking" }
  | { step: "ask"; id: string; model: string; local: boolean }
  | { step: "reading"; model: string }
  | { step: "unclear"; model: string; text: string }
  | { step: "stuck"; message: string };

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : "The handwriting could not be read. Try again.");

export function inkBounds(strokes: readonly PictureStroke[]): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const all = strokes.flatMap((s) => s.points);
  if (!all.length) return undefined;
  return all.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
}

export class PenWriting {
  state: PenState = { step: "idle" };
  /** Der erste Stapel wird gelesen, in den letzten wird geschrieben. */
  batches: readonly PenBatch[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stop: AbortController | undefined;
  private down = false;
  private left = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly host: PenWritingHost, private readonly picture: (strokes: readonly PictureStroke[]) => InkPicture | undefined,
    private readonly insert: (target: string | undefined, text: string) => void, private readonly onIdle: () => void = () => undefined) {}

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
  end(stroke?: PictureStroke, target?: string): void {
    this.down = false;
    const first = stroke?.points[0];
    if (stroke && first) {
      const open = this.open, same = open && (open.target === target || this.near(first.x, first.y));
      this.batches = same ? [...this.batches.slice(0, -1), { ...open, strokes: [...open.strokes, stroke] }] : [...this.batches, { target, strokes: [stroke] }];
      this.emit();
    }
    this.wait();
  }

  /** „Turn on“: dieses Modell darf ab jetzt lesen. */
  allow(): void {
    if (this.state.step !== "ask") return;
    this.host.approve(this.state.id);
    void this.read();
  }
  again(): void {
    if (this.state.step === "stuck" || this.state.step === "unclear") void this.read();
  }
  /** Text mit `[?]` trotzdem übernehmen. */
  accept(): void {
    if (this.state.step === "unclear") this.done(this.state.text);
  }
  /** Den ersten Stapel verwerfen, auch während er gelesen wird. */
  discard(): void {
    this.stop?.abort();
    this.done("");
  }

  /** Die Schicht steht (wieder): ab jetzt kann jemand antworten. */
  enter(): void { this.left = false; }
  /** Die Seite geht zu: Geschriebenes noch lesen, wenn dafür niemand gefragt werden muss. */
  leave(): void {
    this.left = true;
    clearTimeout(this.timer);
    if (!this.pending) return;
    if (this.state.step === "idle") void this.read();
    else if (this.state.step !== "reading" && this.state.step !== "checking") this.drop();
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
    const stop = (this.stop = new AbortController()), gone = () => stop.signal.aborted;
    this.set({ step: "checking" });
    try {
      const ready = await this.host.reader.readiness();
      if (gone()) return;
      if (!ready.ready) return this.set({ step: "stuck", message: ready.reason });
      if (!this.host.approved(ready.id)) return this.set({ step: "ask", id: ready.id, model: ready.model, local: ready.local });
      this.set({ step: "reading", model: ready.model });
      const picture = this.picture(batch.strokes);
      const text = picture ? (await this.host.reader.read(picture, ready.id, stop.signal)).trim() : "";
      if (gone()) return;
      if (!text) return this.set({ step: "stuck", message: `${ready.model} found no handwriting here.` });
      if (text.includes(UNREADABLE) && !this.left) return this.set({ step: "unclear", model: ready.model, text });
      this.done(text);
    } catch (e) {
      if (!gone()) this.set({ step: "stuck", message: messageOf(e) });
    }
  }

  private done(text: string) {
    const [batch, ...rest] = this.batches;
    if (!batch) return;
    if (text) {
      // Kann der Text nicht hinein, bleibt die Tinte.
      try { this.insert(batch.target, text); } catch (e) { return this.set({ step: "stuck", message: messageOf(e) }); }
    }
    this.batches = rest;
    this.set({ step: "idle" });
    if (!rest.length) this.onIdle();
    else if (this.left) void this.read();
    else this.wait();
  }

  private drop() {
    this.stop?.abort();
    this.batches = [];
    this.onIdle();
  }

  private set(state: PenState) {
    this.state = state;
    // Ist die Seite zu, kann niemand mehr antworten.
    if (this.left && (state.step === "ask" || state.step === "stuck" || state.step === "unclear")) this.drop();
    this.emit();
  }
  private emit() { for (const f of [...this.listeners]) f(); }
}
