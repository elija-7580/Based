// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: „Write with a pen“ (Einstellungen → Home & pages). Standard aus, je Gerät: Eingeschaltet gehen Bilder der
// Schrift laufend an ein Modell. Gemerkt wird auch, welches Modell das darf; ein anderes fragt neu.
import { workspaceKey } from "./localWorkspace.js";

const KEY = workspaceKey("based.pen.text");
interface Stored { on: boolean; model?: string }

const listeners = new Set<() => void>();
let cache: Stored | undefined;

export function readPen(raw: string | null | undefined): Stored {
  try {
    const v: unknown = raw ? JSON.parse(raw) : undefined;
    if (!v || typeof v !== "object" || (v as Stored).on !== true) return { on: false };
    const { model } = v as Stored;
    return { on: true, ...(typeof model === "string" ? { model } : {}) };
  } catch {
    return { on: false };
  }
}
function stored(): Stored {
  try { return (cache ??= readPen(globalThis.localStorage?.getItem(KEY))); } catch { return (cache = { on: false }); }
}
function save(next: Stored) {
  cache = next;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)); } catch { /* nur für diese Sitzung */ }
  for (const f of [...listeners]) f();
}
function onStorage(e: StorageEvent) {
  if (e.key !== null && e.key !== KEY) return;
  cache = undefined;
  for (const f of [...listeners]) f();
}

export const penWriting = {
  get: (): boolean => stored().on,
  /** Ausschalten vergisst auch das erlaubte Modell. */
  set: (on: boolean) => save({ on }),
  approved: (model: string): boolean => stored().on && stored().model === model,
  approve: (model: string) => { if (stored().on) save({ on: true, model }); },
  subscribe: (f: () => void) => {
    if (!listeners.size) globalThis.window?.addEventListener("storage", onStorage);
    listeners.add(f);
    return () => {
      listeners.delete(f);
      if (!listeners.size) globalThis.window?.removeEventListener("storage", onStorage);
    };
  },
};

/** Ein Stift ist vorab nicht zu erkennen. Ohne Berührung gibt es sicher keinen, dann fehlt die Einstellung. */
export const penPossible = (): boolean => (globalThis.navigator?.maxTouchPoints ?? 0) > 0;
