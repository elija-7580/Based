// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #781: Ein Fenster übernimmt eine Änderung des Workers, während dort und im Fenster weitergeschrieben wird, mit echten
// Wörtern, die Buchstaben und Leerzeichen teilen. Was am Ende dastehen muss, steht fest, auch nach gewollten Löschungen.
// Verglichen wird mit dem strengeren Vergleich von davor: Ihm gegenüber darf nichts zusätzlich fehlen oder doppelt sein.
// Länger mit BASED_WORDS_RUNS=20000.
import { mergeConcurrentText, mergeText, plainText, type RichText } from "@based/core";
import { expect, it } from "vitest";
import { sameText, withEdit, withTaken } from "./apart.js";

const WORDS = ["milk", "butter", "bread", "tea", "and", "the", "morgen", "heute", "Einkauf", "ein", "Tee", "mit", "Milch", "und", "Zitrone", "müde", "über", "Straße", "👍🏽", "👩‍👩‍👧", "🎉", "2", "!", "a", "I"];
const RUNS = Number(process.env.BASED_WORDS_RUNS ?? 3000);

interface Char { c: string }
type Text = readonly Char[];
const split = new Intl.Segmenter("en", { granularity: "grapheme" });
const chars = (t: string): Char[] => Array.from(split.segment(t), (s) => ({ c: s.segment }));
const str = (t: Text) => t.map((x) => x.c).join("");

interface Edit { before: string; after: string }
/** Wie bisher: Die Änderung zählt nur, wenn ein zweites Anwenden nichts ändert. */
const strictly = (edits: readonly Edit[], now: RichText, text: RichText | undefined) =>
  edits.filter((e) => sameText(withEdit(e, now), now)).reduce<RichText | undefined>((t, e) => withEdit(e, t), text);

function run(seed: number) {
  let state = (seed * 7919) % 2147483647;
  const rnd = () => (state = (state * 48271) % 2147483647) / 2147483647, upTo = (n: number) => Math.floor(rnd() * n);
  const words = (n: number) => Array.from({ length: n }, () => WORDS[upTo(WORDS.length)]!).join(" ");
  // Ein Wort an einer Wortgrenze, ein Zeichen irgendwo, oder ein Stück gelöscht; ein Wort auch erst halb getippt
  const edited = (t: Text): Text => {
    const dice = rnd();
    if (dice < 0.2 && t.length > 2) {
      const from = upTo(t.length);
      return [...t.slice(0, from), ...t.slice(from + 1 + upTo(4))];
    }
    if (dice < 0.4) {
      const at = upTo(t.length + 1);
      return [...t.slice(0, at), ...chars(rnd() < 0.3 ? " " : words(1)).slice(0, 1), ...t.slice(at)];
    }
    const ends = t.flatMap((x, i) => (x.c === " " ? [i] : [])).concat(0, t.length), at = ends[upTo(ends.length)]!;
    const word = chars(at === 0 ? words(1) + " " : " " + words(1 + upTo(2)));
    return [...t.slice(0, at), ...(rnd() < 0.3 ? word.slice(0, 1 + upTo(word.length)) : word), ...t.slice(at)];
  };
  const often = (t: Text, n: number) => Array.from({ length: n }).reduce<Text>((x) => edited(x), t);

  const before = chars(words(1 + upTo(3))), edits: Edit[] = [];
  let here: Text = before;
  for (let n = 1 + upTo(2); n > 0; n--) {
    const after = edited(here);
    edits.push({ before: str(here), after: str(after) });
    here = after;
  }
  const doc = often(before, upTo(3));
  const ours = edits.reduce<RichText | undefined>((t, e) => withEdit(e, t), str(doc));
  // Was das Fenster aus dem Y.Doc hat, ging schon an den Worker, und der behielt seine Änderung darin (`within`)
  const now = often(chars(plainText(ours)), upTo(3));
  const merged = (base: RichText | undefined) => plainText(mergeText(base, ours, str(now)) ?? mergeConcurrentText(base, ours, str(now)));

  // Dem Worker fehlt also nichts: Es bleibt genau sein Stand, auch was dort inzwischen jemand gelöscht hat.
  const against = (text: string) => {
    const left = new Map<string, number>();
    for (const { c } of now) left.set(c, (left.get(c) ?? 0) + 1);
    for (const { c } of chars(text)) left.set(c, (left.get(c) ?? 0) - 1);
    const counts = [...left.values()];
    return { lost: counts.reduce((s, n) => s + Math.max(0, n), 0), extra: counts.reduce((s, n) => s + Math.max(0, -n), 0) };
  };
  const text = merged(withTaken(edits, str(now), str(doc))), was = merged(strictly(edits, str(now), str(doc)));
  return { seed, edits, doc: str(doc), now: str(now), text, was, is: against(text), then: against(was) };
}

it("übernommene Änderungen mit echten Wörtern: nichts fehlt zusätzlich, und weniger steht doppelt", () => {
  const all = Array.from({ length: RUNS }, (_, i) => run(i + 1));
  const worse = all.filter((r) => r.is.lost > r.then.lost);
  const sum = (f: (r: (typeof all)[number]) => number) => all.reduce((s, r) => s + f(r), 0);
  if (process.env.BASED_WORDS_RUNS) process.stderr.write(`apart-words: ${RUNS} runs, runs with loss ${sum((r) => +(r.then.lost > 0))} -> ${sum((r) => +(r.is.lost > 0))}, newly ${worse.length}; runs with doubling ${sum((r) => +(r.then.extra > 0))} -> ${sum((r) => +(r.is.extra > 0))}, newly ${all.filter((r) => r.is.extra > r.then.extra).length}\n${worse.slice(0, 8).map((r) => JSON.stringify(r)).join("\n")}\n`);
  expect(worse).toEqual([]);
  expect(all.filter((r) => r.is.extra > r.then.extra)).toEqual([]);
  expect(sum((r) => r.is.extra)).toBeLessThan(sum((r) => r.then.extra));
});
