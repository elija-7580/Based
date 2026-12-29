// BSD-266 (Whiteboard 4): Bilder der Board-Fläche. Geladen wird erst, wonach die Fläche fragt (also was zu sehen ist);
// entpackt wird verkleinert (ein 48-Megapixel-Foto braucht sonst ~190 MB im Speicher), und es bleiben nur die zuletzt
// gebrauchten im Speicher. Was gerade zu sehen ist, wird nie verdrängt (sonst lüde es sich im Stillstand immer wieder
// neu); sind es viele, werden sie dafür kleiner entpackt. Die Bytes selbst liegen im Dateispeicher der App, nie im Board.

import { Retry } from "./retry.js";

/** Größte Kante eines entpackten Bildes (px). */
export const IMAGE_DECODE_MAX = 2048;
/** So viele entpackte Bilder bleiben im Speicher. */
export const IMAGE_CACHE_MAX = 48;

type Entry = { state: "loading" | "failed"; at: number; pass: number } | { state: "ready"; at: number; pass: number; image: ImageBitmap; side: number; larger?: boolean };

export class BoardImageCache {
  private readonly entries = new Map<string, Entry>();
  private clock = 0;
  private dead = false;
  /** Zählt die Zeichnungen: Was in der letzten vorkam, ist zu sehen. */
  private pass = 0;
  private readonly retry = new Retry();

  constructor(
    private readonly resolve: (ref: string, wanted: () => boolean) => Promise<string> | undefined,
    private readonly onLoad: () => void,
    private readonly decode: (blob: Blob, side: number) => Promise<ImageBitmap> = decodeScaled,
    private readonly max = IMAGE_CACHE_MAX,
  ) {}

  /** Vor jedem Zeichnen aufrufen. */
  begin() { this.pass += 1; }
  /** Größte Kante, die bei so vielen sichtbaren Bildern in den Speicher passt. */
  private side(): number {
    const seen = [...this.entries.values()].filter((e) => e.pass === this.pass).length;
    return seen > this.max * 4 ? IMAGE_DECODE_MAX / 8 : seen > this.max ? IMAGE_DECODE_MAX / 4 : IMAGE_DECODE_MAX;
  }

  /** Das Bild, wenn es da ist; sonst beginnt das Laden und es gibt `undefined` (Platzhalter). */
  get = (ref: string): CanvasImageSource | undefined => {
    const e = this.entries.get(ref);
    if (e) {
      e.at = ++this.clock;
      e.pass = this.pass;
      if (e.state !== "ready") return undefined;
      // Als viele zu sehen waren, klein entpackt; jetzt ist Platz für die ganze Größe. Bis sie da ist, bleibt die kleine.
      if (e.side < IMAGE_DECODE_MAX && !e.larger && Math.max(e.image.width, e.image.height) >= e.side) { e.larger = true; this.grow.add(ref); queueMicrotask(this.growAll); }
      return e.image;
    }
    this.entries.set(ref, { state: "loading", at: ++this.clock, pass: this.pass });
    void this.load(ref);
    return undefined;
  };

  private readonly grow = new Set<string>();
  /** Erst nach dem Zeichnen ist bekannt, wie viele zu sehen sind. */
  private growAll = () => {
    const refs = [...this.grow], room = this.side() === IMAGE_DECODE_MAX;
    this.grow.clear();
    for (const ref of refs) {
      const e = this.entries.get(ref);
      if (e?.state !== "ready") continue;
      if (room) void this.load(ref); else e.larger = false;
    }
  };

  private async load(ref: string) {
    try {
      const url = await this.resolve(ref, () => !this.dead);
      if (!url) throw new Error("no file store");
      const blob = await (await fetch(url)).blob();
      const side = this.side(), image = await this.decode(blob, side);
      const old = this.entries.get(ref);
      if (this.dead) { image.close(); return; }
      this.entries.set(ref, { state: "ready", at: ++this.clock, pass: old?.pass ?? this.pass, image, side });
      if (old?.state === "ready") old.image.close();
      this.retry.done(ref);
      this.evict();
      this.onLoad();
    } catch {
      const old = this.entries.get(ref);
      if (this.dead || old?.state === "ready") return;
      this.entries.set(ref, { state: "failed", at: ++this.clock, pass: old?.pass ?? this.pass });
      this.retry.later(ref, () => { this.entries.delete(ref); this.onLoad(); });
    }
  }

  private evict() {
    const ready = [...this.entries].filter((e): e is [string, Extract<Entry, { state: "ready" }>] => e[1].state === "ready");
    if (ready.length <= this.max) return;
    ready.sort((a, b) => a[1].at - b[1].at);
    for (const [ref, e] of ready.slice(0, ready.length - this.max)) {
      if (e.pass === this.pass) continue;
      e.image.close();
      this.entries.delete(ref);
    }
  }

  get size(): number { return this.entries.size; }

  destroy() {
    this.dead = true;
    this.retry.stop();
    for (const e of this.entries.values()) if (e.state === "ready") e.image.close();
    this.entries.clear();
  }
}

async function decodeScaled(blob: Blob, side: number): Promise<ImageBitmap> {
  const full = await createImageBitmap(blob);
  const k = side / Math.max(full.width, full.height);
  if (k >= 1) return full;
  // Verkleinert neu entpacken und das große Bild sofort freigeben.
  const small = await createImageBitmap(full, { resizeWidth: Math.max(1, Math.round(full.width * k)), resizeHeight: Math.max(1, Math.round(full.height * k)), resizeQuality: "medium" });
  full.close();
  return small;
}
