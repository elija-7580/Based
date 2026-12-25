// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Wörterbuch und Fundstellen des Suchindex (search.ts). Jeder gefaltete Text ist ein nummerierter Eintrag; zu jedem
// Wort (zusammenhängende Buchstaben/Ziffern) stehen die Nummern der Einträge, in denen es vorkommt.
//
// Teilwörter bleiben genau: Ein Begriff nur aus Buchstaben und Ziffern kommt genau dann in einem Text vor, wenn er in
// einem seiner Wörter vorkommt. Statt alle Texte abzusuchen, genügt deshalb das Wörterbuch (die Wörter liegen dafür in
// Stapeln hintereinander in je einer Zeichenkette) – danach werden nur noch Nummernlisten vereinigt.
//
// Fundstellen werden nur angehängt, nie gesucht und entfernt: eine geänderte Stelle bekommt eine neue Nummer, die alte
// ist tot (das weiß der Suchindex). `compact` räumt tote Nummern auf, ohne die Texte neu zu zerlegen.

const WORD_POINT = /^[\p{L}\p{N}]$/u;
const HAS_DIGIT = /\p{N}/u;
/** Klasse je UTF-16-Einheit: 0 unbekannt, 1 Wortzeichen, 2 sonst, 3 erste Hälfte eines Ersatzpaars. */
const CLASS = new Uint8Array(65_536);
function classify(c: number): number {
  return (CLASS[c] = c >= 0xd800 && c <= 0xdbff ? 3 : WORD_POINT.test(String.fromCharCode(c)) ? 1 : 2);
}
/** Steht bei `i` ein Ersatzpaar, das ein Buchstabe oder eine Ziffer ist? */
function wordPair(text: string, i: number): boolean {
  const low = text.charCodeAt(i + 1);
  return low >= 0xdc00 && low <= 0xdfff && WORD_POINT.test(String.fromCodePoint(text.codePointAt(i)!));
}

const FNV = 16_777_619;
/** 1024 Wörter je Stapel. */
const PILE_BITS = 10;
/** Fundstellen liegen in Seiten zu 16 384 Zahlen; ein Block ist [voriger Block, Platz << 16 | belegt, Nummern …]. */
const PAGE_BITS = 14, PAGE = 1 << PAGE_BITS, MAX_ROOM = 1022;

function grown<T extends Int32Array | Uint8Array>(a: T, need: number, make: new (n: number) => T): T {
  if (need <= a.length) return a;
  const next = new make(Math.max(need, a.length * 2));
  next.set(a);
  return next;
}

export const setBit = (bits: Uint32Array, i: number) => { bits[i >>> 5]! |= 1 << (i & 31); };
export const hasBit = (bits: Uint32Array, i: number) => (bits[i >>> 5]! & (1 << (i & 31))) !== 0;

export class WordIndex {
  /** Wort je Nummer (`undefined`: frei). */
  private words: (string | undefined)[] = [];
  private hashes = new Int32Array(1024);
  /** Vorkommen über alle lebenden Einträge (mehrfach im selben Text zählt mehrfach). */
  private counts = new Int32Array(1024);
  /** 1: zählt für Tippfehler und Wortformen (3–40 Zeichen, ohne Ziffern). */
  private spelled = new Uint8Array(1024);
  /** Erste Fundstelle (die meisten Wörter haben nur eine), weitere in Blöcken ab `tail`. */
  private first = new Int32Array(1024);
  private tail = new Int32Array(1024);
  private free: number[] = [];
  /** Offene Streutabelle: Nummer + 1, 0 leer, -1 gelöscht. */
  private table = new Int32Array(4096);
  private used = 0;
  private pages: Int32Array[] = [];
  private pageFill = PAGE;
  /** Wörter je Stapel hintereinander (mit Trennzeichen) und ihre Anfänge; `undefined`: neu zu bauen. */
  private piles: ({ text: string; starts: Int32Array } | undefined)[] = [];
  private scratch = new Int32Array(256);

  /** Trägt die Wörter eines Textes unter `entry` ein. `entry` ist größer als jede bisherige Nummer. */
  add(entry: number, text: string): void {
    const n = this.scan(text, true);
    for (let i = 0; i < n; i++) {
      const w = this.scratch[i]!;
      this.counts[w]! += 1;
      this.append(w, entry);
    }
  }

  /** Zählt die Wörter eines Textes herunter, dessen Eintrag nicht mehr lebt. */
  forget(text: string): void {
    const n = this.scan(text, false);
    for (let i = 0; i < n; i++) {
      const w = this.scratch[i]!;
      if ((this.counts[w]! -= 1) === 0) this.drop(w);
    }
  }

  /** Wörter, die `part` enthalten (nur Buchstaben/Ziffern); `starts`: nur die, die damit beginnen. */
  containing(part: string, starts = false): number[] {
    const out: number[] = [];
    for (let p = 0; p < this.piles.length; p++) {
      const { text, starts: at } = this.pile(p), base = p << PILE_BITS;
      let k = 0;
      for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, at[k]!)) {
        // Zu welchem Wort gehört die Stelle? Meist liegt es nah hinter dem letzten.
        if (at[k + 1]! <= i) {
          let lo = k + 1, hi = at.length - 1;
          while (hi - lo > 1) { const mid = (lo + hi) >>> 1; if (at[mid]! <= i) lo = mid; else hi = mid; }
          k = lo;
        }
        if (!starts || at[k] === i) out.push(base + k);
        k += 1;
        if (k >= at.length - 1) break;
      }
    }
    return out;
  }

  /** Wörter, deren erste Zeichen `near` für möglich hält und die `match` annimmt (Tippfehler, Wortformen). */
  matching(near: (length: number, c0: number, c1: number, c2: number) => boolean, match: (word: string) => boolean): number[] {
    const out: number[] = [];
    for (let p = 0; p < this.piles.length; p++) {
      const { text, starts: at } = this.pile(p), base = p << PILE_BITS;
      for (let k = 0; k + 1 < at.length; k++) {
        const s = at[k]!, length = at[k + 1]! - s - 1;
        if (length <= 0 || !near(length, text.charCodeAt(s), text.charCodeAt(s + 1), text.charCodeAt(s + 2))) continue;
        if (match(this.words[base + k]!)) out.push(base + k);
      }
    }
    return out;
  }

  word(w: number): string { return this.words[w]!; }

  /** Häufigkeit eines Wortes, das für Tippfehler zählt; sonst 0. */
  frequency(w: number): number { return this.spelled[w] ? this.counts[w]! : 0; }

  frequencyOf(word: string): number {
    let h = 0;
    for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), FNV);
    const w = this.find(word, 0, word.length, h);
    return w < 0 ? 0 : this.frequency(w);
  }

  /** Setzt die Nummern aller Einträge mit einem der Wörter (tote eingeschlossen). */
  mark(words: readonly number[], bits: Uint32Array): void {
    for (const w of words) {
      const e = this.first[w]!;
      if (e < 0) continue;
      setBit(bits, e);
      for (let a = this.tail[w]!; a !== 0;) {
        const page = this.pages[a >>> PAGE_BITS]!, at = a & (PAGE - 1), end = at + 2 + (page[at + 1]! & 0xffff);
        for (let i = at + 2; i < end; i++) { const x = page[i]!; bits[x >>> 5]! |= 1 << (x & 31); }
        a = page[at]!;
      }
    }
  }

  /** Neue Nummern nach dem Aufräumen: `to[alt]` = neu oder -1; die Reihenfolge bleibt. */
  compact(to: Int32Array): void {
    const old = this.pages;
    this.pages = [];
    this.pageFill = PAGE;
    let list = new Int32Array(1024);
    for (let w = 0; w < this.words.length; w++) {
      if (this.words[w] === undefined || this.first[w]! < 0) continue;
      // Blöcke hängen rückwärts aneinander: von hinten füllen.
      let n = 1;
      for (let a = this.tail[w]!; a !== 0;) { const page = old[a >>> PAGE_BITS]!, at = a & (PAGE - 1); n += page[at + 1]! & 0xffff; a = page[at]!; }
      if (n > list.length) list = new Int32Array(n * 2);
      let i = n;
      for (let a = this.tail[w]!; a !== 0;) {
        const page = old[a >>> PAGE_BITS]!, at = a & (PAGE - 1), k = page[at + 1]! & 0xffff;
        i -= k;
        list.set(page.subarray(at + 2, at + 2 + k), i);
        a = page[at]!;
      }
      list[0] = this.first[w]!;
      let live = 0;
      for (let j = 0; j < n; j++) { const e = to[list[j]!]!; if (e >= 0) list[live++] = e; }
      this.first[w] = live > 0 ? list[0]! : -1;
      this.tail[w] = 0;
      for (let j = 1; j < live;) {
        const k = Math.min(live - j, MAX_ROOM), a = this.block(this.tail[w]!, k, k);
        this.pages[a >>> PAGE_BITS]!.set(list.subarray(j, j + k), (a & (PAGE - 1)) + 2);
        this.tail[w] = a;
        j += k;
      }
    }
  }

  private append(w: number, entry: number): void {
    const f = this.first[w]!;
    if (f < 0) { this.first[w] = entry; return; }
    const a = this.tail[w]!;
    if (a === 0) {
      if (f === entry) return; // Wort mehrfach im selben Text
      this.start(w, 0, 2, entry);
      return;
    }
    const page = this.pages[a >>> PAGE_BITS]!, at = a & (PAGE - 1), head = page[at + 1]!, n = head & 0xffff, room = head >>> 16;
    if (page[at + 1 + n] === entry) return;
    if (n < room) { page[at + 2 + n] = entry; page[at + 1] = head + 1; }
    else this.start(w, a, Math.min(MAX_ROOM, room * 2 + 2), entry);
  }

  private start(w: number, prev: number, room: number, entry: number): void {
    const a = this.block(prev, room, 1);
    this.pages[a >>> PAGE_BITS]![(a & (PAGE - 1)) + 2] = entry;
    this.tail[w] = a;
  }

  private block(prev: number, room: number, n: number): number {
    if (this.pageFill + room + 2 > PAGE) {
      this.pages.push(new Int32Array(PAGE));
      this.pageFill = this.pages.length === 1 ? 1 : 0; // Adresse 0 heißt „kein Block“
    }
    const a = ((this.pages.length - 1) << PAGE_BITS) + this.pageFill, page = this.pages.at(-1)!;
    page[this.pageFill] = prev;
    page[this.pageFill + 1] = (room << 16) | n;
    this.pageFill += room + 2;
    return a;
  }

  /** Zerlegt `text`; die Wortnummern stehen danach in `scratch`. Unbekannte Wörter werden angelegt oder übergangen. */
  private scan(text: string, create: boolean): number {
    const cls = CLASS, end = text.length;
    let n = 0, start = -1, h = 0;
    for (let i = 0; i <= end; i++) {
      let c = 0, k = 2;
      if (i < end) {
        c = text.charCodeAt(i);
        k = cls[c]!;
        if (k === 0) k = classify(c);
        if (k === 3) {
          if (wordPair(text, i)) {
            if (start < 0) { start = i; h = 0; }
            h = Math.imul(h ^ c, FNV);
            c = text.charCodeAt(++i);
            k = 1;
          }
        }
      }
      if (k === 1) {
        if (start < 0) { start = i; h = 0; }
        h = Math.imul(h ^ c, FNV);
      } else if (start >= 0) {
        let w = this.find(text, start, i, h);
        if (w < 0 && create) w = this.create(text, start, i, h);
        if (w >= 0) {
          if (n === this.scratch.length) this.scratch = grown(this.scratch, n + 1, Int32Array);
          this.scratch[n++] = w;
        }
        start = -1;
      }
    }
    return n;
  }

  private find(text: string, from: number, to: number, h: number): number {
    const mask = this.table.length - 1, length = to - from;
    for (let p = (h ^ (h >>> 15)) & mask; ; p = (p + 1) & mask) {
      const v = this.table[p]!;
      if (v === 0) return -1;
      if (v < 0 || this.hashes[v - 1] !== h) continue;
      const word = this.words[v - 1]!;
      if (word.length !== length) continue;
      let i = 0;
      while (i < length && word.charCodeAt(i) === text.charCodeAt(from + i)) i++;
      if (i === length) return v - 1;
    }
  }

  private create(text: string, from: number, to: number, h: number): number {
    const w = this.free.pop() ?? this.words.length;
    let word = text.slice(from, to);
    // Längere Ausschnitte hält V8 als Verweis auf den ganzen Text: eine eigene Kopie, damit er freigegeben werden kann.
    if (word.length > 12) word = (" " + word).slice(1);
    if (w >= this.hashes.length) {
      this.hashes = grown(this.hashes, w + 1, Int32Array);
      this.counts = grown(this.counts, w + 1, Int32Array);
      this.first = grown(this.first, w + 1, Int32Array);
      this.tail = grown(this.tail, w + 1, Int32Array);
      this.spelled = grown(this.spelled, w + 1, Uint8Array);
    }
    this.words[w] = word;
    this.hashes[w] = h;
    this.counts[w] = 0;
    this.first[w] = -1;
    this.tail[w] = 0;
    this.spelled[w] = word.length >= 3 && word.length <= 40 && !HAS_DIGIT.test(word) ? 1 : 0;
    this.piles[w >>> PILE_BITS] = undefined;
    if ((this.used + 1) * 2 > this.table.length) this.rehash();
    else this.place(w);
    return w;
  }

  private place(w: number): void {
    const h = this.hashes[w]!, mask = this.table.length - 1;
    let p = (h ^ (h >>> 15)) & mask;
    while (this.table[p]! > 0) p = (p + 1) & mask;
    if (this.table[p] === 0) this.used += 1;
    this.table[p] = w + 1;
  }

  private rehash(): void {
    let live = 0;
    for (const w of this.words) if (w !== undefined) live += 1;
    let size = 4096;
    while (size < live * 3) size *= 2;
    this.table = new Int32Array(size);
    this.used = 0;
    for (let w = 0; w < this.words.length; w++) if (this.words[w] !== undefined) this.place(w);
  }

  /** Ein Wort, das nirgends mehr steht: Nummer frei, seine Fundstellen sind alle tot. */
  private drop(w: number): void {
    const h = this.hashes[w]!, mask = this.table.length - 1;
    let p = (h ^ (h >>> 15)) & mask;
    while (this.table[p] !== w + 1) p = (p + 1) & mask;
    this.table[p] = -1;
    this.words[w] = undefined;
    this.first[w] = -1;
    this.tail[w] = 0;
    this.free.push(w);
    this.piles[w >>> PILE_BITS] = undefined;
  }

  private pile(p: number): { text: string; starts: Int32Array } {
    const known = this.piles[p];
    if (known) return known;
    const list = this.words.slice(p << PILE_BITS, (p + 1) << PILE_BITS), starts = new Int32Array(list.length + 1);
    let at = 0;
    for (let i = 0; i < list.length; i++) { starts[i] = at; at += (list[i]?.length ?? 0) + 1; }
    starts[list.length] = at;
    return (this.piles[p] = { text: list.join("\n") + "\n", starts });
  }
}

/** Zusammenhängende Buchstaben/Ziffern in `text` (dieselbe Zerlegung wie im Wörterbuch). */
export const wordRuns = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];
