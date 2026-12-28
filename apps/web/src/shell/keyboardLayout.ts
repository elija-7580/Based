// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welche Tastatur hier getippt wird, damit die Hilfe die Tasten nennt, die es darauf gibt (M304). Chromium sagt es,
// WebKit und damit die Mac-App nicht: dort verrät es der erste Buchstabe, der auf QWERTZ woanders liegt. Gemerkt wird nur
// die Belegung, nie was getippt wurde, und nur auf diesem Gerät.
import { setKeyboardLayout, type KeyboardLayout } from "@based/ui";

const KEY = "based.keyboardLayout";

/** Belegung laut einem Tastendruck; `undefined`, wenn diese Taste auf beiden dasselbe schreibt. */
export function layoutOf(e: { key: string; code: string }): KeyboardLayout | undefined {
  const k = e.key.toLowerCase();
  if (e.code === "KeyY" || e.code === "KeyZ") return k === (e.code === "KeyY" ? "z" : "y") ? "qwertz" : k === e.code[3]!.toLowerCase() ? "us" : undefined;
  if (e.code === "Semicolon") return k === "ö" ? "qwertz" : k === ";" || k === ":" ? "us" : undefined;
  if (e.code === "Quote") return k === "ä" ? "qwertz" : k === "'" || k === '"' ? "us" : undefined;
  return undefined;
}

type Keyboard = { getLayoutMap?(): Promise<{ get(code: string): string | undefined }> };

/** Beim Start einmal: das Gemerkte übernehmen und auf den nächsten Hinweis hören. */
export function watchKeyboardLayout(win: Window = window): () => void {
  let known: KeyboardLayout | undefined;
  const learn = (next: KeyboardLayout | undefined) => {
    if (!next || next === known) return;
    known = next;
    setKeyboardLayout(next);
    try { win.localStorage.setItem(KEY, next); } catch { /* ohne Speicher gilt es bis zum Neuladen */ }
  };
  try {
    const saved = win.localStorage.getItem(KEY);
    if (saved === "qwertz" || saved === "us") learn(saved);
  } catch { /* gesperrter Speicher */ }
  void (win.navigator as Navigator & { keyboard?: Keyboard }).keyboard?.getLayoutMap?.()
    .then((map) => learn(layoutOf({ code: "KeyY", key: map.get("KeyY") ?? "" })), () => undefined);
  const on = (e: KeyboardEvent) => learn(layoutOf(e));
  win.addEventListener("keydown", on, true);
  return () => win.removeEventListener("keydown", on, true);
}
