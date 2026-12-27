// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was das Textfeld einer Seite in der iPhone-App gerade zeigt, und welcher Block dort jeweils steht (Astra Pro P3). Das Feld
// meldet Stellen im ganzen Text. Hat ein anderes Gerät inzwischen geschrieben, zählt eine solche Stelle in der Seite nichts
// mehr: Sie wird erst zu „Block und Stelle darin“ und von dort zur Stelle in der Seite, wie sie jetzt ist. Was es nicht mehr
// gibt oder das Feld nie gezeigt hat, trifft keine Eingabe.
import type { blockCommands } from "@based/core";

/** Zeile der Seite, wie sie jetzt ist, mit ihrem Wortlaut ohne den Umbruch dahinter. */
export type LiveLine = blockCommands.FlatLine & { text: string };
export interface LivePage { lines: LiveLine[]; at: ReadonlyMap<string, number>; length: number }
/** Stück einer Zeile, `from` und `to` zählen in ihr. */
export interface LiveSpan { line: LiveLine; from: number; to: number }
/** Fortlaufendes Stück des Felds samt Umbrüchen und die Blöcke, aus denen es besteht. Fast immer eine Zeile und ein Block. */
interface Stretch { text: string; ids: string[] }
interface Found { part: Stretch; index: number; start: number }

export const livePage = (lines: LiveLine[]): LivePage => ({ lines, at: new Map(lines.map((l, i) => [l.id, i])), length: lines.length ? lines.at(-1)!.start + lines.at(-1)!.length + 1 : 0 });

/**
 * Dieselbe Stelle, nachdem aus `old` dieser Text wurde. `from` und `to` sind die Ränder einer Auswahl: Was an ihnen dazukam,
 * gehört nicht hinein, und von einem ersetzten Wort bleibt nichts gewählt. `near` ist eine Schreibmarke.
 */
export function follow(old: string, now: string, pos: number, side: "near" | "from" | "to"): number {
  if (old === now) return pos;
  const most = Math.min(old.length, now.length);
  let head = 0, tail = 0;
  while (head < most && old[head] === now[head]) head++;
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const oldEnd = old.length - tail, nowEnd = now.length - tail;
  if (pos < head || (pos === head && side !== "from")) return pos;
  if (pos > oldEnd || (pos === oldEnd && side !== "to")) return pos + now.length - old.length;
  const was = old.slice(head, oldEnd), is = now.slice(head, nowEnd);
  // An beiden Enden kam etwas dazu, oder es fiel weg: Was dazwischen steht, ist noch dasselbe.
  const more = is.indexOf(was), less = is ? was.indexOf(is) : -1;
  if (more >= 0) return pos + more;
  if (less >= 0) return head + Math.max(0, Math.min(is.length, pos - head - less));
  return side === "from" ? nowEnd : side === "to" ? head : Math.min(pos, nowEnd);
}

/** Kommt jedes Zeichen von `text` in dieser Reihenfolge in `words` vor? */
function within(text: string, words: string): boolean {
  let at = 0;
  for (let i = 0; i < words.length && at < text.length; i++) if (words[i] === text[at]) at++;
  return at === text.length;
}

export class PageShadow {
  private parts: Stretch[] = [];
  /** Schreibmarke im Feld und ihr Platz im Block, nach der letzten Eingabe. */
  private pin: { field: number; id: string; offset: number; text: string } | undefined;

  /** Das Feld zeigt jetzt diese Zeilen. */
  show(lines: readonly { id: string; text: string }[]): void {
    this.parts = lines.map((l) => ({ text: l.text + "\n", ids: [l.id] }));
    this.pin = undefined;
  }

  /** Stelle im Feld zu einer in diesem Block; `text` ist der Wortlaut, zu dem `offset` gehört. */
  spot(id: string, offset: number, text: string): number | undefined {
    let start = 0;
    for (const part of this.parts) {
      if (part.ids.includes(id)) return start + Math.min(part.text.length, follow(text + "\n", part.text, offset, "near"));
      start += part.text.length;
    }
    return undefined;
  }

  /**
   * Hinter dem letzten Umbruch steht nichts mehr: Dort gibt es kein Stück. Ist die letzte Zeile leer, ist sie gemeint: iOS
   * notiert wartende Tasten manchmal dahinter, und sonst bliebe sie als leere Zeile davor stehen.
   */
  private find(pos: number): Found | undefined {
    let start = 0;
    for (let index = 0; index < this.parts.length; index++) {
      const part = this.parts[index]!, end = start + part.text.length;
      if (pos < end || (pos === end && index === this.parts.length - 1 && (!part.text.endsWith("\n") || part.text === "\n" || part.text.endsWith("\n\n")))) return { part, index, start };
      start = end;
    }
    return undefined;
  }

  /** Die Stücke, die von einer Auswahl berührt werden. */
  private touched(from: number, to: number): Found[] {
    const out: Found[] = [], last = this.find(to)?.index ?? this.parts.length - 1;
    for (let at = this.find(from); at && at.index <= last;) {
      out.push(at);
      const index = at.index + 1, part = this.parts[index];
      at = part && { part, index, start: at.start + at.part.text.length };
    }
    return out;
  }

  private alive(part: Stretch, page: LivePage): LiveLine[] {
    return part.ids.map((id) => page.at.get(id)).filter((i) => i !== undefined).sort((a, b) => a - b).map((i) => page.lines[i]!);
  }

  /** Stelle in einem Stück → Stelle in dem, was seine Blöcke jetzt sagen. */
  private inside(part: Stretch, lines: readonly LiveLine[], local: number, side: "near" | "from" | "to"): number {
    const now = lines.map((l) => l.text + "\n").join("");
    return Math.min(now.length - 1, follow(part.text.endsWith("\n") ? part.text : part.text + "\n", now, local, side));
  }

  private place(at: Found, pos: number, side: "near" | "from" | "to", page: LivePage): number | undefined {
    const lines = this.alive(at.part, page);
    if (!lines.length) return undefined;
    let rest = this.inside(at.part, lines, pos - at.start, side);
    for (const l of lines) {
      if (rest <= l.length) return l.start + rest;
      rest -= l.length + 1;
    }
    return undefined;
  }

  private pinned(pos: number, page: LivePage): LiveSpan | undefined {
    const line = this.pin?.field === pos ? page.lines[page.at.get(this.pin.id) ?? -1] : undefined;
    if (!line) return undefined;
    const at = Math.min(line.length, follow(this.pin!.text, line.text, this.pin!.offset, "near"));
    return { line, from: at, to: at };
  }

  /**
   * Stelle oder Auswahl im Feld → in der Seite. Steht dazwischen inzwischen etwas, das im Feld nicht gewählt war, bleibt nur
   * der Anfang davon: So wird nichts entfernt, was niemand gewählt hat. `undefined`: Der Block ist nicht mehr da.
   */
  range(from: number, to: number, page: LivePage): { from: number; to: number } | undefined {
    const spot = (pos: number) => { const pin = this.pinned(pos, page); return pin && pin.line.start + pin.from; };
    if (from === to) {
      const at = this.find(from), pos = spot(from) ?? (at ? this.place(at, from, "near", page) : page.length);
      return pos === undefined ? undefined : { from: pos, to: pos };
    }
    const parts = this.touched(from, to), living = parts.filter((p) => this.alive(p.part, page).length);
    const first = living[0], last = living.at(-1);
    if (!first || !last) return parts.length ? undefined : { from: page.length, to: page.length };
    const a = (first === parts[0] ? spot(from) : undefined) ?? this.place(first, Math.max(from, first.start), "from", page)!;
    const end = last.start + last.part.text.length, open = to >= end && last.part.text.endsWith("\n");
    const b = (last === parts.at(-1) ? spot(to) : undefined) ?? this.place(last, open ? end - 1 : to, "to", page)! + (open && last === parts.at(-1) ? 1 : 0);
    const chosen = new Set(parts.flatMap((p) => p.part.ids));
    const inside = page.lines.filter((l) => l.start <= b && l.start + l.length >= a);
    const strange = inside.some((l) => !chosen.has(l.id)) || !within(inside.map((l) => l.text.slice(Math.max(0, a - l.start), Math.max(0, b - l.start))).join(""), this.words(from, to));
    return b < a || strange ? { from: a, to: a } : { from: a, to: b };
  }

  /** Die gewählten Zeilen, jede mit dem Stück, das gemeint ist. Reicht die Auswahl nur bis an den Anfang der nächsten, ist die nicht dabei. */
  spans(from: number, to: number, page: LivePage): LiveSpan[] {
    const pin = from === to ? this.pinned(from, page) : undefined;
    if (pin) return [pin];
    const out: LiveSpan[] = [];
    const parts = from === to ? [this.find(from)].filter((p) => p !== undefined) : this.touched(from, to);
    for (const p of parts) {
      if (p !== parts[0] && p.start === to) continue;
      const lines = this.alive(p.part, page);
      if (!lines.length) continue;
      const local = Math.max(0, from - p.start), end = Math.min(p.part.text.length - (p.part.text.endsWith("\n") ? 1 : 0), to - p.start);
      const a = this.inside(p.part, lines, local, from === to ? "near" : "from"), b = Math.max(a, this.inside(p.part, lines, end, from === to ? "near" : "to"));
      const hit: LiveSpan[] = [];
      let start = 0;
      for (const line of lines) {
        if (start <= b && start + line.length >= a) hit.push({ line, from: Math.max(0, a - start), to: Math.min(line.length, b - start) });
        start += line.length + 1;
      }
      if (hit.length > 1 && b > a && hit.at(-1)!.to === 0) hit.pop();
      out.push(...hit);
    }
    return out.sort((x, y) => x.line.start - y.line.start);
  }

  /** Was im Feld selbst zwischen diesen Stellen steht. */
  words(from: number, to: number): string { return this.parts.map((p) => p.text).join("").slice(from, to); }

  /** Die letzte Zeile vor dieser Stelle, die es noch gibt. */
  before(pos: number, page: LivePage): LiveLine | undefined {
    for (let i = (this.find(pos)?.index ?? this.parts.length) - 1; i >= 0; i--) { const last = this.alive(this.parts[i]!, page).at(-1); if (last) return last; }
    return undefined;
  }

  /** Das Feld hat `from`–`to` ersetzt, die Seite wurde dabei von `was` zu `now`. `caret` ist die Stelle, an der es weitergeht. */
  typed(from: number, to: number, insert: string, was: LivePage, now: LivePage, caret: { id: string; offset: number } | undefined): void {
    const hit = this.touched(from, to), start = hit[0]?.start ?? this.parts.reduce((n, p) => n + p.text.length, 0);
    const old = hit.map((h) => h.part.text).join(""), text = old.slice(0, from - start) + insert + old.slice(to - start);
    // Was hier entstand (geteilt, eingefügt), gehört zu diesem Stück.
    const ids = [...hit.flatMap((h) => h.part.ids), ...now.lines.filter((l) => !was.at.has(l.id)).map((l) => l.id)];
    const made = text || this.alive({ text, ids }, now).length ? this.apart({ text, ids }, now) : [];
    this.parts.splice(hit[0]?.index ?? this.parts.length, hit.length, ...made);
    this.pin = undefined;
    if (caret) this.point(from + insert.length, caret, now);
  }

  /** Ein Befehl führt die Schreibmarke an eine andere Stelle, das Feld steht noch bei `field`. Was er anlegte, gehört bis zu seiner Antwort dorthin. */
  aim(field: number, caret: { id: string; offset: number }, was: LivePage, now: LivePage): void {
    this.find(field)?.part.ids.push(...now.lines.filter((l) => !was.at.has(l.id)).map((l) => l.id));
    this.point(field, caret, now);
  }

  private point(field: number, caret: { id: string; offset: number }, page: LivePage): void {
    const line = page.lines[page.at.get(caret.id) ?? -1];
    this.pin = line && { field, id: line.id, offset: caret.offset, text: line.text };
  }

  /** Wo Feld und Seite wieder dasselbe sagen, steht je Zeile ein Block. Der Rest bleibt ein Stück. */
  private apart(part: Stretch, page: LivePage): Stretch[] {
    const lines = this.alive(part, page), words = part.text.split(/(?<=\n)/), head: Stretch[] = [], tail: Stretch[] = [];
    if (!lines.length) return [part];
    const same = (word: string | undefined, line: LiveLine | undefined) => word === (line && line.text + "\n");
    while (words.length > 1 && lines.length > 1 && same(words[0], lines[0])) head.push({ text: words.shift()!, ids: [lines.shift()!.id] });
    while (words.length > 1 && lines.length > 1 && same(words.at(-1), lines.at(-1))) tail.unshift({ text: words.pop()!, ids: [lines.pop()!.id] });
    return [...head, { text: words.join(""), ids: lines.map((l) => l.id) }, ...tail];
  }
}
