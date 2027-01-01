// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die CSV-Datei neben einer Datenbank im HTML-Export nennt alle Zeilen, die Tabelle nur die der exportierten Ansicht
// (GitHub #622). Hier: welche Zeilen nur die CSV kennt, und ihre Werte als Zellen, wie sie in der Tabelle stünden.
import { basename } from "./files.js";
import { HTMLNode, trimSpaces } from "./html.js";
import { removingPercentEncoding } from "./importids.js";
import { fileTokens } from "./notion-markdown-layout.js";

const squash = (t: string) => t.replace(/\s+/gu, " ").trim();

/** Eine Zeile, die schon da ist: ihr Wert je Spalte, so geschrieben wie in der CSV. */
export type RowText = (column: string) => string;

/**
 * Zeilen der CSV-Datei mit demselben Titel ohne die, die schon da sind. Bei gleichen Titeln entscheiden die Werte: was in
 * den meisten Spalten übereinstimmt, ist dieselbe Zeile. `sure`: keine Zuordnung blieb unter verschiedenen Zeilen offen.
 */
export function withoutRows(rows: string[][], had: readonly RowText[], header: readonly string[]): { rest: string[][]; sure: boolean } {
  if (had.length === 0 || rows.length <= had.length) return { rest: rows.slice(had.length), sure: true };
  if (had.length * rows.length > 1e6) return { rest: rows.slice(had.length), sure: false };
  const bare = (t: string) => squash(t).replace(/^@/, "");
  const listed = rows.map((x) => header.slice(1).map((_, i) => bare(x[i + 1] ?? "")));
  const scores = had.flatMap((r) => {
    const own = header.slice(1).map((h) => bare(r(h)));
    return listed.map((x, at) => ({ r, at, n: own.filter((v, i) => v === x[i]).length }));
  }).sort((a, b) => b.n - a.n);
  const found = new Map<RowText, { at: number; n: number }>(), taken = new Set<number>();
  for (const { r, at, n } of scores) if (!found.has(r) && !taken.has(at)) { found.set(r, { at, n }); taken.add(at); }
  const sure = !scores.some(({ r, at, n }) => { const f = found.get(r)!; return !taken.has(at) && n === f.n && listed[at]!.some((v, i) => v !== listed[f.at]![i]); });
  return { rest: rows.filter((_, i) => !taken.has(i)), sure };
}

/** Zeilen, die nur die CSV kennt. `exact`: die Rechnung geht auf; sonst entstünde womöglich eine Zeile doppelt. */
export function rowsOnlyInCSV(rows: string[][], header: readonly string[], had: readonly { title: string; text: RowText }[], titleOf: (raw: string) => string): { only: string[][]; exact: boolean } {
  // Auszeichnungen, Satzzeichen und Links („[a.md](http://a.md)“) schreibt Notion in Seite und CSV verschieden.
  const key = (t: string) => t.replace(/\[([^\]]*)\]\([^()\s]*\)/g, "$1").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || (squash(t) === "" ? "untitled" : squash(t));
  const have = new Map<string, RowText[]>(), listed = new Map<string, string[][]>();
  for (const r of had) { const t = key(r.title), l = have.get(t); if (l) l.push(r.text); else have.set(t, [r.text]); }
  for (const r of rows) { const t = key(titleOf(r[0] ?? "")), l = listed.get(t); if (l) l.push(r); else listed.set(t, [r]); }
  const missing = new Set([...listed].flatMap(([t, same]) => withoutRows(same, have.get(t) ?? [], header).rest));
  // Zeilen mit anders geschriebenem Titel: dieselbe ist, was in mindestens der Hälfte ihrer gefüllten Spalten übereinstimmt.
  for (const [t, same] of have) {
    for (const text of same.slice(listed.get(t)?.length ?? 0)) {
      const own = header.map((h, i) => (i === 0 ? "" : squash(text(h)))), filled = own.filter((v) => v !== "").length;
      let best: { row: string[]; n: number } | undefined;
      for (const row of missing) {
        const n = own.filter((v, i) => v !== "" && v === squash(row[i] ?? "")).length;
        if (n * 2 >= filled && n > (best?.n ?? 0)) best = { row, n };
      }
      if (best) missing.delete(best.row);
    }
  }
  const only = rows.filter((r) => missing.has(r));
  return { only, exact: only.length === rows.length - had.length };
}

const textNode = (t: string) => new HTMLNode("", new Map(), [], t);
const cell = (children: HTMLNode[]) => new HTMLNode("td", new Map(), children);
const link = (href: string, label: string) => new HTMLNode("a", new Map([["href", href]]), [textNode(label)]);

/** „Titel (Ordner/Titel%20<id>.md), Zweiter (…)“, Endung .md oder .html. */
const RELATION = /\s*(.*?)\s*\(((?:[^\s()]|\([^\s()]*\))+)\.(?:md|html)\)\s*(?:,|$)/gy;

/** Wert aus der CSV als Tabellenzelle, damit ihn derselbe Code liest wie eine Zelle des HTML-Exports. */
export function csvCell(type: string, raw: string): HTMLNode {
  const value = trimSpaces(raw);
  if (value === "") return cell([]);
  if (type === "select" || type === "status") return cell([new HTMLNode("span", new Map([["class", "selected-value"]]), [textNode(value)])]);
  if (type === "relation") {
    const links = [...value.matchAll(RELATION)].filter((m) => m[0] !== "").map((m) => link(`${m[2]!}.html`, m[1]!));
    return cell(links.length > 0 ? links : [textNode(value)]);
  }
  if (type === "files") {
    const tokens = fileTokens(value);
    if (tokens) return cell(tokens.map((t) => (t.path !== undefined ? link(t.path.split("/").map(encodeURIComponent).join("/"), basename(removingPercentEncoding(t.path) ?? t.path)) : link(t.url!, t.name ?? ""))));
  }
  return cell([textNode(raw)]);
}
