// BSD-204: App-weite Tastaturkürzel als reine Zuordnung Taste → Aktion (getestet in shortcuts.test.ts). ⌘ auf Apple,
// Strg sonst. Im normalen Browser-Tab behält der Browser einige für sich (⌘N neues Fenster, ⌘T/⌘W, ⌘1–9 in
// Chrome/Safari); in der App (Tauri), als PWA und in Tests kommen sie an. ⌘P ist im Browser abfangbar (sonst Drucken).

import { isApple } from "./keyHints.js";

export type ShortcutAction =
  | { kind: "quickFind" }
  | { kind: "voiceNote" }
  | { kind: "palette" }
  | { kind: "newPage" }
  | { kind: "settings" }
  | { kind: "toggleTheme" }
  | { kind: "newTab" }
  | { kind: "closeTab" }
  | { kind: "cycleTab"; delta: 1 | -1 }
  | { kind: "tab"; index: number } // 0-basiert, -1 = letzter (⌘9 wie im Browser)
  | { kind: "back" }
  | { kind: "forward" }
  /** BSD-168: ⇧⌘U öffnet die Elternseite (Swift „Open Parent Page“). */
  | { kind: "openParent" }
  /** ⌘L kopiert den internen Link (`based://…`) zu dem, was offen ist (Elijá 26.12.2026). */
  | { kind: "copyLink" }
  /** BSD-206: Suchen in der Seite (⌘F), nächste/vorige Fundstelle (⌘G / ⇧⌘G). */
  | { kind: "find" }
  | { kind: "findStep"; delta: 1 | -1 }
  /** BSD-319: „Problem melden“ (⇧⌘B). */
  | { kind: "reportProblem" }
  /** Tastatur überall: Übersicht aller Kürzel (⇧⌘/ = ⌘?), in die Seitenleiste und zurück (⇧⌘E; ⌘0 bleibt dem Browser-Zoom), Startseite (⇧⌘H). */
  | { kind: "shortcuts" }
  | { kind: "focusSidebar" }
  | { kind: "home" };

/**
 * BSD-310: In der Desktop-App gehört ⌘W dem Menü (lib.rs „Close Tab“ → `desktop://close-tab` an das Fenster vorn,
 * dort entscheidet closeTabAction: Tab, Seitenfenster schließen, Hauptfenster ausblenden oder Startseite). WKWebView
 * gibt eine Taste nur dann ans Menü weiter, wenn die Seite sie nicht mit preventDefault genommen hat – der eigene
 * Handler schloss deshalb im Seitenfenster den letzten Tab (→ Startseite), und das Menü kam nie dran.
 */
export function menuOwnsShortcut(a: ShortcutAction, desktop: boolean): boolean {
  return desktop && a.kind === "closeTab";
}

/** ⌘L ist im Browser die Adresszeile und bleibt es; ohne Adresszeile (Mac-App, installierte Web-App) kopiert es den Link. */
export function browserOwnsShortcut(a: ShortcutAction, addressBar: boolean): boolean {
  return addressBar && a.kind === "copyLink";
}

/** App → Seite: ⌘F/⌘G. Die Seite ruft `preventDefault()`, wenn sie die Taste nimmt. */
export const FIND_EVENT = "based:find";

export interface KeyLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Am Mac gehört ⌃ dem Text (⌃K löscht bis zum Zeilenende, ⌃N und ⌃P wechseln die Zeile): dort zählt nur ⌘. Ferngesteuerte
 * Browser geben sich als Mac aus, drücken aber die Tasten des Rechners, auf dem sie laufen (Linux: Strg).
 */
export const commandOnly = () => isApple() && !globalThis.navigator?.webdriver;

export function matchShortcut(e: KeyLike, { apple = commandOnly() }: { apple?: boolean } = {}): ShortcutAction | undefined {
  const mod = e.metaKey || (e.ctrlKey && !apple);
  if (!mod) return undefined;
  const k = e.key.toLowerCase();
  const code = e.code ?? "";
  // ⌥ verändert e.key auf dem Mac (⌥N → „˜“): für ⌥⌘N den physischen Code nehmen.
  if (e.altKey && !e.shiftKey && (code === "KeyN" || k === "n")) return { kind: "newPage" };
  if (e.altKey && e.shiftKey && (code === "KeyM" || k === "m")) return { kind: "voiceNote" };
  // Belegungen, die „[“ und „]“ erst mit ⌥ schreiben: ⌘ und das Zeichen gelten auch dort (Astra, E16-027).
  if (apple && e.altKey && !e.shiftKey && (k === "[" || k === "]")) return { kind: k === "[" ? "back" : "forward" };
  if (e.altKey) return undefined;
  if (e.shiftKey) {
    if (code === "KeyL" || k === "l") return { kind: "toggleTheme" };
    if (code === "KeyG" || k === "g") return { kind: "findStep", delta: -1 };
    if (code === "KeyB" || k === "b") return { kind: "reportProblem" };
    if (code === "KeyU" || k === "u") return { kind: "openParent" };
    if (code === "KeyH" || k === "h") return { kind: "home" };
    if (code === "KeyE" || k === "e") return { kind: "focusSidebar" };
    // ⇧ macht aus „/“ ein „?“ (US) bzw. je nach Belegung etwas anderes: die physische Taste zählt
    if (code === "Slash" || k === "?") return { kind: "shortcuts" };
    if (k === "ö" || k === "ä") return { kind: "cycleTab", delta: k === "ä" ? 1 : -1 };
    if (code === "BracketLeft" || code === "BracketRight") return { kind: "cycleTab", delta: code === "BracketRight" ? 1 : -1 };
    return undefined;
  }
  if (k === "k" || k === "p") return { kind: "quickFind" };
  if (k === "n") return { kind: "palette" };
  if (k === ",") return { kind: "settings" };
  if (k === "t") return { kind: "newTab" };
  if (k === "w") return { kind: "closeTab" };
  if (k === "l") return { kind: "copyLink" };
  if (k === "f") return { kind: "find" };
  if (k === "g") return { kind: "findStep", delta: 1 };
  // Deutsche Tastatur: „[“ und „]“ brauchen dort ⌥, macOS nimmt ⌘Ö und ⌘Ä (keys.ts, setKeyboardLayout).
  if (k === "[" || k === "ö") return { kind: "back" };
  if (k === "]" || k === "ä") return { kind: "forward" };
  const digit = /^Digit([1-9])$/.exec(code)?.[1] ?? (/^[1-9]$/.test(k) ? k : undefined);
  if (digit) return { kind: "tab", index: digit === "9" ? -1 : Number(digit) - 1 };
  return undefined;
}

/** BSD-168: Ziel von ⇧⌘U – die Elternseite laut Seitenleisten-Struktur; oberste Seiten haben keine. */
export function parentPage(outline: { nodes: Readonly<Record<string, { parent?: string | undefined } | undefined>> } | undefined, id: string): string | undefined {
  const parent = outline?.nodes[id]?.parent;
  return parent && outline?.nodes[parent] ? parent : undefined;
}
