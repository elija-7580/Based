// Seitenleiste: Breite ziehbar (gemerkt) und mit ⌘\ einklappbar – wie Notion. Die Breite landet als
// --sidebar-current auf <html>, damit auch die Zugfläche der Titelleiste (desktop.ts, liegt außerhalb der Shell)
// mitwandert. --sidebar-width aus den Tokens bleibt der Standard und das Maß für andere Flächen.

// Seit 11.12.2026 gehören die Icon-Leiste (56 px) und die Leiste des Bereichs daneben zusammen zu dieser Breite.
// Standard 56 + 200: mit mehr wird der Inhalt in kleinen Fenstern (900 × 600, 1280 × 720) zu eng.
export const SIDEBAR_MIN = 232;
export const SIDEBAR_MAX = 536;
export const SIDEBAR_DEFAULT = 256;
const WIDTH_KEY = "based.sidebarWidth";
const HIDDEN_KEY = "based.sidebarHidden";

export function clampSidebar(w: number): number {
  if (!Number.isFinite(w)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
}

function get(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function put(key: string, v: string) {
  try {
    globalThis.localStorage?.setItem(key, v);
  } catch {
    // nur für diese Sitzung
  }
}

export const sidebarSize = {
  width(): number {
    const raw = get(WIDTH_KEY);
    return raw === null ? SIDEBAR_DEFAULT : clampSidebar(Number(raw));
  },
  setWidth(w: number): number {
    const v = clampSidebar(w);
    put(WIDTH_KEY, String(v));
    return v;
  },
  hidden(): boolean {
    return get(HIDDEN_KEY) === "1";
  },
  setHidden(v: boolean) {
    put(HIDDEN_KEY, v ? "1" : "0");
  },
};

/** Breite der Icon-Leiste (tokens: --rail-width = --space-8). */
export const RAIL_WIDTH = 56;

/**
 * Schreibt Breite und Zustand auf <html> (CSS: .sidebar, .titlebar-drag-sidebar). `"rail"`: mit ⌘\ ist nur die Leiste
 * des Bereichs ausgeblendet, die Icon-Leiste bleibt (seit 11.12.2026); `true`: im schmalen Fenster ist alles eingeklappt.
 */
export function applySidebar(width: number, hidden: boolean | "rail", root: HTMLElement | undefined = globalThis.document?.documentElement) {
  if (!root) return;
  root.style.setProperty("--sidebar-current", `${width}px`);
  if (hidden) root.dataset.sidebar = hidden === "rail" ? "rail" : "hidden";
  else delete root.dataset.sidebar;
}

/**
 * ⌘\ bzw. Strg+\. Auf Tastaturen ohne eigene \-Taste (z. B. Deutsch: ⌥⇧7) zählt die Taste an derselben Stelle
 * (dort „#“) – erkannt über `code`, also unabhängig von der Belegung. ⌥ oder ⇧ gelten nur, wenn sie nötig sind, um
 * „\“ überhaupt zu tippen.
 */
export function isSidebarToggle(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { code?: string }): boolean {
  if (!(e.metaKey || e.ctrlKey)) return false;
  if (e.code === "Backslash") return !e.altKey && !e.shiftKey;
  // ohne `code` (Tests, alte Umgebungen) oder auf einer anderen Taste: das Zeichen selbst
  return e.key === "\\" && (e.code === undefined || e.code === "" ? !e.altKey && !e.shiftKey : true);
}
