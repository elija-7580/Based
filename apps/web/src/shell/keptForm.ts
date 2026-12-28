// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Formular mit längeren Texten, das beim Ende der App noch offen war, geht beim nächsten Öffnen so weiter, wie es war
// (27.12.2026). Nur solange das, worauf es beruht, noch dasteht wie damals; sonst zeigte es alte Angaben als neue.
import { composerDraft } from "./composerDraft.js";

export interface KeptForm<T> {
  /** Der frühere Stand, falls es einen gibt. */
  begun: T | undefined;
  keep(now: T): void;
  /** Gespeichert oder verworfen. */
  drop(): void;
}

/** Einmal je offenem Formular (`useState(() => …)`); `opened`: womit es ohne früheren Stand aufginge. */
export function keptForm<T>(scope: string, opened: T): KeptForm<T> {
  const draft = composerDraft("form:" + scope), was = JSON.stringify(opened);
  let begun: T | undefined;
  try {
    const kept = JSON.parse(draft.read() || "null") as { was: string; now: T } | null;
    if (kept?.was === was) begun = kept.now;
  } catch { /* kaputt: von vorn */ }
  const write = (text: string) => { if (text !== draft.read()) draft.write(text); };
  return {
    begun,
    keep: (now) => write(JSON.stringify(now) === was ? "" : JSON.stringify({ was, now })),
    drop: () => write(""),
  };
}
