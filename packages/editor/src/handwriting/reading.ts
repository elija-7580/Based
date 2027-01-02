// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Ablauf einer Erkennung ohne DOM. Gesendet wird erst mit `start()`, also nach dem Klick auf „Read“; bis
// dahin steht da, welches Modell das Bild bekäme. Schließen bricht ab, eine späte Antwort ändert nichts mehr.
import { UNREADABLE, type HandwritingReader, type InkPicture } from "./reader.js";

export type ReadingState =
  | { step: "checking" }
  | { step: "blocked"; reason: string }
  | { step: "ready"; model: string; local: boolean; server?: boolean | undefined }
  | { step: "reading"; model: string }
  | { step: "done"; model: string; text: string; unclear: boolean }
  | { step: "empty"; model: string }
  | { step: "failed"; model: string; message: string };

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : "The handwriting could not be read. Try again.");

export class InkReading {
  state: ReadingState = { step: "checking" };
  private stop: AbortController | undefined;
  private closed = false;
  private id = "";
  private readonly listeners = new Set<() => void>();

  constructor(private readonly reader: HandwritingReader, private readonly picture: () => InkPicture | undefined) {}

  subscribe = (f: () => void): (() => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = (): ReadingState => this.state;

  /** Welches Modell läse? Sendet nichts. */
  async prepare(): Promise<void> {
    this.set({ step: "checking" });
    const r = await this.reader.readiness().catch((e: unknown) => ({ ready: false as const, reason: messageOf(e) }));
    if (this.closed) return;
    if (!r.ready) { this.set({ step: "blocked", reason: r.reason }); return; }
    this.id = r.id;
    this.set({ step: "ready", model: r.model, local: r.local, server: r.server });
  }

  async start(): Promise<void> {
    const s = this.state;
    if (this.closed || s.step === "checking" || s.step === "blocked" || s.step === "reading") return;
    const { model } = s, stop = (this.stop = new AbortController());
    this.set({ step: "reading", model });
    try {
      const picture = this.picture();
      const text = picture ? await this.reader.read(picture, this.id, stop.signal) : "";
      if (this.closed || stop.signal.aborted) return;
      this.set(text.trim() ? { step: "done", model, text, unclear: text.includes(UNREADABLE) } : { step: "empty", model });
    } catch (e) {
      if (!this.closed && !stop.signal.aborted) this.set({ step: "failed", model, message: messageOf(e) });
    }
  }

  /** „Stop“: zurück zur Frage, mit einem frischen Blick auf das Modell. */
  async cancel(): Promise<void> {
    this.stop?.abort();
    await this.prepare();
  }

  close(): void {
    this.closed = true;
    this.stop?.abort();
    this.listeners.clear();
  }

  private set(state: ReadingState) {
    this.state = state;
    for (const f of [...this.listeners]) f();
  }
}
