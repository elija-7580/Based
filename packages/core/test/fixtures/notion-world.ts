// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erfundene Notion-Arbeitsbereiche als Markdown- oder HTML-Export, und der Bestand danach, gelesen ohne Importcode
// (GitHub #622). Jede Zeile trägt ihr Kennzeichen in der Spalte „Key“ und im Text ihrer Seite: so fällt jede
// Vermischung auf, gleich welcher Titel.
import { plainText, WorkspaceStore, MemoryPersistence, type Block, type Database, type DatabaseView } from "../../src/index.js";
import { IMPORT_FINGERPRINT_KEY } from "../../src/interop/importids.js";
import { importedBlockFingerprint } from "../../src/interop/reimport-merge.js";
import { loadHTML, loadMarkdown, type Tree } from "./notion-zip.js";
import stock from "./notion-main-stock.json" with { type: "json" };
import split from "./notion-main-split.json" with { type: "json" };
import foreign from "./notion-main-foreign.json" with { type: "json" };

export const hexOf = (n: number): string => "7c" + n.toString(16).padStart(30, "0");
export const idOf = (n: number): string => hexOf(n).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

export interface WorldRow { k: number; title: string; info: string; page: boolean }
export interface WorldTable { n: number; title: string; rows: WorldRow[]; column: string; inline: boolean }
export interface World { home: string; tables: WorldTable[] }

export const keyOf = (r: WorldRow): string => `tok${r.k}x`;
export const bodyOf = (r: WorldRow): string => `body${r.k}x`;
const HOME = 1, HOME_TEXT = 500, ROWS = 1000;
/** Notion-ID der Seite einer Zeile, wie sie in Dateinamen steht. */
export const rowHex = (r: WorldRow): string => hexOf(ROWS + r.k);

const quoted = (x: string) => (/[",\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x);
const escaped = (x: string) => x.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const fileName = (t: string) => t.replace(/[\\/:*?"<>|#%\n.]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim() || "Untitled";
const oneLine = (t: string) => t.replaceAll("\n", " ");

/** Was ein Export weglässt. Ohne Angabe: beide CSV-Dateien, jede Zeile, jede Spalte. */
export interface Shape {
  /** „X.csv“ (nur die Ansicht) und „X_all.csv“ (alle Zeilen und Spalten), nur eine davon oder keine. */
  csv?: "both" | "all" | "view" | "none";
  /** Zeilen, die die exportierte Ansicht zeigt. */
  shown?: (r: WorldRow) => boolean;
  /** Liegen auch die Seiten der Zeilen dabei, die sie nicht zeigt? Notion legt sie je nach Export bei oder nicht. */
  hiddenPages?: boolean | ((r: WorldRow) => boolean);
  /** Die Ansicht blendet die erste Spalte aus. */
  hideColumn?: boolean;
  /** Spalte „Key“ weglassen: dann unterscheiden sich gleichnamige Zeilen nur über ihren Wert. */
  noKey?: boolean;
  /** HTML: die Ordner der Zeilenseiten tragen keine Notion-ID, gleichnamige Datenbanken teilen sich also einen. Bei Markdown immer. */
  plainFolder?: boolean;
}

/** Werte einer Zeile, wie `s` sie zeigt: Spaltenname und Text. */
const cells = (t: WorldTable, r: WorldRow, s: Shape, all: boolean): [string, string][] => [...(all || !s.hideColumn ? [[t.column, r.info] as [string, string]] : []), ...(s.noKey ? [] : [["Key", keyOf(r)] as [string, string]])];
function csvFiles(t: WorldTable, base: string, s: Shape): Tree {
  const text = (all: boolean) => {
    const rows = t.rows.filter((r) => all || (s.shown?.(r) ?? true)), head = ["Name", ...cells(t, { k: 0, title: "", info: "", page: false }, s, all).map(([n]) => n)];
    return [head, ...rows.map((r) => [r.title, ...cells(t, r, s, all).map(([, v]) => v)])].map((line) => line.map(quoted).join(",") + "\n").join("");
  };
  const kind = s.csv ?? "both";
  return { ...(kind === "both" || kind === "view" ? { [`${base}.csv`]: text(false) } : {}), ...(kind === "both" || kind === "all" ? { [`${base}_all.csv`]: text(true) } : {}) };
}
const pages = (t: WorldTable, s: Shape) => t.rows.filter((r) => r.page && ((s.shown?.(r) ?? true) || (typeof s.hiddenPages === "function" ? s.hiddenPages(r) : s.hiddenPages !== false)));

/** Tabellen stehen in „Home“ (`inline`) oder als eigene Seite daneben. */
export function worldMarkdown(w: World, s: Shape = {}): Tree {
  const out: Tree = {}, inline = w.tables.filter((t) => t.inline), linked = s.csv === "all" ? "_all.csv" : ".csv";
  out[`Home ${hexOf(HOME)}.md`] = `# Home\n\n${w.home}\n\n` + inline.map((t) => `[${t.title}](Home/${encodeURIComponent(t.title)}%20${hexOf(t.n)}${linked})\n\n`).join("");
  for (const t of w.tables) {
    const base = (t.inline ? "Home/" : "") + t.title;
    if (!t.inline) out[`${base} ${hexOf(t.n)}.md`] = `# ${t.title}\n\n[${t.title}](${encodeURIComponent(t.title)}%20${hexOf(t.n)}_all.csv)\n`;
    Object.assign(out, csvFiles(t, `${base} ${hexOf(t.n)}`, s));
    // Die Seite nennt von einem mehrzeiligen Wert jede Zeile, einen leeren gar nicht.
    for (const r of pages(t, s)) out[`${base}/${fileName(r.title)} ${hexOf(ROWS + r.k)}.md`] = `# ${oneLine(r.title) || "Untitled"}\n\n${cells(t, r, s, true).filter(([, v]) => v !== "").map(([n, v]) => `${n}: ${v}\n`).join("")}\n${bodyOf(r)}\n`;
  }
  return out;
}

export function worldHTML(w: World, s: Shape = {}): Tree {
  const out: Tree = {}, shown = s.shown ?? (() => true);
  const doc = (n: number, t: string, body: string, head = "") => `<html><head><meta charset="utf-8"/><title>${escaped(oneLine(t))}</title></head><body><article id="${idOf(n)}" class="page sans"><header><h1 class="page-title">${escaped(oneLine(t))}</h1>${head}</header><div class="page-body">${body}</div></article></body></html>`;
  let home = `<p id="${idOf(HOME_TEXT)}">${w.home}</p>`;
  for (const t of w.tables) {
    const dir = `${t.inline ? `Home ${hexOf(HOME)}/` : ""}${t.title} ${hexOf(t.n)}`;
    const file = (r: WorldRow) => `${s.plainFolder ? dir.slice(0, -33) : dir}/${fileName(r.title)} ${hexOf(ROWS + r.k)}.html`;
    const rows = t.rows.filter((r) => r.page && shown(r)).map((r) => `<tr id="${idOf(ROWS + r.k)}"><td class="cell-title"><a href="${file(r).split("/").map(encodeURIComponent).join("/")}">${escaped(oneLine(r.title)) || "Untitled"}</a></td>${cells(t, r, s, false).map(([, v]) => `<td class="cell-text">${escaped(v)}</td>`).join("")}</tr>`).join("");
    const table = `<table class="collection-content"><thead><tr><th>Name</th>${cells(t, { k: 0, title: "", info: "", page: false }, s, false).map(([n]) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
    if (t.inline) home += `<div id="${idOf(t.n)}" class="collection-content"><h4 class="collection-title">${escaped(t.title)}</h4>${table}</div>`;
    else out[`${dir}.html`] = doc(t.n, t.title, `<div class="collection-content-wrapper">${table}</div>`);
    Object.assign(out, csvFiles(t, dir, s));
    for (const r of pages(t, s)) out[file(r)] = doc(ROWS + r.k, r.title || "Untitled", `<p>${bodyOf(r)}</p>`, `<table class="properties"><tbody>${cells(t, r, s, true).filter(([, v]) => v !== "").map(([a, v]) => `<tr class="property-row property-row-text"><th>${a}</th><td>${escaped(v)}</td></tr>`).join("")}</tbody></table>`);
  }
  out[`Home ${hexOf(HOME)}.html`] = doc(HOME, "Home", home);
  return out;
}

/** Jeder Weg: Name, wie er schreibt, wie er liest. Auf einem Zweig ohne die HTML-Änderungen steht hier nur Markdown. */
export const FORMATS = [["Markdown", worldMarkdown, loadMarkdown], ["HTML", worldHTML, loadHTML]] as const;

/** Ein Teilexport: nur die Tabelle, ohne „Home“. */
export const withoutHome = (tree: Tree): Tree => Object.fromEntries(Object.entries(tree).filter(([k]) => !k.startsWith("Home")));

// MARK: Lesen, nur über Felder der Records

export function isAlive(s: WorkspaceStore, id: string): boolean {
  for (let b = s.blocks.get(id), depth = 0; b !== undefined && b.trashedAt === undefined && depth < 50; depth++) {
    if (b.parent === "w") return true;
    const at = b.parent.slice(2), database = b.parent.startsWith("d:") ? s.databases.get(at) : undefined;
    b = s.blocks.get(b.parent.startsWith("d:") ? database?.blockID ?? "" : at);
  }
  return false;
}
export const liveRows = (s: WorkspaceStore): Block[] => [...s.blocks.values()].filter((b) => b.parent.startsWith("d:") && isAlive(s, b.id));
export const textInside = (s: WorkspaceStore, id: string): string => [...s.blocks.values()].filter((b) => b.parent === "b:" + id && b.trashedAt === undefined).map((b) => `${plainText(b.text)} ${textInside(s, b.id)}`).join(" ");
export const valuesText = (b: Block): string => JSON.stringify(b.values ?? {});
export const inTrash = (s: WorkspaceStore): string[] => [...s.blocks.values()].filter((b) => b.trashedAt !== undefined).map((b) => plainText(b.text));

/** Jede sichtbare Tabelle als „Titel: Zeile[Kennzeichen|Text der Seite]“, sortiert. */
export const tablesShown = (s: WorkspaceStore): string[] => [...s.databases.values()].filter((d) => isAlive(s, d.blockID)).map((d) => `${plainText(d.title)}: ` + liveRows(s).filter((b) => b.parent === "d:" + d.id)
  .map((b) => `${plainText(b.text)}[${/tok\d+x/.exec(valuesText(b))?.[0] ?? ""}|${textInside(s, b.id).trim()}]`).sort().join(" ")).sort();

type Stock = { d: Database[]; b: Block[]; v: DatabaseView[] };
export type StockName = keyof typeof stock;

/** Records, wie sie dastehen, in einen leeren Arbeitsbereich. */
function opened(from: Stock): WorkspaceStore {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  s.transact("stock", (tx) => {
    tx.preserveTimestamps = true;
    for (const data of from.d) tx.put({ kind: "database", data });
    for (const data of from.b) tx.put({ kind: "block", data });
    for (const data of from.v) tx.put({ kind: "view", data });
  });
  return s;
}

/**
 * Bestand, den der Import von `main` (611c10541) aus `stockWorld` geschrieben hat, Record für Record. Nicht neu erzeugen:
 * er steht für Arbeitsbereiche, die es schon gibt.
 */
export const mainStock = (name: StockName): WorkspaceStore => opened(stock[name] as unknown as Stock);

/**
 * Ebenso (62f2cff84), aus einem Markdown-Export mit zwei eingebetteten „Tasks“ (`splitWorld`): `main` gab alle Seiten der ersten
 * Tabelle, in der zweiten stehen Fern und Milk noch einmal ohne Seite.
 */
export const splitStock = (): WorkspaceStore => opened(split["md-split"] as unknown as Stock);

export type ForeignName = keyof typeof foreign;
/**
 * Ebenso, mit einer Datenbank „Tasks“, zu der die Tests eine fremde importieren (`notion-foreign-database.test.ts`).
 * `rename`: Titel ersetzen, als hätte `main` sie so gelesen.
 */
export function foreignStock(name: ForeignName, rename: Readonly<Record<string, string>> = {}): WorkspaceStore {
  const named = (x: unknown): unknown => (typeof x === "string" ? rename[x] ?? x : Array.isArray(x) ? x.map(named) : typeof x === "object" && x !== null ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, named(v)])) : x);
  const from = named(foreign[name]) as Stock;
  return opened({ ...from, b: from.b.map((b) => ({ ...b, [IMPORT_FINGERPRINT_KEY]: importedBlockFingerprint(b) })) });
}
export const RED = "red thing that is long enough to be a text and not any sort of option";
export const BLUE = "blue thing that is long enough to be a text and not any sort of option";
export const stockWorld = (inline: boolean): World => ({ home: "Hello", tables: [
  { n: 10, title: "Tasks", column: "Info", inline, rows: [{ k: 1, title: "Notes", info: RED, page: false }, { k: 3, title: "Fern", info: RED, page: true }] },
  { n: 11, title: "Tasks", column: "Info", inline, rows: [{ k: 2, title: "Notes", info: BLUE, page: true }] }] });
export const splitWorld: World = { home: "Hello", tables: [
  { n: 10, title: "Tasks", column: "Info", inline: true, rows: [{ k: 1, title: "Oak", info: RED, page: true }, { k: 2, title: "Soup", info: BLUE, page: true }] },
  { n: 11, title: "Tasks", column: "Info", inline: true, rows: [{ k: 3, title: "Fern", info: RED, page: true }, { k: 4, title: "Milk", info: BLUE, page: true }] }] };
