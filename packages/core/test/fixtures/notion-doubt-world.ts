// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zufällige kleine Workspaces mit absichtlich ähnlichen und gleichen Titeln, abwechselnd in Notion und in Based geändert und
// immer wieder importiert (GitHub #622). Jede Zeile trägt in der Spalte „Mark“ ihre Herkunft („m<Datenbank>/<Zeile>“):
// daran ist zu sehen, was vermischt wurde oder fehlt. Alles erfunden.
import { commitImport, ImportBuilder, makeBlock, MemoryPersistence, plainText, WorkspaceStore, type Block, type Database, type DatabaseView, type PropertyValue } from "../../src/index.js";
import { hex, kids, uuid } from "./earlier-import.js";
import type { Tree } from "./notion-zip.js";

export interface WRow { key: number; title: string; bed: string; page: boolean }
export interface WBase { page: number; title: string; rows: WRow[] }
const TITLES = ["C", "C++", "c", "1.1", "11", "schon", "schön", "🔥 Idee", "💡 Idee", "Milch", "Brot"];
// Länger als eine Auswahl sein darf, damit die Spalte immer Text bleibt.
const BEDS = ["Open", "Done", "Later"].map((t) => `${t} ${"and so on ".repeat(4)}end`);
const text = (t: string) => ({ text: { _0: t } }) as unknown as PropertyValue;
const valueText = (v: unknown): string => ((v as { text?: { _0: string } } | undefined)?.text?._0) ?? "";

/** Kleiner Zufallsgenerator mit Startwert, damit ein Fehler wiederholbar ist. */
export function random(seed: number) {
  let a = seed * 0x9e3779b1 | 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (n: number) => Math.floor(next() * n);
  return { int, pick: <T>(l: readonly T[]): T => l[int(l.length)]!, chance: (p: number) => next() < p };
}
type Random = ReturnType<typeof random>;

const mark = (d: WBase, r: WRow) => `m${d.page}/${r.key}`;
const fileTitle = (t: string) => t.replace(/[.:/?*"<>|+]/g, " ").trim() || "x";

export function markdownTree(world: readonly WBase[]): Tree {
  return Object.fromEntries(world.flatMap((d) => [
    [`${d.title} ${hex(d.page)}.md`, `# ${d.title}\n\n[${d.title}](${d.title}%20${hex(d.page)}_all.csv)\n`],
    [`${d.title} ${hex(d.page)}_all.csv`, `Name,Bed,Mark\n${d.rows.map((r) => `${r.title},${r.bed},${mark(d, r)}\n`).join("")}`],
    ...d.rows.filter((r) => r.page).map((r): [string, string] => [`${d.title}/${fileTitle(r.title)} ${hex(0x1000 + r.key)}.md`, `# ${r.title}\n\nBed: ${r.bed}\nMark: ${mark(d, r)}\n\nBody ${mark(d, r)}\n`]),
  ]));
}

export function htmlTree(world: readonly WBase[]): Tree {
  const doc = (n: number, title: string, body: string, props = "") => `<html><head><title>${title}</title></head><body><article id="${uuid(n)}" class="page sans"><header><h1 class="page-title">${title}</h1>${props}</header><div class="page-body">${body}</div></article></body></html>`;
  return Object.fromEntries(world.flatMap((d) => {
    const folder = `${d.title}-${d.page}`;
    // Die Tabelle zeigt nur Zeilen mit Seite und davon nicht alle, die CSV nennt jede.
    const listed = d.rows.filter((r) => r.page).filter((_, i) => i % 2 === 0), file = (r: WRow) => `${folder} ${hex(d.page)}/${fileTitle(r.title)} ${hex(0x1000 + r.key)}.html`;
    const cells = (r: WRow) => `<td class="cell-text">${r.bed}</td><td class="cell-text">${mark(d, r)}</td>`;
    const table = `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th><th>Bed</th><th>Mark</th></tr></thead><tbody>${listed.map((r) => `<tr id="${uuid(0x1000 + r.key)}"><td class="cell-title"><a href="${encodeURI(file(r)).replaceAll("#", "%23")}">${r.title}</a></td>${cells(r)}</tr>`).join("")}</tbody></table></div>`;
    const props = (r: WRow) => `<table class="properties"><tbody>${[["Bed", r.bed], ["Mark", mark(d, r)]].map(([n, v]) => `<tr class="property-row property-row-text"><th>${n}</th><td>${v}</td></tr>`).join("")}</tbody></table>`;
    return [
      [`${folder} ${hex(d.page)}.html`, doc(d.page, d.title, table)],
      [`${folder} ${hex(d.page)}.csv`, `Name,Bed,Mark\n${d.rows.map((r) => `${r.title},${r.bed},${mark(d, r)}\n`).join("")}`],
      ...d.rows.filter((r) => r.page).map((r): [string, string] => [file(r), doc(0x1000 + r.key, r.title, `<p>Body ${mark(d, r)}</p>`, props(r))]),
    ];
  }));
}

/** Was jemand in Based geändert hat und was deshalb bleiben muss: Kennung der Zeile → Feld → Wert. */
export interface Mine { edits: Map<string, { title?: string; bed?: string }>; removed: Set<string>; own: Set<string> }
export const emptyMine = (): Mine => ({ edits: new Map(), removed: new Set(), own: new Set() });

let nextKey = 1;
const newRow = (r: Random): WRow => ({ key: nextKey++, title: r.pick(TITLES), bed: r.pick(BEDS), page: r.chance(0.35) });
export function newWorld(r: Random): WBase[] {
  nextKey = 1;
  return Array.from({ length: 2 + r.int(2) }, (_, i) => ({ page: 2 + i, title: r.chance(0.8) ? "Aufgaben" : "Ideen", rows: Array.from({ length: 1 + r.int(5) }, () => newRow(r)) }));
}

/** Eine bis vier Änderungen in Notion. */
export function changeNotion(r: Random, world: readonly WBase[]): WBase[] {
  let out = world.map((d) => ({ ...d, rows: [...d.rows] }));
  for (let n = 1 + r.int(4); n > 0; n--) {
    const d = r.pick(out), at = r.int(Math.max(d.rows.length, 1)), had = d.rows[at];
    const kind = r.int(6);
    if (kind === 0 || !had) d.rows.splice(at, 0, newRow(r));
    else if (kind === 1) d.rows.splice(at, 1);
    else if (kind === 2) d.rows[at] = { ...had, title: r.pick(TITLES) };
    else if (kind === 3) d.rows[at] = { ...had, bed: r.pick(BEDS) };
    else if (kind === 4) d.rows[at] = { ...had, page: true };
    else d.rows.reverse();
  }
  if (r.chance(0.15)) out = [...out].reverse();
  return out;
}

const columnID = (s: WorkspaceStore, db: string, name: string) => s.databases.get(db)!.properties.find((p) => p.name === name)?.id ?? "";
const live = (s: WorkspaceStore): { db: string; b: Block }[] => [...s.databases.keys()].flatMap((db) => kids(s, "d:" + db).map((b) => ({ db, b })));

/** Eine bis drei Änderungen in Based: Wert, Titel, Zeile weg, eigene Zeile, Datenbank verschoben, umsortiert oder gelöscht. */
export function changeBased(r: Random, s: WorkspaceStore, mine: Mine, step: number): void {
  for (let n = 1 + r.int(3); n > 0; n--) {
    const rows = live(s), kind = r.int(8), db = r.pick([...s.databases.keys()]), block = s.databases.get(db)!.blockID;
    if (kind <= 2 && rows.length > 0) {
      const { db: home, b } = r.pick(rows), bed = columnID(s, home, "Bed"), to = `mine-${step}-${n}`;
      s.transact("t", (tx) => tx.update(b.id, (x) => { if (kind === 2) x.text = to; else x.values = { ...x.values, [bed]: text(to) }; }));
      mine.edits.set(b.id, { ...mine.edits.get(b.id), ...(kind === 2 ? { title: to } : { bed: to }) });
    } else if (kind === 3 && rows.length > 0) {
      const { b } = r.pick(rows);
      mine.removed.add(valueText(Object.values(b.values ?? {}).find((v) => /^m\d+\/\d+$/.test(valueText(v)))));
      mine.edits.delete(b.id); mine.own.delete(b.id);
      s.transact("t", (tx) => tx.update(b.id, (x) => { x.trashedAt = 9000; }));
    } else if (kind === 4) {
      const id = `own-${step}-${n}`;
      s.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type: "page", parent: "d:" + db, sk: "z5", text: r.pick(TITLES) }, 5000) }));
      mine.own.add(id);
    } else if (kind === 5) {
      const id = `page-${step}-${n}`;
      s.transact("t", (tx) => { tx.put({ kind: "block", data: makeBlock({ id, type: "page", parent: "w", sk: "zz", text: "Own page" }, 5000) }); tx.update(block, (x) => { x.parent = "b:" + id; }); });
    } else if (kind === 6) s.transact("t", (tx) => tx.update(block, (x) => { x.sk = "Zz"; }));
    else if (kind === 7 && r.chance(0.3) && s.databases.size > 1) {
      for (const b of kids(s, "d:" + db)) { mine.edits.delete(b.id); mine.own.delete(b.id); }
      s.transact("t", (tx) => { for (const id of [...s.children("d:" + db)]) for (const x of [id, ...s.children("b:" + id)]) tx.remove(`block:${x}` as never); tx.remove(`database:${db}` as never); tx.remove(`block:${block}` as never); });
    }
  }
}

/** Bestand, wie `main` ihn aus „Markdown & CSV“ las: zufällige Kennungen neben der Seite gleichen Namens. */
export function earlierWorld(world: readonly WBase[]): WorkspaceStore {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), b = new ImportBuilder({ now: () => 1000 }), stamp = { counter: 0, millis: 0, node: "" };
  const id = (n: number, k: number) => `0f3c6b1e-5d2a-4c77-${(0x9000 + n).toString(16)}-${k.toString(16).padStart(12, "0")}`;
  for (const d of world) {
    const [block, db, bed, mk, view] = [1, 2, 3, 4, 5].map((k) => id(d.page, k)) as [string, string, string, string, string];
    b.add(makeBlock({ id: uuid(d.page), type: "page", parent: "w", text: d.title }, 1000), true);
    b.add(makeBlock({ id: block, type: "databasePage", parent: "w", props: { databaseID: db, viewIDs: [view] } }, 1000), true);
    b.addDatabase({ id: db, blockID: block, title: d.title, createdAt: 1000, updatedAt: 1000, stamp, properties: [{ id: "title", name: "Name", type: "title" }, { id: bed, name: "Bed", type: "text" }, { id: mk, name: "Mark", type: "text" }] } as unknown as Database);
    b.addView({ id: view, databaseID: db, blockID: block, name: "Table", type: "table", sortKey: "a0", createdAt: 1000, updatedAt: 1000, stamp } as unknown as DatabaseView);
    for (const r of d.rows) {
      const row = r.page ? uuid(0x1000 + r.key) : id(d.page, 0x100 + r.key);
      b.append("page", "d:" + db, { id: row, text: r.title, values: { [bed]: text(r.bed), [mk]: text(mark(d, r)) } });
      if (r.page) { b.append("text", "b:" + row, { text: `Body ${mark(d, r)}` }); b.markComplete("b:" + row); }
    }
    b.markComplete("d:" + db);
  }
  commitImport(s, b);
  return s;
}

/** Verstöße gegen die Regeln, mit Worten; leer, wenn alles stimmt. */
export function problems(s: WorkspaceStore, world: readonly WBase[], mine: Mine, before: Map<string, string>): string[] {
  const out: string[] = [], rows = live(s).map(({ db, b }) => ({ db, b, title: plainText(b.text), mark: valueText(b.values?.[columnID(s, db, "Mark")]), bed: valueText(b.values?.[columnID(s, db, "Bed")]), body: kids(s, "b:" + b.id).map((x) => plainText(x.text)) }));
  for (const d of world) for (const r of d.rows) {
    const m = mark(d, r), here = rows.filter((x) => x.mark === m);
    if (here.length === 0 && !mine.removed.has(m)) out.push(`fehlt: ${m} „${r.title}“`);
    // In Based geändert heißt: die ganze Zeile bleibt, wie sie dort steht.
    if (here.length > 0 && !here.some((x) => x.title === r.title || mine.edits.has(x.b.id))) out.push(`falscher Titel: ${m} „${r.title}“ heißt ${here.map((x) => x.title).join(", ")}`);
  }
  // Verliert der einzige Träger eines Titels seine Seite, ist er dieselbe Zeile: ihr Text bleibt stehen.
  const sole = (x: (typeof rows)[number]) => world.some((d) => d.rows.some((r) => mark(d, r) === x.mark && !r.page) && d.rows.filter((r) => r.title === x.title).length === 1) && x.body.every((t) => before.get(t) === x.title);
  for (const x of rows) if (x.body.some((t) => t !== `Body ${x.mark}`) && !x.body.every((t) => t === `Body ${x.mark}` || before.has(x.b.id + t))) {
    if (sole(x)) x.body.forEach((t) => before.set(x.b.id + t, x.title)); else out.push(`fremder Inhalt: ${x.mark} zeigt ${x.body.join(", ")}`);
  }
  for (const db of s.databases.keys()) {
    const from = new Set(rows.filter((x) => x.db === db && x.mark !== "").map((x) => x.mark.split("/")[0]));
    if (from.size > 1) out.push(`vermischt: ${db} enthält Zeilen aus ${[...from].join(", ")}`);
  }
  for (const [id, want] of mine.edits) {
    const x = rows.find((y) => y.b.id === id);
    if (!x) out.push(`geänderte Zeile weg: ${id}`);
    else if ((want.title !== undefined && x.title !== want.title) || (want.bed !== undefined && x.bed !== want.bed)) out.push(`Änderung weg: ${id} ${JSON.stringify(want)}`);
  }
  for (const id of mine.own) if (!rows.some((x) => x.b.id === id)) out.push(`eigene Zeile weg: ${id}`);
  return out;
}

/** Ein Durchgang: Import, dann mehrmals in Based und Notion ändern und wieder importieren. Liefert den ersten Verstoß. */
export function runWorld(seed: number, load: (t: Tree, s?: WorkspaceStore) => { s: WorkspaceStore }, tree: (w: readonly WBase[]) => Tree, old: boolean): string | undefined {
  const r = random(seed), mine = emptyMine();
  let world = newWorld(r);
  const before = new Map<string, string>(), remember = () => world.forEach((d) => d.rows.forEach((x) => before.set(`Body ${mark(d, x)}`, x.title)));
  const s = old ? earlierWorld(world) : load(tree(world)).s;
  for (let step = 0; step < 4; step++) {
    const found = problems(s, world, mine, before);
    remember();
    if (found.length > 0) return `Start ${seed}, Import ${step}: ${found.join(" | ")}`;
    changeBased(r, s, mine, step);
    world = changeNotion(r, world);
    load(tree(world), s);
    const size = live(s).length, after = problems(s, world, mine, before);
    if (after.length > 0) return `Start ${seed}, Import ${step + 1}: ${after.join(" | ")}`;
    load(tree(world), s);
    if (live(s).length !== size) return `Start ${seed}, Import ${step + 1}: derselbe Export noch einmal ändert ${size} Zeilen in ${live(s).length}`;
  }
  return undefined;
}
