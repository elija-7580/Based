// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: zufällige Teilexporte über denselben Bestand. Jeder lässt etwas anderes weg: die vollständige CSV, alle CSV,
// die CSV einer einzelnen Datenbank, gefilterte Zeilen, eine Spalte, „Home“, alles bis auf eine Zeilenseite. Zeilen wechseln in
// Notion die Datenbank und den Titel, auch beides zugleich, Based hat eigene Werte und Relationen. Feste Regel: was der Export nicht beweisbar als gelöscht zeigt, verschwindet nicht und
// verliert keinen Wert. Die Erwartung kommt aus dem erfundenen Arbeitsbereich und den Records, nicht aus dem Importcode.
// Mehr Fälle: `SEEDS=300 npx vitest run notion-partial-random`; ein einzelner: `FIRST=17 SEEDS=1`.
import { describe, expect, it } from "vitest";
import { makeBlock, MemoryPersistence, plainText, WorkspaceStore, type Block, type PropertyValue } from "../src/index.js";
import { Dice } from "./fixtures/dice.js";
import { bodyOf, FORMATS, hexOf, isAlive, liveRows, rowHex, textInside, withoutHome, type Shape, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import type { Tree } from "./fixtures/notion-zip.js";

const SEEDS = Number(process.env.SEEDS ?? 40), FIRST = Number(process.env.FIRST ?? 1), STEPS = 6;
const TITLES = ["Notes", "Notes", "Notes", "Milk", "C", "C++", "a b", "ab", "@Ada", "Ada", "1,5", "15", ""];
/** Werte, die erst gleich aussehen, wenn man Zeichen weglässt. Jeder kommt in einem Fall nur einmal vor. */
const INFOS = ["1,5", "15", "1 5", "3/4", "34", "1/2", "a b", "ab", "a, b", "@Ada", "Ada", "true", "Yes", "https://a.de/eins", "https://a.de/zwei", "a.de/eins", "siehe a/b", "siehe c/d", "Rot, Blau", "Rot Blau", "5 $", "5", "C#", "C", "Plan.md)", "Plan", "2026-01-02", "03/04/2026", "-7", "7", "(7)", "x (y)"];

/** Je nach Spaltentyp steht „1,5“ als Zahl oder als zwei Optionen in Based. */
const spelled = (t: string) => t.replaceAll(", ", ",").replace(/^1\.5$/, "1,5").replace(/^\$5$/, "5 $");

interface Part { /** Ihre CSV liegt bei. */ tables: WorldTable[]; /** Ihre CSV fehlt. */ absent: WorldTable[]; shown: (r: WorldRow) => boolean; csv: NonNullable<Shape["csv"]>; tree: Tree; text: string; /** Mehrere Zeilen können gleich aussehen, weil die einzige Spalte fehlt. */ onlyTitles: boolean }

class Case {
  private count = 1;
  private readonly dice: Dice;
  private readonly infos: string[];
  /** Anteil der Zeilen mit eigener Seite: fehlt fast nur eine, hängt der Beweis an ihr allein. */
  private readonly pages: number;
  private readonly s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  private world: World;
  /** Zeile → Datenbanken, in denen sie je stand, und wie sie je hieß. */
  private readonly homes = new Map<number, Set<number>>();
  private readonly rows = new Map<number, WorldRow>();
  /** Alle Titel, die eine Zeile in Notion je trug. */
  private readonly titles = new Map<number, Set<string>>();
  /** Zeilen, die eine vollständige Liste einer ihrer Datenbanken nicht mehr nannte und der Export auch sonst nirgends. */
  private readonly gone = new Set<number>();
  private readonly known = new Map<string, Set<number>>();
  private readonly own = { values: new Map<string, string>(), titles: new Map<string, string>(), blocks: new Set<string>(), targets: new Map<string, string>(), deleted: new Set<number>() };

  constructor(seed: number, private readonly key: boolean, private readonly format: (typeof FORMATS)[number]) {
    this.dice = new Dice(seed);
    this.pages = this.dice.of([0.5, 0.95]);
    this.infos = [...INFOS].sort(() => this.dice.next() - 0.5);
    this.world = { home: "Hello home", tables: Array.from({ length: 1 + this.dice.below(3) }, (_, i) => this.table(10 + i)) };
    this.remember();
  }
  private row(): WorldRow { const k = this.count++; return { k, title: this.dice.of(TITLES), info: this.infos.pop() ?? `info ${k}`, page: this.dice.chance(this.pages) }; }
  private table(n: number): WorldTable { return { n, title: this.dice.of(["Tasks", "Tasks", "Ideas", "Archive"]), column: "Info", inline: this.dice.chance(0.5), rows: Array.from({ length: 1 + this.dice.below(5) }, () => this.row()) }; }
  private remember() { for (const t of this.world.tables) for (const r of t.rows) { this.homes.set(r.k, (this.homes.get(r.k) ?? new Set()).add(t.n)); this.rows.set(r.k, r); this.titles.set(r.k, (this.titles.get(r.k) ?? new Set()).add(r.title || "Untitled")); } }

  changeInNotion(): void {
    const { dice } = this, tables = this.world.tables.map((t) => ({ ...t, rows: [...t.rows] }));
    for (let i = dice.below(4); i > 0; i--) {
      const t = dice.of(tables), at = dice.below(t.rows.length || 1), had = t.rows[at], what = dice.below(8);
      if (had === undefined || what === 0) t.rows.push(this.row());
      else if (what === 1) t.rows.splice(at, 1);
      else if (what < 5) { t.rows.splice(at, 1); dice.of(tables).rows.push(dice.chance(0.3) ? { ...had, title: dice.of(TITLES) } : had); } // zieht um
      else if (what < 7) t.rows[at] = { ...had, title: dice.of(TITLES) };
      else t.rows[at] = { ...had, page: true };
    }
    this.world = { ...this.world, tables };
    this.remember();
  }

  /** Ein Export, dem etwas fehlt. */
  part(): Part {
    const { dice, world } = this, csv = dice.of(["both", "both", "all", "view", "view", "none"] as const), mod = 2 + dice.below(2), hidden = dice.below(this.count);
    const shape: Shape = { csv, hiddenPages: dice.chance(0.5), hideColumn: csv !== "none" && dice.chance(0.3), noKey: !this.key, shown: dice.of([() => true, (r: WorldRow) => r.k !== hidden, (r: WorldRow) => r.k % mod === 0]) };
    const full = this.format[1](world, shape), shown = shape.shown as (r: WorldRow) => boolean, absent = csv !== "none" && dice.chance(0.3) ? [dice.of(world.tables)] : [];
    const tree = Object.fromEntries(Object.entries(full).filter(([f]) => !absent.some((t) => f.endsWith(".csv") && f.includes(hexOf(t.n))))), here = world.tables.filter((t) => !absent.includes(t)), what = dice.below(6), text = JSON.stringify({ ...shape, mod, hidden, shown: String(shape.shown), what, absent: absent.map((t) => t.n) }), onlyTitles = !this.key && shape.hideColumn === true;
    const pages = world.tables.flatMap((t) => t.rows).filter((r) => Object.keys(tree).some((f) => f.includes(rowHex(r))));
    if (what === 0 && pages.length > 0) {
      const one = rowHex(dice.of(pages));
      return { tables: [], absent: [], shown, csv: "none", tree: Object.fromEntries(Object.entries(tree).filter(([f]) => f.includes(one)).map(([f, v]) => [f.split("/").pop()!, v])), text, onlyTitles };
    }
    const alone = withoutHome(tree);
    if (what === 1 && Object.keys(alone).length > 0) return { tables: here.filter((t) => !t.inline), absent: absent.filter((t) => !t.inline), shown, csv, tree: alone, text, onlyTitles };
    return { tables: here, absent, shown, csv, tree, text, onlyTitles };
  }

  changeInBased(step: number): void {
    const { dice, s, own } = this;
    for (let i = dice.below(4); i > 0; i--) {
      const mark = `mine${step}n${i}z`, rows = liveRows(s);
      if (rows.length === 0) return;
      const b = dice.of(rows), what = dice.below(6);
      s.transact("edit", (tx) => {
        const put = (data: Partial<Block> & Pick<Block, "type" | "parent">) => { tx.put({ kind: "block", data: makeBlock({ id: mark, sk: "zz", text: mark, ...data }, 5) }); own.blocks.add(mark); };
        const p = s.databases.get(b.parent.slice(2))!.properties.find((x) => x.name === "Info");
        if (what === 0 && p) { tx.update(b.id, (x) => { x.values = { ...x.values, [p.id]: { text: { _0: mark } } as unknown as PropertyValue }; }); own.values.set(b.id, mark); }
        else if (what === 1) { tx.update(b.id, (x) => { x.text = mark; }); own.titles.set(b.id, mark); }
        else if (what === 2) put({ type: "text", parent: "b:" + b.id });
        else if (what === 3) { put({ type: "page", parent: dice.of(rows).parent, values: { rel: { relation: { _0: [b.id] } } as unknown as PropertyValue } }); own.targets.set(b.id, mark); }
        else if (what === 4 && !isAlive(s, own.targets.get(b.id) ?? "") && !s.children("b:" + b.id).some((id) => own.blocks.has(id))) {
          for (const k of this.who(b)) own.deleted.add(k);
          for (const list of [own.titles, own.values, own.blocks]) list.delete(b.id);
          tx.update(b.id, (x) => { x.trashedAt = 9; });
        }
      });
    }
  }

  private info(b: Block): string {
    const d = this.s.databases.get(b.parent.slice(2)), p = d?.properties.find((x) => x.name === "Info"), v = p && b.values?.[p.id];
    if (!p || !v) return "";
    if ("date" in v) { const day = (v as { date: { _0: { day?: string } } }).date._0.day ?? "ohne Tag"; return day === "2026-03-04" ? "03/04/2026" : day; }
    if ("number" in v) return `${(v as { number: { _0: number } }).number._0}${p.numberFormat === "dollar" ? " $" : ""}`;
    if ("checkbox" in v) return (v as { checkbox: { _0: boolean } }).checkbox._0 ? "Yes" : "No";
    const raw = Object.values(v)[0]!["_0" as never] as unknown, name = (id: unknown) => p.options?.find((o) => o.id === id)?.name;
    return Array.isArray(raw) && typeof raw[0] === "string" ? raw.map((x) => name(x) ?? x).join(", ") : name(raw) ?? (typeof raw === "string" || Array.isArray(raw) ? plainText(raw as never) : JSON.stringify(raw));
  }
  /** Welche Zeilen aus Notion dieser Record zeigt: nach Kennzeichen, Text der Seite und, ohne Kennzeichen, nach dem Wert. */
  private who(b: Block): Set<number> {
    const marks = [...JSON.stringify(b.values ?? {}).matchAll(/tok(\d+)x/g), ...textInside(this.s, b.id).matchAll(/body(\d+)x/g)].map((m) => Number(m[1])), value = this.info(b);
    if (!this.key && !this.own.values.has(b.id)) for (const r of this.rows.values()) if (spelled(r.info) === spelled(value)) marks.push(r.k);
    // Ein eigener Wert oder eine ausgeblendete Spalte verrät sie nicht mehr: dann zählt, was der Record zuletzt zeigte.
    if (marks.length === 0) return this.known.get(b.id) ?? new Set();
    const who = new Set(marks);
    this.known.set(b.id, who);
    return who;
  }
  /** Eine Dublette, von der nur der Titel bekannt ist, darf weg, wenn jede Zeile dieses Titels dasteht, auch unter eigenem Namen. */
  private allHeld(title: string, held: ReadonlySet<number>): boolean { const same = [...this.rows.values()].filter((r) => this.titles.get(r.k)!.has(title)); return !this.key && same.length > 0 && same.every((r) => held.has(r.k) || this.gone.has(r.k) || this.own.deleted.has(r.k)); }
  private titledGone(title: string): boolean { return !this.key && [...this.gone].some((k) => this.titles.get(k)!.has(title)); }
  private facts() { return new Map(liveRows(this.s).map((b) => [b.id, { title: plainText(b.text) || "Untitled", info: this.info(b), body: /body\d+x/.exec(textInside(this.s, b.id))?.[0], who: this.who(b) }])); }

  importPart({ tables, absent, shown, csv, tree }: Part): string[] {
    const { s, own, format } = this, out: string[] = [], before = this.facts();
    // Weg ist eine Zeile erst, wenn eine ihrer Datenbanken vollständig im Export steht und er sie nirgends mehr nennt: in keiner
    // CSV, auf keiner Seite, und in HTML auch in keiner sichtbaren Tabelle (die nennt nur Zeilen mit Seite).
    const files = Object.keys(tree), isWhole = csv === "both" || csv === "all";
    const named = (k: number) => tables.some((t) => t.rows.some((r) => r.k === k)) || files.some((f) => f.includes(rowHex(this.rows.get(k)!))) || ((format[0] as string) === "HTML" && absent.some((t) => t.rows.some((r) => r.k === k && r.page && shown(r))));
    if (isWhole) for (const t of tables) for (const [k, homes] of this.homes) if (homes.has(t.n) && !named(k)) this.gone.add(k);
    // Gleichnamige Datenbanken teilen sich im Markdown-Export den Ordner, und dort steht nicht, zu welcher eine Seite gehört, die
    // keine CSV nennt. Der Import sagt das im Bericht; hier zählt dann jede von ihnen.
    if (format[0] === "Markdown" && (!isWhole || absent.length > 0)) for (const t of [...tables, ...absent]) for (const same of [...tables, ...absent]) if (t.title === same.title) for (const r of t.rows) this.homes.get(r.k)!.add(same.n);
    format[2](tree, s);
    const after = this.facts(), everywhere = [...s.blocks.values()].filter((b) => isAlive(s, b.id)).map((b) => plainText(b.text)).join("\n"), held = new Set([...after.values()].flatMap((x) => [...x.who]));
    // Ohne Kennzeichen und mit ausgeblendeter Spalte sagt nur der Titel, welche Zeile es sein kann.
    const unnamed = new Set([...after.values()].filter((x) => x.who.size === 0).map((x) => x.title));
    // Eine in Based umbenannte Zeile bleibt ganz, wie sie ist, auch wenn der Export zu ihr erst jetzt einen Wert nennt.
    const renamed = [...own.titles.keys()].some((id) => after.get(id)?.who.size === 0);
    for (const [id, was] of before) {
      const now = after.get(id);
      // Auch wenn die Zeile anderswo noch einmal steht: der Text ihrer Seite geht nur mit einer gelöschten.
      if (!now && was.body !== undefined && !everywhere.includes(was.body) && [...was.who].some((k) => !this.gone.has(k))) out.push(`Text weg: ${was.body}`);
      if (!now) { if ([...was.who].some((k) => !this.gone.has(k) && !held.has(k)) || (was.who.size === 0 && !own.blocks.has(id) && !this.titledGone(was.title) && ![...after.values()].some((x) => x.title === was.title) && !this.allHeld(was.title, held))) out.push(`verschwunden: ${[...was.who]} ${was.title} ${was.info}`); continue; }
      if (was.info !== "" && now.info === "") out.push(`Wert geleert: ${[...was.who]} ${was.info}`);
      if (was.body !== undefined && now.body !== was.body) out.push(`Text weg: ${was.body}`);
    }
    for (const [id, now] of after) if (now.who.size > 1) out.push(`vermischt: ${[...now.who]} in ${id}, Wert ${now.info}, Text ${now.body}`);
    // Was der Export nennt, kommt an: jede Zeile einer vollständigen Liste und der Text jeder Seite.
    for (const t of isWhole ? tables : []) for (const r of t.rows) { this.gone.delete(r.k); if (!held.has(r.k) && !own.deleted.has(r.k) && !unnamed.has(r.title || "Untitled") && !renamed) out.push(`fehlt: ${r.k} ${r.info}`); }
    for (const r of this.rows.values()) if (Object.keys(tree).some((f) => f.includes(rowHex(r))) && !own.deleted.has(r.k) && !everywhere.includes(bodyOf(r))) out.push(`Seite fehlt: ${r.k}`);
    const homes = new Map<string, number[][]>();
    for (const b of liveRows(s)) for (const k of this.who(b)) homes.set(b.parent, [...(homes.get(b.parent) ?? []), [...this.homes.get(k)!]]);
    for (const [db, list] of homes) if (!list[0]!.some((n) => list.every((x) => x.includes(n)))) out.push(`zwei Datenbanken in einer: ${db}`);
    for (const [id, mark] of own.values) if (!isAlive(s, id) || !this.info(s.blocks.get(id)!).includes(mark)) out.push(`eigener Wert weg: ${mark}`);
    for (const [id, mark] of own.titles) if (!isAlive(s, id) || plainText(s.blocks.get(id)!.text) !== mark) out.push(`eigener Titel weg: ${mark}`);
    for (const id of own.blocks) if (!isAlive(s, id)) out.push(`Eigenes weg: ${id}`);
    for (const [id, from] of own.targets) if (isAlive(s, from) && !isAlive(s, id)) out.push(`Ziel einer eigenen Relation weg: ${id}`);
    return out;
  }
  size(): number { return liveRows(this.s).length; }
}

/** Erste Abweichung eines Falls. */
function run(seed: number, key: boolean, format: (typeof FORMATS)[number]): string | undefined {
  const c = new Case(seed, key, format);
  for (let step = 0; step < STEPS; step++) {
    const part = c.part();
    for (const again of [false, true]) {
      let before = c.size();
      const found = c.importPart(part);
      // Eine Zeile, von der nur ein mehrfacher Titel bekannt ist, kommt höchstens einmal dazu: danach erkennt sie der Import.
      if (again && part.onlyTitles && c.size() > before) { before = c.size(); found.push(...c.importPart(part)); }
      // Weniger werden es nur, wenn sich eine Dublette als dieselbe Zeile erweist; dass dabei nichts fehlt, prüft `importPart`.
      if (again && c.size() > before) found.push(`zweiter Import: ${before} → ${c.size()} Zeilen`);
      if (found.length > 0) return `Fall ${seed}, Schritt ${step}${again ? ", zweiter Import" : ""} ${part.text}: ${found.slice(0, 4).join("; ")}`;
    }
    c.changeInBased(step);
    c.changeInNotion();
  }
  return undefined;
}

describe.each(FORMATS)("%s, Teilexporte", (...format) => {
  it.each([["mit Kennzeichen je Zeile", true], ["gleichnamige Zeilen nur über ihren Wert zu unterscheiden", false]])("%s: nichts verschwindet, verliert einen Wert oder vermischt sich", (_, key) => {
    expect(Array.from({ length: SEEDS }, (_x, i) => run(FIRST + i, key, format as unknown as (typeof FORMATS)[number])).filter((x) => x !== undefined)).toEqual([]);
  }, 600_000);
});
