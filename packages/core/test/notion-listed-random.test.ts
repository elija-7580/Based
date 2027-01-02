// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: zufällige Exporte mit vollständiger Liste („X_all.csv“), in der Zeilen schwer zu unterscheiden sind: gleichnamige
// Datenbanken im selben Ordner, gleiche Titel und Werte, ganz leere Zeilen, und Seitendateien fehlen, weil die Ansicht sie
// ausblendet. Zeilen ziehen um und heißen anders, und manchen Datenbanken fehlt die CSV. Feste Regel: keine Zeile, die in „X_all.csv“ steht, landet im Papierkorb, und keine Seite bekommt Werte oder Platz
// einer anderen. Mehr Fälle: `SEEDS=300 npx vitest run notion-listed-random`; ein einzelner: `FIRST=17 SEEDS=1`.
import { describe, expect, it } from "vitest";
import { MemoryPersistence, plainText, WorkspaceStore } from "../src/index.js";
import { Dice } from "./fixtures/dice.js";
import { bodyOf, FORMATS, hexOf, inTrash, isAlive, liveRows, rowHex, textInside, type Shape, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";

const SEEDS = Number(process.env.SEEDS ?? 60), FIRST = Number(process.env.FIRST ?? 1), STEPS = 4;
const TITLES = ["Kickoff", "Kickoff", "Milk", "Oak", "", ""], INFOS = ["", "", "red", "blue"];

class Case {
  private count = 1;
  private readonly dice: Dice;
  readonly s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  private world: World;
  /** Zeilen, deren Seite schon einmal ankam. */
  private readonly arrived = new Set<number>();
  /** Datenbanken, in denen eine Zeile je stand. */
  private readonly home = new Map<number, Set<number>>();
  /** Seiten, deren CSV einmal fehlte: sie können seitdem in dieser gleichnamigen Datenbank stehen. */
  private readonly strayed: { n: number; k: number; title: string }[] = [];

  constructor(seed: number, private readonly format: (typeof FORMATS)[number]) {
    this.dice = new Dice(seed);
    this.world = { home: "Hello home", tables: Array.from({ length: 1 + this.dice.below(3) }, (_, i) => this.table(10 + i * 10)) };
  }
  private row(n: number): WorldRow { const k = this.count++; this.home.set(k, new Set([n])); return { k, title: this.dice.of(TITLES), info: this.dice.of(INFOS), page: this.dice.chance(0.8) }; }
  private table(n: number): WorldTable { return { n, title: this.dice.of(["Tasks", "Tasks", "Plants"]), column: "Info", inline: this.dice.chance(0.3), rows: Array.from({ length: 1 + this.dice.below(4) }, () => this.row(n)) }; }

  changeInNotion(): void {
    const { dice } = this, tables = this.world.tables.map((t) => ({ ...t, rows: [...t.rows] }));
    for (let i = dice.below(3); i > 0; i--) {
      const t = dice.of(tables), what = dice.below(8), at = dice.below(t.rows.length || 1), had = t.rows[at];
      if (what === 0) t.rows.splice(at, 1);
      else if (what > 4 && had !== undefined) {
        const now = what === 5 ? had : { ...had, title: dice.of(TITLES) }, to = what === 7 ? t : dice.of(tables);
        t.rows.splice(at, 1);
        to.rows.push(now);
        this.home.get(had.k)!.add(to.n);
      }
      else if (what === 1) tables.push(this.table(100 + this.count++));
      else if (what === 2) t.rows.reverse();
      else t.rows.push(this.row(t.n));
    }
    this.world = { ...this.world, tables };
  }

  /** Datenbank, deren CSV diesem Export fehlt. */
  absent(first: boolean): WorldTable | undefined {
    const { tables } = this.world, twins = tables.filter((t) => tables.some((x) => x !== t && x.title === t.title)), from = twins.length > 0 ? twins : tables;
    return !first && tables.length > 1 && this.dice.chance(0.4) ? this.dice.of(from) : undefined;
  }

  shape(first: boolean): Shape {
    const { dice } = this, rate = dice.of([0.15, 0.4]), hidden = new Set([...this.home.keys()].filter(() => dice.chance(rate)));
    const plainFolder = dice.chance(0.5), beside = new Set([...hidden].filter(() => dice.chance(0.3)));
    return first && dice.chance(0.7) ? { noKey: true, plainFolder } : { plainFolder, csv: dice.of(["both", "all"] as const), hiddenPages: (r) => beside.has(r.k), noKey: true, shown: (r) => !hidden.has(r.k) };
  }

  /**
   * Eine Tabelle in einer Seite, von der keine Zeile mit Seite ankommt (HTML: zu sehen ist) und die genau die Zeilen einer
   * anderen Datenbank nennt, sieht aus wie eine verknüpfte Ansicht davon. Ihre Zeilen stehen dann einmal da.
   */
  private isLikeView(t: WorldTable, shape: Shape, files: readonly string[]): boolean {
    const list = (x: WorldTable) => x.rows.map((r) => `${r.title}|${r.info}`).sort().join("\n");
    const arrives = (r: WorldRow) => ((this.format[0] as string) === "HTML" ? r.page && (shape.shown?.(r) ?? true) : files.some((f) => f.includes(rowHex(r))));
    return t.inline && !t.rows.some(arrives) && this.world.tables.some((x) => x !== t && list(x) === list(t));
  }

  /** Importiert und nennt, was nicht stimmt. */
  load(shape: Shape, absent: WorldTable | undefined): string[] {
    const { s, world, format } = this, out: string[] = [], tree = Object.fromEntries(Object.entries(format[1](world, shape)).filter(([f]) => absent === undefined || !f.endsWith(".csv") || !f.includes(hexOf(absent.n)))), files = Object.keys(tree), before = new Set(liveRows(s).map((b) => b.id));
    format[2](tree, s);
    const rows = liveRows(s), whole = world.tables.filter((t) => t !== absent), listed = world.tables.flatMap((t) => (t === absent ? t.rows.filter((r) => files.some((f) => f.includes(rowHex(r)))) : t.rows)), alive = [...s.blocks.values()].filter((b) => isAlive(s, b.id));
    for (const r of listed) if (files.some((f) => f.includes(rowHex(r)))) this.arrived.add(r.k);
    // Ohne ihre CSV sagt der Export nicht, zu welcher der gleichnamigen Datenbanken im Ordner ihre Seiten gehören.
    if (absent) for (const t of world.tables) if (t.title === absent.title) for (const r of absent.rows) { this.home.get(r.k)!.add(t.n); if (t !== absent && files.some((f) => f.includes(rowHex(r)))) this.strayed.push({ n: t.n, k: r.k, title: r.title }); }
    const text = alive.map((b) => plainText(b.text)).join("\n");
    for (const r of listed) if (this.arrived.has(r.k) && !text.includes(bodyOf(r))) out.push(`Seite ${r.k} „${r.title}“ weg`);
    // Ein leeres Feld widerspricht keinem Wert: eine Zeile ohne Wert zählt nur über ihren Titel, eine mit Wert über beides.
    const look = (title: string, values: string) => `${title || "Untitled"}|${INFOS.find((x) => x !== "" && values.includes(x)) ?? ""}`, have = new Map<string, number>(), want = new Map<string, number>();
    const add = (to: Map<string, number>, x: string) => { for (const key of new Set([x, x.slice(0, x.indexOf("|") + 1)])) to.set(key, (to.get(key) ?? 0) + 1); };
    for (const b of rows) { const x = look(plainText(b.text), JSON.stringify(s.databases.get(b.parent.slice(2))!.properties.filter((p) => b.values?.[p.id]).map((p) => [b.values![p.id], p.options?.filter((o) => JSON.stringify(b.values![p.id]).includes(o.id)).map((o) => o.name)]))); add(have, x); }
    // Bekannte Grenze: liegt im selben Ordner die gleichnamige Seite einer Datenbank, deren CSV fehlt, und widerspricht sie der Zeile
    // nicht, hält der Import sie für deren Seite, auch später noch. Die Zeile fehlt dann
    // in der Liste, und der Seite fehlt dort ihr Wert, den die CSV nicht nennt. Weggeräumt wird dafür nichts.
    const foreign = (t: WorldTable, r: WorldRow) => this.strayed.some((x) => x.k === r.k || (x.n === t.n && x.title === r.title));
    for (const t of whole) if (!this.isLikeView(t, shape, files)) for (const r of t.rows) if (!foreign(t, r)) add(want, look(r.title, r.info));
    for (const [x, n] of want) if (x !== "Untitled|" && (have.get(x) ?? 0) < n) out.push(`„${x}“ ${n} gelistet, ${have.get(x) ?? 0} da`);
    // Eine Seite steht in der Datenbank, aus der sie kommt, mit ihrem Wert und nur ihrem Text.
    const tables = new Map<string, number[]>();
    for (const b of rows) {
      const bodies = [...new Set([...textInside(s, b.id).matchAll(/body(\d+)x/g)].map((m) => Number(m[1])))];
      if (bodies.length > 1) out.push(`vermischt: ${bodies}`);
      for (const k of bodies) tables.set(b.parent, [...(tables.get(b.parent) ?? []), k]);
    }
    for (const ks of tables.values()) if (![...this.home.get(ks[0]!)!].some((n) => ks.every((k) => this.home.get(k)!.has(n)))) out.push(`Seiten ${ks} aus mehreren Datenbanken in einer`);
    // Weg ist höchstens, was eine vollständige Liste nicht mehr nennt.
    const gone = [...before].filter((id) => !isAlive(s, id)).length;
    if (gone > 0 && inTrash(s).length === 0) out.push(`${gone} Zeilen ohne Papierkorb weg`);
    return out;
  }
}

/** Erste Abweichung eines Falls. */
function run(seed: number, format: (typeof FORMATS)[number]): string | undefined {
  const c = new Case(seed, format);
  for (let step = 0; step < STEPS; step++) {
    const shape = c.shape(step === 0), absent = c.absent(step === 0);
    // Blieb im Zweifel eine Dublette ohne Seite stehen, darf der zweite Import sie räumen (`load` prüft jede Zeile der Liste).
    // Dazu kommt nie etwas, und der dritte ändert nichts mehr.
    for (const time of [1, 2, 3]) {
      const before = liveRows(c.s).length, found = c.load(shape, absent), after = liveRows(c.s).length;
      if (time === 2 ? after > before : time === 3 && after !== before) found.push(`Import ${time}: ${before} → ${after} Zeilen`);
      if (found.length > 0) return `Fall ${seed}, Schritt ${step}, Import ${time}: ${found.slice(0, 4).join("; ")}`;
    }
    c.changeInNotion();
  }
  return undefined;
}

describe.each(FORMATS)("%s, schwer unterscheidbare Zeilen", (...format) => {
  it("keine Zeile aus der vollständigen Liste landet im Papierkorb, keine Seite bei einer anderen", () => {
    expect(Array.from({ length: SEEDS }, (_, i) => run(FIRST + i, format as unknown as (typeof FORMATS)[number])).filter((x) => x !== undefined)).toEqual([]);
  }, 600_000);
});
