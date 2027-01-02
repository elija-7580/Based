// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die CSV-Datei neben einer Datenbank im HTML-Export nennt alle Zeilen, die Tabelle nur die der exportierten Ansicht
// (GitHub #622). Hier: welche Zeilen nur die CSV kennt, und ihre Werte als Zellen, wie sie in der Tabelle stünden.
import { basename } from "./files.js";
import { HTMLNode, trimSpaces } from "./html.js";
import { removingPercentEncoding } from "./importids.js";
import { fileTokens } from "./notion-markdown-layout.js";
import { comparable, differs, identify } from "./identity.js";
import { exactTitle } from "./row-titles.js";

/** Eine Zeile, die schon da ist: ihr Wert je Spalte, so geschrieben wie in der CSV. */
export type RowText = (column: string) => string;
export interface KnownRow { title: string; text: RowText }

export interface CSVRest {
  /** Zeilen der CSV, die noch keine Zeile haben, in ihrer Reihenfolge. */
  only: string[][];
  /** Davon die, bei denen offen blieb, ob sie nicht doch schon da sind (gleicher Titel, aber die Werte beweisen es nicht). */
  unsure: ReadonlySet<string[]>;
  /** So viele Zeilen sind da, ohne dass die CSV sie unter ihrem Titel nennt. */
  unlisted: number;
}

/** Zeilen, die nur die CSV kennt, nach der Regel in `identity.ts`. */
export function rowsOnlyInCSV(rows: readonly string[][], header: readonly string[], had: readonly KnownRow[], titleOf: (raw: string) => string): CSVRest {
  const title = new Map(rows.map((r) => [r, titleOf(r[0] ?? "")])), columns = header.slice(1).map((h, i) => [h, i + 1] as const);
  const { openA, openB } = identify(rows, had, {
    idA: () => undefined, idB: () => undefined, titleA: (r) => title.get(r)!, titleB: (r) => r.title,
    contradicts: (r, known) => columns.some(([h, i]) => differs(r[i] ?? "", known.text(h))),
    values: { a: (r) => columns.map(([, i]) => comparable(r[i] ?? "")).join("\u001f"), b: (known) => columns.map(([h]) => comparable(known.text(h))).join("\u001f") },
    simplified: () => true, sameExport: true,
  });
  const open = new Set([...openB].map((r) => exactTitle(r.title))), only = rows.filter((r) => openA.has(r));
  return { only, unsure: new Set(only.filter((r) => open.has(exactTitle(title.get(r)!)))), unlisted: openB.size };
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
