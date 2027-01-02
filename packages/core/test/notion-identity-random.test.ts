// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: zufällige Arbeitsbereiche, zwischen zwei Importen in Notion und in Based verändert. Die Erwartung kommt aus dem
// erfundenen Arbeitsbereich und den Records, nicht aus dem Importcode: keine Zeile fehlt, keine trägt Werte oder Text einer
// anderen, nichts Eigenes verschwindet, und derselbe Export noch einmal ändert nichts.
// Mehr Fälle: `SEEDS=300 npx vitest run notion-identity-random`; ein einzelner: `FIRST=17 SEEDS=1`.
import { describe, expect, it } from "vitest";
import { makeBlock, MemoryPersistence, plainText, WorkspaceStore, type Block, type DatabaseView, type PropertyValue } from "../src/index.js";
import { bodyOf, isAlive, keyOf, liveRows, textInside, valuesText, worldHTML, worldMarkdown, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import { loadHTML as load, type Tree } from "./fixtures/notion-zip.js";

const SEEDS = Number(process.env.SEEDS ?? 40), FIRST = Number(process.env.FIRST ?? 1), STEPS = 5;

/** Xorshift, damit ein Fall sich über seine Nummer wiederholen lässt. */
class Dice {
  private state: number;
  constructor(seed: number) { this.state = (seed * 2654435761) >>> 0; for (let i = 0; i < 9; i++) this.next(); }
  next(): number { let a = this.state; a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; this.state = a; return a / 4294967296; }
  below(n: number): number { return Math.floor(this.next() * n); }
  of<T>(list: readonly T[]): T { return list[this.below(list.length)]!; }
  chance(p: number): boolean { return this.next() < p; }
}

const LONG = "Sehr langer Titel ".repeat(90);
const TITLES = ["", "", "C", "C++", "C#", "c", "Öl", "Ol", "O\u0308l", "👍", "👎", "👍🏽", "a-b", "ab", "a b", "a.b", "Notes", "Notes", "Notes", "Untitled", LONG + "A", LONG + "B", "Zeile eins\nZeile zwei", "Zeile einsZeile zwei", "@Notes", "x [C](y)", "1,5", "15", 'say "hi"'];
const INFOS = ["", ...["red", "blue", "green"].map((c) => `${c} thing that is long enough to be a text and not any sort of option`)];

/** Was in Based dazukam oder geändert wurde: Kennzeichen → Record. */
interface Own { titles: Map<string, string>; values: Map<string, string>; blocks: Set<string>; views: Set<string>; columns: Set<string>; touched: Set<string>; deleted: Set<string> }

class Case {
  private count = 1;
  readonly dice: Dice;
  readonly own: Own = { titles: new Map(), values: new Map(), blocks: new Set(), views: new Set(), columns: new Set(), touched: new Set(), deleted: new Set() };
  readonly s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  world: World;
  constructor(seed: number, private readonly uniqueTitles: boolean) {
    this.dice = new Dice(seed);
    this.world = { home: "Hello home", tables: Array.from({ length: 1 + this.dice.below(3) }, (_, i) => this.table(10 + i)) };
  }
  private title(k: number): string { const t = this.dice.of(TITLES); return this.uniqueTitles ? `Row ${k} ${t.slice(0, 20)}` : t; }
  private row(): WorldRow { const k = this.count++; return { k, title: this.title(k), info: this.dice.of(INFOS), page: this.dice.chance(0.4) }; }
  private table(n: number): WorldTable {
    return { n, title: this.uniqueTitles ? `Table ${n}` : this.dice.of(["Tasks", "Tasks", "Ideas"]), column: this.dice.chance(0.8) ? "Info" : "Other", inline: this.dice.chance(0.5), rows: Array.from({ length: this.dice.below(7) }, () => this.row()) };
  }

  /** Ein paar Änderungen in Notion bis zum nächsten Export. */
  changeInNotion(): void {
    const { dice } = this, tables = this.world.tables.map((t) => ({ ...t, rows: [...t.rows] }));
    for (let i = dice.below(5); i > 0; i--) {
      const what = dice.below(10);
      if (what === 9) { tables.push(this.table(20 + this.count++)); continue; }
      if (tables.length === 0) continue;
      const t = dice.of(tables), at = dice.below(t.rows.length || 1), had = t.rows[at];
      if (what === 8) { if (dice.chance(0.4)) tables.splice(tables.indexOf(t), 1); }
      else if (what === 7) t.title = this.uniqueTitles ? `Table ${t.n} renamed` : dice.of(["Tasks", "Ideas", "Renamed"]);
      else if (what === 6) t.rows.reverse();
      else if (had === undefined || what < 2) t.rows.splice(at, 0, this.row());
      else if (what === 2) t.rows.splice(at, 1);
      else if (what === 3) t.rows[at] = { ...had, title: this.title(had.k) };
      else if (what === 4) t.rows[at] = { ...had, info: dice.of(INFOS) };
      else t.rows[at] = { ...had, page: !had.page };
    }
    this.world = { home: dice.chance(0.2) ? this.world.home + " more" : this.world.home, tables };
  }

  /** Ein paar Änderungen in Based. */
  changeInBased(step: number): void {
    const { dice, s, own } = this;
    for (let i = dice.below(4); i > 0; i--) {
      const mark = `mine${step}n${i}z`, rows = liveRows(s), dbs = [...s.databases.values()].filter((d) => isAlive(s, d.blockID)), what = dice.below(9);
      if (rows.length === 0 || dbs.length === 0) continue;
      const b = dice.of(rows), d = dice.of(dbs);
      s.transact("edit", (tx) => {
        const put = (data: Partial<Block> & Pick<Block, "type" | "parent">) => { tx.put({ kind: "block", data: makeBlock({ id: mark, sk: "zz", text: mark, ...data }, 5) }); own.blocks.add(mark); };
        switch (what) {
          case 0: {
            const p = s.databases.get(b.parent.slice(2))!.properties.find((x) => x.name === "Info" || x.name === "Other");
            if (!p) return;
            tx.update(b.id, (x) => { x.values = { ...x.values, [p.id]: { text: { _0: mark } } as unknown as PropertyValue }; });
            own.values.set(b.id, mark); own.touched.add(b.id); return;
          }
          case 1: tx.update(b.id, (x) => { x.text = mark; }); own.titles.set(b.id, mark); own.touched.add(b.id); return;
          case 2: put({ type: "text", parent: "b:" + b.id }); return;
          case 3: put({ type: "page", parent: "d:" + d.id, text: dice.of(TITLES) || "own" }); return;
          case 4: tx.put({ kind: "database", data: { ...d, properties: [...d.properties, { id: mark, name: mark, type: "text" }] } }); own.columns.add(mark); return;
          case 5:
            tx.put({ kind: "view", data: { id: mark, databaseID: d.id, blockID: d.blockID, name: mark, type: "board", sortKey: "a7", createdAt: 1, updatedAt: 1, stamp: { counter: 0, millis: 0, node: "" } } as unknown as DatabaseView });
            tx.update(d.blockID, (x) => { x.props = { ...x.props, viewIDs: [...(x.props?.viewIDs ?? []), mark] }; });
            own.views.add(mark); return;
          case 6: tx.put({ kind: "database", data: { ...d, title: mark } }); return;
          case 7: {
            for (const k of valuesText(b).match(/tok\d+x/g) ?? []) own.deleted.add(k);
            for (const id of [b.id, ...s.descendants(b.id)]) { own.titles.delete(id); own.values.delete(id); own.blocks.delete(id); }
            tx.update(b.id, (x) => { x.trashedAt = 9; }); return;
          }
          default: put({ type: "page", parent: "w" }); tx.update(d.blockID, (x) => { x.parent = "b:" + mark; });
        }
      });
    }
  }

  /** Was nicht stimmt, in Worten. `reported`: so viele Zeilen nennt der Bericht als doppelt; `undefined`: nicht geprüft. */
  problems(reported?: number): string[] {
    const { s, own } = this, out: string[] = [], holders = new Map<string, { b: Block; title: string; text: string }[]>(), marks = (t: string, kind: string) => [...new Set(t.match(new RegExp(`${kind}\\d+x`, "g")) ?? [])];
    for (const b of liveRows(s)) {
      const text = textInside(s, b.id), keys = marks(valuesText(b), "tok"), bodies = marks(text, "body");
      if (keys.length > 1 || bodies.length > 1 || (keys.length === 1 && bodies.length === 1 && keys[0]!.slice(3) !== bodies[0]!.slice(4))) out.push(`vermischt: ${keys} mit ${bodies}`);
      for (const k of keys) holders.set(k, [...(holders.get(k) ?? []), { b, title: plainText(b.text), text }]);
    }
    const plain = (t: string) => { const x = t.normalize("NFC").replace(/\s+/g, ""); return x === "Untitled" ? "" : x; };
    let twice = 0;
    const tablesOf = new Map<string, Set<number>>();
    for (const t of this.world.tables) for (const r of t.rows) {
      const key = keyOf(r), at = holders.get(key) ?? [], ownChange = (b: Block) => own.touched.has(b.id);
      if (at.length === 0) { if (!own.deleted.has(key)) out.push(`fehlt: ${key}`); continue; }
      twice += at.length - 1;
      // Links und Erwähnungen stehen nicht wörtlich im Titel.
      if (!/^(x \[|@)/.test(r.title) && !at.some((x) => ownChange(x.b) || plain(x.title) === plain(r.title))) out.push(`anderer Titel: ${key}`);
      if (r.info !== "" && !at.some((x) => ownChange(x.b) || valuesText(x.b).includes(r.info))) out.push(`anderer Wert: ${key}`);
      if (r.page && !at.some((x) => x.text.includes(bodyOf(r)))) out.push(`ohne Text: ${key}`);
      for (const { b } of at) tablesOf.set(b.parent, (tablesOf.get(b.parent) ?? new Set()).add(t.n));
    }
    if (reported !== undefined && twice !== reported) out.push(`${twice} Zeilen doppelt, der Bericht nennt ${reported}`);
    for (const [db, from] of tablesOf) if (from.size > 1) out.push(`Tabellen ${[...from]} in einer: ${db}`);
    for (const [id, mark] of own.titles) if (!isAlive(s, id) || plainText(s.blocks.get(id)!.text) !== mark) out.push(`eigener Titel weg: ${mark}`);
    for (const [id, mark] of own.values) if (!isAlive(s, id) || !valuesText(s.blocks.get(id)!).includes(mark)) out.push(`eigener Wert weg: ${mark}`);
    for (const id of own.blocks) if (!isAlive(s, id)) out.push(`eigener Block weg: ${id}`);
    for (const id of own.views) if (!s.databases.has(s.views.get(id)?.databaseID ?? "")) out.push(`eigene Ansicht weg: ${id}`);
    for (const id of own.columns) if (![...s.databases.values()].some((d) => d.properties.some((p) => p.id === id))) out.push(`eigene Spalte weg: ${id}`);
    return out;
  }
}

type Export = (c: Case) => Tree;
const markdown: Export = (c) => worldMarkdown(c.world), html: Export = (c) => worldHTML(c.world);
const FORMATS: [string, Export][] = [
  ["Markdown", markdown], ["HTML", html], ["HTML mit gefilterter Ansicht", (c) => worldHTML(c.world, (r) => r.k % 2 === 0)],
  ["Markdown und HTML gemischt", (c) => (c.dice.chance(0.5) ? markdown(c) : worldHTML(c.world, (r) => r.k % 3 !== 0))],
];

/** Erste Abweichung eines Falls. */
function run(seed: number, format: Export, plainCase: boolean): string | undefined {
  const c = new Case(seed, plainCase);
  for (let step = 0; step < STEPS; step++) {
    const tree = format(c);
    for (const again of [false, true]) {
      const before = liveRows(c.s).length;
      const { r } = load(tree, c.s), same = r.warnings.map((w) => /^(\d+) rows? in Based ha(?:s|ve) the same title/.exec(w)?.[1]).find((n) => n !== undefined);
      const found = c.problems(plainCase ? Number(same ?? 0) : undefined), after = liveRows(c.s).length;
      if (again && before !== after) found.push(`zweiter Import: ${before} → ${after} Zeilen`);
      if (found.length > 0) return `Fall ${seed}, Schritt ${step}${again ? ", zweiter Import" : ""}: ${found.slice(0, 4).join("; ")}`;
    }
    if (!plainCase) c.changeInBased(step);
    c.changeInNotion();
  }
  return undefined;
}
const failures = (format: Export, plainCase: boolean) => Array.from({ length: SEEDS }, (_, i) => run(FIRST + i, format, plainCase)).filter((x) => x !== undefined);

describe.each(FORMATS)("%s", (_, format) => {
  it("schwierige Titel, in Notion und Based geändert: nichts fehlt, nichts vermischt sich", () => { expect(failures(format, false)).toEqual([]); }, 600_000);
  it("eindeutige Titel, nur in Notion geändert: jede Zeile steht einmal da, und was doppelt ist, nennt der Bericht", () => { expect(failures(format, true)).toEqual([]); }, 600_000);
});
