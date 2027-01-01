// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ⌘K lernt wie Alfred (28.12.2026): Was man zu einer Eingabe öffnet, steht beim nächsten Mal zu derselben Eingabe oben
// („Top Result Keyword Latching“), und was man in den letzten vier Wochen oft über ⌘K geöffnet hat, rückt nach vorn.
// https://www.alfredapp.com/help/kb/understanding-result-ordering/
// Bleibt auf diesem Gerät (localStorage), wie die zuletzt geöffneten Seiten; nichts davon steht im Workspace.
import { workspaceKey } from "./localWorkspace.js";
import { fold } from "@based/core";

export interface Pick { q: string; id: string; at: number }

export const HABIT_DAYS = 28;
const KEY = workspaceKey("based.searchHabits"), MAX = 400, MAX_QUERY = 64, DAY = 86_400_000;
/** Höchstens so viele Punkte bringt Gewohnheit: mehr als eine Stufe der Suche, nie vor einen genauen Titel (core/search). */
export const HABIT_POINTS = 25;

const normal = (query: string) => fold(query.trim()).replace(/\s+/g, " ");

export function readPicks(now = Date.now()): Pick[] {
  try {
    const all: unknown = JSON.parse(globalThis.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(all) ? (all as Partial<Pick>[]).filter((p): p is Pick =>
      typeof p?.q === "string" && typeof p.id === "string" && typeof p.at === "number" && now - p.at < HABIT_DAYS * DAY) : [];
  } catch {
    return [];
  }
}

/** Befehle, die Arbeit starten oder die Eingabe selbst enthalten, werden nie von allein der erste Treffer. */
const learns = (id: string) => !/^command:(?:team\.|open-link:)/.test(id);

/** `id`: Kennung des Eintrags in Quick Find (`page:…`, `command:…` oder die Adresse eines Dings). */
export function recordPick(query: string, id: string, now = Date.now()): void {
  const q = normal(query);
  if (!q || q.length > MAX_QUERY || !learns(id)) return;
  try {
    globalThis.localStorage.setItem(KEY, JSON.stringify([...readPicks(now), { q, id, at: now }].slice(-MAX)));
  } catch {
    // gesperrter oder voller Speicher: dann lernt die Suche hier nichts
  }
}

export interface Habits {
  /** Der Eintrag für diese Eingabe. `exact`: genau so getippt, sonst erst der Anfang einer früheren Eingabe. */
  top?: { id: string; exact: boolean };
  /** Punkte je Eintrag aus der Häufigkeit. */
  points: Map<string, number>;
}

export function habitsFor(query: string, picks: readonly Pick[], now = Date.now()): Habits {
  const q = normal(query), points = new Map<string, number>();
  if (!q) return { points };
  const exact = new Map<string, number>(), started = new Map<string, number>();
  const add = (m: Map<string, number>, id: string, n: number) => m.set(id, (m.get(id) ?? 0) + n);
  for (const p of picks) {
    // Jede Wahl zählt, frische mehr als alte; nach vier Wochen ist sie vergessen.
    const weight = Math.min(1, 1 - (now - p.at) / (HABIT_DAYS * DAY));
    if (weight <= 0) continue;
    add(points, p.id, weight);
    if (p.q === q) add(exact, p.id, weight);
    else if (p.q.startsWith(q)) add(started, p.id, weight);
  }
  const best = (m: Map<string, number>) => [...m].reduce<[string, number] | undefined>((a, b) => (a && a[1] > b[1] ? a : b), undefined)?.[0];
  const id = best(exact) ?? best(started);
  for (const [k, n] of points) points.set(k, Math.min(HABIT_POINTS, n * 6));
  return { points, ...(id !== undefined ? { top: { id, exact: exact.size > 0 } } : {}) };
}
