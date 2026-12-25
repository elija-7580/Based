// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Titel-Tabelle der Shell (ShellState.titles): React braucht bei jeder Änderung ein neues Objekt, aber eine Kopie aller
// Einträge je Titeländerung kostete bei 120 000 Titeln (20 000 Seiten + Datenbankzeilen) ~20 ms im Hauptthread – bei
// jeder Taste im Seitentitel und in jeder Titelzelle. Hier teilen sich die Stände eine Grundtabelle; jeder neue Stand
// trägt nur eine kleine Schicht mit den Änderungen. Wird die Schicht zu groß, wird zusammengelegt (selten, linear).
// Dazwischen liegt eine mittlere Schicht: nach einem Pull mit tausenden Titeln kopierte sonst jede Taste alle davon.

/** So viele Änderungen trägt die oberste Schicht, die jeder neue Stand kopiert. */
const TOP = 256;

const GONE: unique symbol = Symbol("gone");

/** Unveränderliche Map mit billigen Änderungen (`with`). Werte sind nie `undefined`. */
export class LayeredMap<K, V> implements ReadonlyMap<K, V> {
  readonly size: number;
  private flatCache: Map<K, V> | undefined;

  private constructor(
    private readonly base: ReadonlyMap<K, V>,
    /** Ältere Änderungen, von vielen Ständen geteilt. */
    private readonly mid: ReadonlyMap<K, V | typeof GONE>,
    private readonly top: ReadonlyMap<K, V | typeof GONE>,
    size: number,
  ) {
    this.size = size;
  }

  static of<K, V>(entries: Iterable<readonly [K, V]> = []): LayeredMap<K, V> {
    const base = new Map<K, V>(entries);
    return new LayeredMap<K, V>(base, new Map(), new Map(), base.size);
  }

  get(key: K): V | undefined {
    const v = this.top.get(key);
    return v === undefined ? this.lower(key) : v === GONE ? undefined : v;
  }

  has(key: K): boolean {
    return this.get(key) !== undefined;
  }

  /** Stand unter der obersten Schicht. */
  private lower(key: K): V | undefined {
    const v = this.mid.get(key);
    return v === undefined ? this.base.get(key) : v === GONE ? undefined : v;
  }

  /**
   * Neuer Stand mit den Änderungen (`undefined` = entfernen); dieser bleibt, wie er ist. Kosten: höchstens `TOP`
   * Einträge; alle `TOP` Änderungen die mittlere Schicht, und erst wenn die ein Achtel der Grundtabelle (mindestens
   * 1 024) übersteigt, die ganze Tabelle.
   */
  with(changes: Iterable<readonly [K, V | undefined]>): LayeredMap<K, V> {
    const top = new Map(this.top);
    let size = this.size;
    for (const [k, v] of changes) {
      const cur = top.get(k), under = this.lower(k);
      const had = cur === undefined ? under !== undefined : cur !== GONE;
      if (v === undefined) {
        if (!had) continue;
        size -= 1;
        if (under !== undefined) top.set(k, GONE);
        else top.delete(k);
      } else {
        if (!had) size += 1;
        if (under === v) top.delete(k);
        else top.set(k, v);
      }
    }
    if (top.size <= TOP) return new LayeredMap(this.base, this.mid, top, size);
    const mid = new Map(this.mid);
    for (const [k, v] of top) {
      if (v === GONE ? !this.base.has(k) : this.base.get(k) === v) mid.delete(k);
      else mid.set(k, v);
    }
    const next = new LayeredMap<K, V>(this.base, mid, new Map(), size);
    if (mid.size <= Math.max(1024, this.base.size >> 3)) return next;
    const flat = next.flat();
    return new LayeredMap<K, V>(flat, new Map(), new Map(), flat.size);
  }

  /** Alle Einträge als gewöhnliche Map (einmal je Stand gebaut, nur für Durchläufe). */
  private flat(): Map<K, V> {
    if (this.flatCache) return this.flatCache;
    // Ohne Schicht ist die Grundtabelle schon der Stand (sie wird nie verändert, nur zum Lesen herausgegeben).
    if (this.mid.size === 0 && this.top.size === 0 && this.base instanceof Map) return (this.flatCache = this.base);
    const out = new Map<K, V>();
    for (const k of this.base.keys()) {
      const v = this.get(k);
      if (v !== undefined) out.set(k, v);
    }
    for (const layer of [this.mid, this.top]) for (const k of layer.keys()) {
      const v = this.base.has(k) ? undefined : this.get(k);
      if (v !== undefined) out.set(k, v);
    }
    this.flatCache = out;
    return out;
  }

  forEach(fn: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown): void {
    this.flat().forEach((v, k) => fn.call(thisArg, v, k, this));
  }

  entries() {
    return this.flat().entries();
  }

  keys() {
    return this.flat().keys();
  }

  values() {
    return this.flat().values();
  }

  [Symbol.iterator]() {
    return this.flat()[Symbol.iterator]();
  }
}
