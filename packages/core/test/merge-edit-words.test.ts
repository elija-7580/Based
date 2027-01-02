// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zwei Fenster ändern denselben Text, mit echten Wörtern (#1033): gleiche Buchstaben, Leerzeichen, Emojis, Einfügen und
// Löschen. Gibt es ein Ergebnis, fehlt darin kein Zeichen, das eine Seite geschrieben und niemand gelöscht hat.
import { describe, expect, it } from "vitest";
import { mergeSeparateText, plainText } from "../src/index.js";

const RUNS = Number(process.env.BASED_WORDS_RUNS ?? 3000);
const WORDS = ["milk", "butter", "bread", "honey", "morgen", "heute", "Einkauf", "mit", "und", "Zitrone", "and", "tea", "ein", "Tee", "👍", "👩‍🚀", "a", "!!", " "];

/** Immer dieselbe Folge zu einem Startwert (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const count = (text: string) => [...text].reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map<string, number>());

/** Zeichen, von denen weniger da sind, als beide Seiten zusammen übrig lassen. */
function missing(base: string, ours: string, theirs: string, both: string): string[] {
  const [b, o, t, r] = [base, ours, theirs, both].map(count) as [Map<string, number>, Map<string, number>, Map<string, number>, Map<string, number>];
  return [...new Set([...ours, ...theirs])].filter((c) => (r.get(c) ?? 0) < (o.get(c) ?? 0) + (t.get(c) ?? 0) - (b.get(c) ?? 0));
}

describe("Zwei Fenster im selben Text, echte Wörter", () => {
  it("was zusammengeführt wird, verliert kein Zeichen", () => {
    const r = random(7), pick = () => WORDS[Math.floor(r() * WORDS.length)]!;
    const edit = (text: string) => {
      let units = [...text];
      for (let n = 1 + Math.floor(r() * 3); n > 0; n--) {
        const at = Math.floor(r() * (units.length + 1)), cut = r() < 0.35 ? Math.floor(r() * 6) : 0;
        const put = r() < 0.85 ? r() < 0.5 ? `${pick()} ` : pick() : "";
        units = [...units.slice(0, at), ...put, ...units.slice(at + cut)];
      }
      return units.join("");
    };
    const lost: string[] = [];
    let merged = 0;
    for (let n = 0; n < RUNS; n++) {
      const base = Array.from({ length: 2 + Math.floor(r() * 6) }, pick).join(" "), ours = edit(base), theirs = edit(base);
      const both = mergeSeparateText(base, ours, theirs);
      if (both === undefined) continue;
      merged++;
      const gone = missing(base, ours, theirs, plainText(both));
      if (gone.length) lost.push(JSON.stringify({ base, ours, theirs, both: plainText(both), gone }));
    }
    if (process.env.BASED_WORDS_RUNS) process.stderr.write(`merge-edit-words: ${RUNS} runs, ${merged} merged, ${lost.length} with loss\n${lost.slice(0, 6).join("\n")}\n`);
    expect(lost).toEqual([]);
    expect(merged).toBeGreaterThan(RUNS / 3);
  });
  it("mehrere Stellen hier, eine dazwischen dort: alle bleiben", () => {
    expect(mergeSeparateText("one two three four five", "one two X three four five", "one A two three four B five")).toBe("one A two X three four B five");
    expect(mergeSeparateText("one two three four five", "one A two three four B five", "one two X three four five")).toBe("one A two X three four B five");
    expect(mergeSeparateText("one two three four five", "two three four", "one two X three four five")).toBe("two X three four");
  });
  it("mehrere Stellen, eine davon verschieden ersetzt: kein Ergebnis", () => {
    expect(mergeSeparateText("one two three four five", "ONE two left four five", "one two right four FIVE")).toBeUndefined();
    expect(mergeSeparateText("one two three four five", "A one five B", "one two X three four five")).toBeUndefined();
  });
  it("mehrere Stellen, an einer schreiben beide Ähnliches: beides bleibt", () => {
    expect(mergeSeparateText("one two three four", "one a two three X four", "Y one and two three four")).toBe("Y one and a two three X four");
  });
  it("mehrere Stellen, eine davon verschieden formatiert: kein Ergebnis", () => {
    const text = (color: string | undefined, end: string) => [{ t: "one " }, { t: "two", m: color ? { c: color } : {} }, { t: ` three${end}` }];
    expect(mergeSeparateText("one two three", text("red", " A") as never, text("blue", "") as never)).toBeUndefined();
  });
});
