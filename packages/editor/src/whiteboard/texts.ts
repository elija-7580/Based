// BSD-266: Vorschau von Textdateien auf dem Board (Notizen, Code, Logs, Agent- und Chat-Mitschriften). Gelesen wird
// nur der Anfang der Datei (PREVIEW_BYTES) und nur für Karten, die zu sehen sind; wenige bleiben im Speicher.
import { PREVIEW_BYTES, textPreview, type TextPreview } from "@based/core";
import { Retry } from "./retry.js";

type Entry = { at: number; pass: number; preview?: TextPreview };

export class BoardTextCache {
  private readonly entries = new Map<string, Entry>();
  private clock = 0;
  private dead = false;
  /** Zählt die Zeichnungen: Was in der letzten vorkam, ist zu sehen und wird nicht verdrängt. */
  private pass = 0;
  private readonly retry = new Retry();
  constructor(private readonly resolve: (ref: string, wanted: () => boolean) => Promise<string> | undefined, private readonly onLoad: () => void, private readonly max = 64) {}

  /** Vor jedem Zeichnen aufrufen. */
  begin() { this.pass += 1; }
  /** Die Datei kam nicht; es wird weiter versucht. */
  failed = (ref: string): boolean => this.retry.failed(ref);

  get = (ref: string, name: string): TextPreview | undefined => {
    const e = this.entries.get(ref);
    if (e) { e.at = ++this.clock; e.pass = this.pass; return e.preview; }
    this.entries.set(ref, { at: ++this.clock, pass: this.pass });
    void this.load(ref, name);
    return undefined;
  };

  private async load(ref: string, name: string) {
    try {
      const url = await this.resolve(ref, () => !this.dead);
      if (!url) throw new Error("no file store");
      const blob = await (await fetch(url)).blob();
      const text = await blob.slice(0, PREVIEW_BYTES).text();
      if (this.dead) return;
      this.retry.done(ref);
      this.entries.set(ref, { at: ++this.clock, pass: this.entries.get(ref)?.pass ?? this.pass, preview: textPreview(text, name, blob.size > PREVIEW_BYTES) });
      if (this.entries.size > this.max) {
        const oldest = [...this.entries].sort((a, b) => a[1].at - b[1].at).slice(0, this.entries.size - this.max);
        for (const [k, e] of oldest) if (e.pass !== this.pass) this.entries.delete(k);
      }
      this.onLoad();
    } catch {
      if (this.dead) return;
      this.retry.later(ref, () => { this.entries.delete(ref); this.onLoad(); });
      this.onLoad();
    }
  }
  destroy() { this.dead = true; this.retry.stop(); this.entries.clear(); }
}
