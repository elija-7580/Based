// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Ein offenes Fenster überlebt ein App-Update: Fehlt danach ein nachzuladender Teil (sein Dateiname gehört zur alten
// Fassung), hilft nur Neuladen. Das geschieht hier einmal von selbst, wenn der Server wirklich eine andere Fassung
// ausliefert und nichts Ungespeichertes offen ist. Mit Service Worker liegen alle Teile im Cache; dann passiert das nie.
const KEY = "based.chunk-reload";
/** So lange nach einem Neuladen kein zweites (sonst Schleife bei einem kaputten Server). */
const PAUSE_MS = 60_000;
/** Auch wer das Fenster selbst neu lädt oder verlässt, bricht Teile ab, die gerade laden. So lange danach steht es nicht mehr. */
const SETTLE_MS = 1000;

export interface ChunkReloadHost {
  addEventListener(type: "vite:preloadError", fn: () => void): void;
  /** Adresse des laufenden Startskripts, wie sie in index.html steht. */
  entry(): string | undefined;
  fetchIndex(): Promise<string | undefined>;
  storage(): Pick<Storage, "getItem" | "setItem"> | undefined;
  reload(): void;
  now(): number;
  /** Wartet; endet nicht mehr, wenn das Fenster inzwischen geht. */
  settle(): Promise<void>;
}

export function browserChunkHost(): ChunkReloadHost {
  return {
    addEventListener: (type, fn) => addEventListener(type, fn),
    entry: () => document.querySelector('script[type="module"][src*="/index-"]')?.getAttribute("src") ?? undefined,
    fetchIndex: async () => {
      const r = await fetch(location.pathname, { cache: "no-store" });
      return r.ok ? r.text() : undefined;
    },
    storage: () => { try { return globalThis.sessionStorage; } catch { return undefined; } },
    reload: () => location.reload(),
    now: () => Date.now(),
    settle: () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)),
  };
}

export function installChunkReload(unsaved: () => boolean, host: ChunkReloadHost = browserChunkHost()): void {
  let checking = false;
  host.addEventListener("vite:preloadError", () => {
    if (checking) return;
    checking = true;
    void check().catch(() => undefined).finally(() => { checking = false; });
  });
  async function check(): Promise<void> {
    const entry = host.entry();
    const storage = host.storage();
    if (!entry || !storage || unsaved()) return;
    if (host.now() - Number(storage.getItem(KEY) ?? 0) < PAUSE_MS) return;
    await host.settle();
    const html = await host.fetchIndex();
    // Offline, Anmeldeseite davor oder dieselbe Fassung: Neuladen brächte nichts.
    if (!html || !/\/index-[^"']+\.js/.test(html) || html.includes(entry) || unsaved()) return;
    storage.setItem(KEY, String(host.now()));
    host.reload();
  }
}
