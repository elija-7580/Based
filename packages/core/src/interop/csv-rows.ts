// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die CSV-Datei neben einer Datenbank im HTML-Export nennt alle Zeilen, die Tabelle nur die der exportierten Ansicht
// (GitHub #622). Hier: welche Zeilen nur die CSV kennt, und ihre Werte als Zellen, wie sie in der Tabelle stünden.
import { basename } from "./files.js";
import { HTMLNode, trimSpaces } from "./html.js";
import { removingPercentEncoding } from "./importids.js";
import { fileTokens } from "./notion-markdown-layout.js";
import { exactTitle, groupBy, uniquePairs } from "./row-titles.js";

const squash = (t: string) => t.replace(/\s+/gu, " ").trim();

/** Eine Zeile, die schon da ist: ihr Wert je Spalte, so geschrieben wie in der CSV. */
export type RowText = (column: string) => string;
export interface KnownRow { title: string; text: RowText }

export interface CSVRest {
  /** Zeilen der CSV, die noch keine Zeile haben, in ihrer Reihenfolge. */
  only: string[][];
  /** Davon die, bei denen offen blieb, ob sie nicht doch schon da sind (gleicher Titel, und die Werte entscheiden nicht). */
  unsure: ReadonlySet<string[]>;
  /** So viele Zeilen sind da, ohne dass die CSV sie unter ihrem Titel nennt. */
  unlisted: number;
}

/** Ab so vielen Paaren gleichen Titels wird nicht mehr jedes verglichen. */
const MAX_PAIRS = 250_000;

/**
 * Zeilen gleichen Titels: welche der CSV sind schon da? Gleiche Werte beweisen es, sonst die meisten Übereinstimmungen.
 * Passen mehrere verschiedene gleich gut, gilt keine als schon da: lieber steht eine doppelt, als dass eine fehlt.
 */
function splitSameTitle(rows: readonly string[][], had: readonly KnownRow[], header: readonly string[]): { rest: string[][]; unsure: string[][] } {
  if (rows.length <= had.length) return { rest: [], unsure: [] };
  const bare = (t: string) => squash(t).replace(/^@/, "");
  const columns = header.slice(1), key = (cells: readonly string[]) => cells.join("\u001f");
  const open = new Map(rows.map((row) => [row, columns.map((_, i) => bare(row[i + 1] ?? ""))]));
  const byValues = groupBy(open.keys(), (row) => key(open.get(row)!));
  const left: string[][] = [];
  for (const r of had) {
    const own = columns.map((h) => bare(r.text(h))), same = byValues.get(key(own))?.shift();
    if (same) open.delete(same); else left.push(own);
  }
  if (left.length === 0) return { rest: [...open.keys()], unsure: [] };
  if (left.length * open.size > MAX_PAIRS) return { rest: [...open.keys()], unsure: [...open.keys()] };
  const unsure = new Set<string[]>();
  const scores = left.flatMap((own, at) => [...open].map(([row, cells]) => ({ at: String(at), row, n: own.filter((v, i) => v === cells[i]).length }))).sort((a, b) => b.n - a.n);
  for (const list of groupBy(scores, (x) => x.at).values()) {
    const free = list.filter((x) => open.has(x.row)), best = free.filter((x) => x.n === free[0]?.n);
    if (best.length === 0) continue;
    if (best[0]!.n === 0 || new Set(best.map((x) => key(open.get(x.row)!))).size > 1) for (const x of best) unsure.add(x.row);
    else open.delete(best[0]!.row);
  }
  return { rest: [...open.keys()], unsure: [...unsure].filter((row) => open.has(row)) };
}

/**
 * Zeilen, die nur die CSV kennt: erst der genaue Titel, dann der vereinfachte, wenn er auf beiden Seiten nur einmal
 * vorkommt (`row-titles.ts`). Alles andere ist eine eigene Zeile.
 */
export function rowsOnlyInCSV(rows: readonly string[][], header: readonly string[], had: readonly KnownRow[], titleOf: (raw: string) => string): CSVRest {
  const title = new Map(rows.map((r) => [r, titleOf(r[0] ?? "")]));
  const have = groupBy(had, (r) => exactTitle(r.title)), listed = groupBy(rows, (r) => exactTitle(title.get(r)!));
  const missing = new Set<string[]>(), unsure = new Set<string[]>();
  for (const [t, same] of listed) {
    const split = splitSameTitle(same, have.get(t) ?? [], header);
    for (const r of split.rest) missing.add(r);
    for (const r of split.unsure) unsure.add(r);
  }
  const unlisted = new Set([...have].flatMap(([t, same]) => same.slice(listed.get(t)?.length ?? 0)));
  for (const [row, known] of uniquePairs(rows, had, missing, unlisted, (r) => title.get(r)!, (r) => r.title)) { missing.delete(row); unlisted.delete(known); }
  return { only: rows.filter((r) => missing.has(r)), unsure, unlisted: unlisted.size };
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
