// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Nur Home lädt den lokalen Zustand; Uhr- und Chat-Hooks dürfen ihn nicht ins Startskript ziehen.
import { useSyncExternalStore } from "react";

// Startseite als Liste: Einträge, die mit „e“ aus der Liste genommen wurden (Termine, Ergebnisse von Agenten). Fällige
// Zeilen werden stattdessen in ihrer Datenbank abgehakt. Nur dieses Gerät; die letzten 300 Schlüssel.
const DONE_KEY = "based.home.done";
const doneListeners = new Set<() => void>();
const storedDone = (): ReadonlySet<string> | undefined => {
  let raw: string | null;
  try {
    const storage = globalThis.localStorage;
    if (!storage) return undefined;
    raw = storage.getItem(DONE_KEY);
  } catch {
    return undefined;
  }
  // Beschädigte lokale Einstellungen können beim nächsten Befehl wie bisher neu angelegt werden.
  try {
    const keys: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set<string>();
  }
};
let done: ReadonlySet<string> = storedDone() ?? new Set<string>();
// Nur noch nicht gesicherte Änderungen gehören zum lokalen Stand. Sonst könnten alte Einträge aus einem Fenster
// wieder auftauchen, obwohl ein anderes sie bereits wiederhergestellt hat (sein storage-Ereignis steht noch aus).
// Je Schlüssel nur der letzte Befehl; auch Undo bleibt bis zum Sichern erhalten. Die sichtbare Liste bleibt auf 300 begrenzt.
const pendingDone = new Map<string, boolean>();
const withPendingDone = (stored: ReadonlySet<string>) => {
  const next = new Set(stored);
  for (const [key, hidden] of pendingDone) {
    if (hidden) next.add(key);
    else next.delete(key);
  }
  return new Set([...next].slice(-300));
};
const updateDone = (key: string, hidden: boolean) => {
  pendingDone.delete(key);
  pendingDone.set(key, hidden);
  const stored = storedDone();
  done = withPendingDone(stored ?? done);
  if (stored) {
    try {
      globalThis.localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
      pendingDone.clear();
    } catch {
      // Nur für diese Sitzung, bis das Sichern wieder möglich ist.
    }
  }
  for (const fn of doneListeners) fn();
};

export const doneItems = {
  get: (): ReadonlySet<string> => done,
  subscribe: (fn: () => void) => {
    doneListeners.add(fn);
    return () => void doneListeners.delete(fn);
  },
  add: (key: string) => updateDone(key, true),
  remove: (key: string) => updateDone(key, false),
};
globalThis.window?.addEventListener("storage", (e) => {
  if (e.key !== DONE_KEY && e.key !== null) return;
  const stored = storedDone();
  if (!stored) return;
  done = withPendingDone(stored);
  for (const fn of doneListeners) fn();
});

export const useDoneItems = () => useSyncExternalStore(doneItems.subscribe, doneItems.get);
