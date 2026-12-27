// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ruhig bleiben, während der Sync liefert (26. 12. 2026): Jede Nachricht des Workers ändert den `ShellState`. Die App
// las ihn als Ganzes, also zeichnete ein neuer Titel irgendeiner Seite Leiste, Reiter und den offenen Bereich neu.
// Hier liest jeder nur, was er zeigt:
//   useShell(client, (s) => s.ready)      ein Wert; der Selektor gibt Einfaches oder ein Stück aus dem Zustand zurück
//   useTitle(client, id), useTitles(…)    Titel einzelner Seiten
//   <LiveState client>{(state) => …}</LiveState>   ganze Bereiche: neu nur, wenn sich ein Feld ändert, das sie lasen
import { sameJSON } from "@based/core";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ShellState, StoreClient } from "../worker/client.js";

type Source = Pick<StoreClient, "subscribe" | "getState">;

/**
 * Ein Ausschnitt des Zustands. Ohne `same` muss der Selektor Einfaches oder ein Stück aus dem Zustand liefern (kein neues
 * Objekt); mit `same` bleibt das vorige Objekt stehen, solange beide gleich sind.
 */
export function useShell<T>(client: Source, select: (state: ShellState) => T, same: (a: T, b: T) => boolean = Object.is): T {
  const last = useRef<{ value: T } | undefined>(undefined);
  return useSyncExternalStore(client.subscribe, () => {
    const value = select(client.getState());
    if (!last.current || !same(last.current.value, value)) last.current = { value };
    return last.current.value;
  });
}

const shownStatus = ({ canUndo: _u, canRedo: _r, ...rest }: ShellState["status"]) => JSON.stringify(rest);
/** Der Sync-Stand für die Anzeige. „Rückgängig möglich“ steht nirgends und ändert sich beim ersten getippten Zeichen. */
export const useStatus = (client: Source): ShellState["status"] =>
  useShell(client, (s) => s.status, (a, b) => a === b || shownStatus(a) === shownStatus(b));

/** Titel einer Seite, `undefined`, solange sie keinen hat. */
export const useTitle = (client: Source, id: string | undefined): string | undefined =>
  useShell(client, (s) => (id === undefined ? undefined : s.titles.get(id)));

/** Titel weniger Seiten: zeichnet neu, wenn einer davon anders heißt. Die Tabelle selbst ist die aktuelle. */
export function useTitles(client: Source, ids: readonly (string | undefined)[]): ReadonlyMap<string, string> {
  useShell(client, (s) => ids.map((id) => (id === undefined ? "" : s.titles.get(id) ?? "\u0001")).join("\u0000"));
  return client.getState().titles;
}

/** Ruft `run`, sobald sich irgendein Titel ändert – zum Nachladen, ohne dass der Bereich dafür neu zeichnet. */
export function onTitles(client: Source, run: () => void): () => void {
  let titles = client.getState().titles;
  return client.subscribe(() => {
    const now = client.getState().titles;
    if (now === titles) return;
    titles = now;
    run();
  });
}

/** Ein berechneter Wert, der dasselbe Objekt bleibt, solange er dasselbe enthält. */
export function useSame<T>(value: T): T {
  const [kept, setKept] = useState(value);
  if (kept === value || sameJSON(kept, value)) return kept;
  setKept(value);
  return value;
}

/** Nachgeladenes mit demselben Inhalt behält das alte Objekt: `setRows(keepSame(rows))` zeichnet dann nichts neu. */
export const keepSame = <T,>(next: T) => <P,>(prev: P): P | T => (sameJSON(prev, next) ? prev : next);

const FIELDS = ["ready", "outline", "titles", "status", "error", "chats", "agents", "drive", "notice"] as const satisfies readonly (keyof ShellState)[];
// Kommt ein Feld in `ShellState` dazu, muss es oben stehen (sonst bekäme es ein Bereich nie zu sehen).
type Missing = Exclude<keyof ShellState, (typeof FIELDS)[number]>;
const complete: [Missing] extends [never] ? true : Missing = true;
void complete;

/**
 * Der Zustand als Sicht, die sich merkt, was gelesen wurde. `current()` liefert dieselbe Sicht, bis sich eines dieser
 * Felder ändert. Was erst später gelesen wird (in einem Klick, in einem Kind), kommt frisch und zählt ab dann mit.
 */
export function trackedState(client: Source): () => ShellState {
  let read: Map<keyof ShellState, unknown> = new Map();
  const view = (): ShellState => {
    const mine = (read = new Map<keyof ShellState, unknown>());
    const out = {};
    for (const key of FIELDS) {
      Object.defineProperty(out, key, {
        enumerable: true,
        get: () => {
          if (!mine.has(key)) mine.set(key, client.getState()[key]);
          return mine.get(key);
        },
      });
    }
    return out as ShellState;
  };
  let last = client.getState(), shown = view();
  return () => {
    const now = client.getState();
    if (now !== last) {
      last = now;
      for (const [key, value] of read) if (!Object.is(now[key], value)) { shown = view(); break; }
    }
    return shown;
  };
}

/** Gibt einem Bereich den Zustand, ohne dass die App ihn liest. Mit `key` je Bereich, damit nichts Altes mitzählt. */
export function LiveState({ client, children }: { client: Source; children: (state: ShellState) => ReactNode }) {
  const [current] = useState(() => trackedState(client));
  return children(useSyncExternalStore(client.subscribe, current));
}
