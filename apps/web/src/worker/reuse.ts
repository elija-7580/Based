// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Jede Nachricht des Store-Workers ist eine frische Kopie: Auch ein unveränderter Stand (Agenten, fällige Zeilen) hat
// lauter neue Objekte, und alles, was daran hängt (useMemo, useEffect), rechnet und fragt erneut. `reuse` gibt den
// neuen Stand zurück, aber mit den alten Objekten überall dort, wo der Inhalt gleich geblieben ist – ganz gleich
// geblieben ist also `reuse(alt, neu) === alt`.

type Dict = Record<string, unknown>;
const isDict = (v: object): v is Dict => {
  const p: unknown = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};
const idOf = (v: unknown): string | undefined => {
  const id = typeof v === "object" && v !== null ? (v as { id?: unknown }).id : undefined;
  return typeof id === "string" ? id : undefined;
};

/** `next`, mit den Teilen aus `prev`, deren Inhalt gleich ist. Verändert keins von beiden. */
export function reuse<T>(prev: T | undefined, next: T): T;
export function reuse(prev: unknown, next: unknown): unknown {
  if (Object.is(prev, next)) return prev;
  if (typeof prev !== "object" || typeof next !== "object" || prev === null || next === null) return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(prev)) return next;
    const old: readonly unknown[] = prev;
    // Listen sind oft nach Zeit sortiert: ein neuer Eintrag vorn verschiebt alle. Mit Kennung zählt die Kennung.
    let byID: Map<string, unknown> | undefined;
    let same = old.length === next.length;
    const out = next.map((v: unknown, i) => {
      const id = idOf(v);
      let was = old[i];
      if (id !== undefined && idOf(was) !== id) {
        byID ??= new Map(old.map((o) => [idOf(o) ?? "", o] as const));
        was = byID.get(id);
      }
      const r = reuse(was, v);
      if (r !== old[i]) same = false;
      return r;
    });
    return same ? prev : out;
  }
  // Bytes, Map, Date …: nie verglichen, immer der neue Wert.
  if (Array.isArray(prev) || !isDict(prev) || !isDict(next)) return next;
  const keys = Object.keys(next);
  let same = Object.keys(prev).length === keys.length;
  // `__proto__` als eigener Schlüssel (aus JSON möglich): Zuweisen setzte den Prototyp statt des Felds.
  if (Object.hasOwn(next, "__proto__")) return next;
  const out: Dict = {};
  for (const k of keys) {
    const had = Object.hasOwn(prev, k);
    out[k] = had ? reuse(prev[k], next[k]) : next[k];
    if (!had || !Object.is(out[k], prev[k])) same = false;
  }
  return same ? prev : out;
}
