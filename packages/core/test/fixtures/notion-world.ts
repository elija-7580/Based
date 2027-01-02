// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erfundene Notion-Arbeitsbereiche als Markdown- oder HTML-Export, und der Bestand danach, gelesen ohne Importcode
// (GitHub #622). Jede Zeile trägt ihr Kennzeichen in der Spalte „Key“ und im Text ihrer Seite: so fällt jede
// Vermischung auf, gleich welcher Titel.
import { plainText, WorkspaceStore, MemoryPersistence, type Block, type Database, type DatabaseView } from "../../src/index.js";
import type { Tree } from "./notion-zip.js";
import stock from "./notion-main-stock.json" with { type: "json" };

export const hexOf = (n: number): string => "7c" + n.toString(16).padStart(30, "0");
export const idOf = (n: number): string => hexOf(n).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

export interface WorldRow { k: number; title: string; info: string; page: boolean }
export interface WorldTable { n: number; title: string; rows: WorldRow[]; column: string; inline: boolean }
export interface World { home: string; tables: WorldTable[] }

export const keyOf = (r: WorldRow): string => `tok${r.k}x`;
export const bodyOf = (r: WorldRow): string => `body${r.k}x`;
const HOME = 1, HOME_TEXT = 500, ROWS = 1000;

const quoted = (x: string) => (/[",\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x);
const escaped = (x: string) => x.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const fileName = (t: string) => t.replace(/[\\/:*?"<>|#%\n.]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim() || "Untitled";
const oneLine = (t: string) => t.replaceAll("\n", " ");
const csv = (t: WorldTable) => `Name,${t.column},Key\n` + t.rows.map((r) => [r.title, r.info, keyOf(r)].map(quoted).join(",") + "\n").join("");

/** Tabellen stehen in „Home“ (`inline`) oder als eigene Seite daneben. */
export function worldMarkdown(w: World): Tree {
  const out: Tree = {}, inline = w.tables.filter((t) => t.inline);
  out[`Home ${hexOf(HOME)}.md`] = `# Home\n\n${w.home}\n\n` + inline.map((t) => `[${t.title}](Home/${encodeURIComponent(t.title)}%20${hexOf(t.n)}.csv)\n\n`).join("");
  for (const t of w.tables) {
    const base = (t.inline ? "Home/" : "") + t.title;
    if (!t.inline) out[`${base} ${hexOf(t.n)}.md`] = `# ${t.title}\n\n[${t.title}](${encodeURIComponent(t.title)}%20${hexOf(t.n)}_all.csv)\n`;
    out[`${base} ${hexOf(t.n)}_all.csv`] = out[`${base} ${hexOf(t.n)}.csv`] = csv(t);
    for (const r of t.rows) if (r.page) out[`${base}/${fileName(r.title)} ${hexOf(ROWS + r.k)}.md`] = `# ${oneLine(r.title) || "Untitled"}\n\n${r.info ? `${t.column}: ${r.info}\n` : ""}Key: ${keyOf(r)}\n\n${bodyOf(r)}\n`;
  }
  return out;
}

/** `shown`: welche Zeilen mit Seite die exportierte Ansicht zeigt. Die CSV nennt immer alle. */
export function worldHTML(w: World, shown: (r: WorldRow) => boolean = () => true): Tree {
  const out: Tree = {};
  const doc = (n: number, t: string, body: string, head = "") => `<html><head><meta charset="utf-8"/><title>${escaped(oneLine(t))}</title></head><body><article id="${idOf(n)}" class="page sans"><header><h1 class="page-title">${escaped(oneLine(t))}</h1>${head}</header><div class="page-body">${body}</div></article></body></html>`;
  let home = `<p id="${idOf(HOME_TEXT)}">${w.home}</p>`;
  for (const t of w.tables) {
    const dir = `${t.inline ? `Home ${hexOf(HOME)}/` : ""}${t.title} ${hexOf(t.n)}`;
    const file = (r: WorldRow) => `${dir}/${fileName(r.title)} ${hexOf(ROWS + r.k)}.html`;
    const rows = t.rows.filter((r) => r.page && shown(r)).map((r) => `<tr id="${idOf(ROWS + r.k)}"><td class="cell-title"><a href="${file(r).split("/").map(encodeURIComponent).join("/")}">${escaped(oneLine(r.title)) || "Untitled"}</a></td><td class="cell-text">${escaped(r.info)}</td><td class="cell-text">${keyOf(r)}</td></tr>`).join("");
    const table = `<table class="collection-content"><thead><tr><th>Name</th><th>${t.column}</th><th>Key</th></tr></thead><tbody>${rows}</tbody></table>`;
    if (t.inline) home += `<div id="${idOf(t.n)}" class="collection-content"><h4 class="collection-title">${escaped(t.title)}</h4>${table}</div>`;
    else out[`${dir}.html`] = doc(t.n, t.title, `<div class="collection-content-wrapper">${table}</div>`);
    out[`${dir}.csv`] = out[`${dir}_all.csv`] = csv(t);
    for (const r of t.rows) if (r.page) out[file(r)] = doc(ROWS + r.k, r.title || "Untitled", `<p>${bodyOf(r)}</p>`, `<table class="properties"><tbody>${[[t.column, r.info], ["Key", keyOf(r)]].filter(([, v]) => v !== "").map(([a, v]) => `<tr class="property-row property-row-text"><th>${a}</th><td>${escaped(v!)}</td></tr>`).join("")}</tbody></table>`);
  }
  out[`Home ${hexOf(HOME)}.html`] = doc(HOME, "Home", home);
  return out;
}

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

/**
 * Bestand, den der Import von `main` (611c10541) aus `stockWorld` geschrieben hat, Record für Record. Nicht neu erzeugen:
 * er steht für Arbeitsbereiche, die es schon gibt.
 */
export function mainStock(name: StockName): WorkspaceStore {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), from = stock[name] as unknown as Stock;
  s.transact("stock", (tx) => {
    tx.preserveTimestamps = true;
    for (const data of from.d) tx.put({ kind: "database", data });
    for (const data of from.b) tx.put({ kind: "block", data });
    for (const data of from.v) tx.put({ kind: "view", data });
  });
  return s;
}
export const RED = "red thing that is long enough to be a text and not any sort of option";
export const BLUE = "blue thing that is long enough to be a text and not any sort of option";
export const stockWorld = (inline: boolean): World => ({ home: "Hello", tables: [
  { n: 10, title: "Tasks", column: "Info", inline, rows: [{ k: 1, title: "Notes", info: RED, page: false }, { k: 3, title: "Fern", info: RED, page: true }] },
  { n: 11, title: "Tasks", column: "Info", inline, rows: [{ k: 2, title: "Notes", info: BLUE, page: true }] }] });
