// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Ein offenes Fenster überlebt ein App-Update: Fehlt danach ein nachzuladender Teil (sein Dateiname gehört zur alten
// Fassung), hilft nur Neuladen. Das geschieht hier einmal von selbst, wenn der Server wirklich eine andere Fassung
// ausliefert und nichts Ungespeichertes offen ist. Mit Service Worker liegen alle Teile im Cache; dann passiert das nie.
import { safeReload } from "./safeReload.js";

const KEY = "based.chunk-reload";
/** So lange nach einem Neuladen kein zweites (sonst Schleife bei einem kaputten Server). */
const PAUSE_MS = 60_000;
/** Auch wer das Fenster selbst neu lädt oder verlässt, bricht Teile ab, die gerade laden. So lange danach steht es nicht mehr. */
const SETTLE_MS = 1000;
/** So oft fragt ein Fenster ohne Store-Worker nach, ob der Server wieder da ist. */
const ASK_MS = 2000;

export interface ChunkReloadHost {
  addEventListener(type: "vite:preloadError", fn: () => void): void;
  /** Adresse des laufenden Startskripts, wie sie in index.html steht. */
  entry(): string | undefined;
  fetchIndex(): Promise<string | undefined>;
  storage(): Pick<Storage, "getItem" | "setItem"> | undefined;
  reload(): void;
  now(): number;
  /** Wartet; endet nicht mehr, wenn das Fenster inzwischen geht. */
  settle(ms?: number): Promise<void>;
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
    settle: (ms = SETTLE_MS) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** Ginge beim Neuladen etwas verloren? Darf vorher schreiben, was noch unterwegs ist. */
type Unsaved = () => boolean | Promise<boolean>;

export function installChunkReload(unsaved: Unsaved, host: ChunkReloadHost = browserChunkHost()): void {
  let checking = false;
  host.addEventListener("vite:preloadError", () => {
    if (checking) return;
    checking = true;
    void check().catch(() => undefined).finally(() => { checking = false; });
  });
  async function check(): Promise<void> {
    const entry = host.entry();
    const storage = host.storage();
    if (!entry || !storage || await unsaved()) return;
    if (host.now() - Number(storage.getItem(KEY) ?? 0) < PAUSE_MS) return;
    await host.settle();
    const html = await host.fetchIndex();
    // Offline, Anmeldeseite davor oder dieselbe Fassung: Neuladen brächte nichts.
    if (!html || !/\/index-[^"']+\.js/.test(html) || html.includes(entry) || await unsaved()) return;
    storage.setItem(KEY, String(host.now()));
    host.reload();
  }
}

/**
 * Beim Laden riss die Verbindung ab, und der Workspace ging nicht auf: neu laden, sobald der Server wieder antwortet.
 * Höchstens einmal je `PAUSE_MS`, falls er nur dieses Teil nicht hat.
 */
export function reloadWhenBack(unsaved: () => boolean, host: ChunkReloadHost = browserChunkHost()): void {
  const ask = async () => {
    const storage = host.storage(), last = Number(storage?.getItem(KEY) ?? 0);
    if (!storage || unsaved() || host.now() - last < PAUSE_MS) return;
    const html = await host.fetchIndex().catch(() => undefined);
    if (!html || !/\/index-[^"']+\.js/.test(html) || unsaved()) return;
    storage.setItem(KEY, String(host.now()));
    host.reload();
  };
  void (async () => { for (;;) { await host.settle(ASK_MS); await ask(); } })();
}

/** „Try again“ auf der Fehlerseite. Ohne Verbindung (und ohne Service Worker) käme statt Based die Fehlerseite des Browsers. */
export async function tryAgain(host: ChunkReloadHost = browserChunkHost()): Promise<void> {
  if (!/^https?:$/.test(location.protocol) || navigator.serviceWorker?.controller || await host.fetchIndex().catch(() => undefined)) await safeReload({ reload: host.reload });
}
