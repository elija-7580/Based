// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Markdown-Export: welche Zeilenseite gehört zu welcher Zeile der CSV-Datei (Abnahme F3, GitHub #622). Der Dateiname ist
// gekürzt und ohne manche Zeichen, die Überschrift in der Datei nennt den Titel genau. Bei gleichen Titeln entscheiden die
// Eigenschaftszeilen, sonst bekäme eine Zeile den Inhalt ihrer Namensschwester.
import { trimSpaces } from "./html.js";
import { markdownFileName } from "./markdown-export.js";
import { exactTitle, groupBy, uniquePairs } from "./row-titles.js";

export interface RowFile {
  path: string;
  /** Titel aus dem Dateinamen. */
  name: string;
  /** Überschrift der Datei. */
  heading: string | undefined;
  /** Eigenschaftszeilen am Anfang der Datei. */
  lines: () => ReadonlyMap<string, string>;
  text: () => string;
}
interface Row { title: string; cells: readonly string[] }

/** Ab so vielen Paaren gleichen Titels wird nicht mehr jedes verglichen. */
const MAX_PAIRS = 250_000;

const squash = (t: string) => t.replace(/\s+/gu, " ").trim();

/** Datei je Zeile (Platz in der CSV). `unsure`: Zeilen, deren Datei unter gleichnamigen offen blieb. */
export function matchRowFiles(rows: readonly Row[], files: readonly RowFile[], names: readonly string[]): { files: Map<number, string>; unsure: number } {
  const out = new Map<number, string>();
  if (files.length === 0) return { files: out, unsure: 0 };
  const list = rows.map((r, at) => ({ ...r, at }));
  const openRows = new Set(list), openFiles = new Set(files);
  const take = (row: (typeof list)[number], f: RowFile) => { openRows.delete(row); openFiles.delete(f); out.set(row.at, f.path); };
  let unsure = 0;
  const same = (title: (r: (typeof list)[number]) => string, name: (f: RowFile) => string, among: (f: RowFile) => boolean) => {
    const byName = groupBy([...openFiles].filter(among), name);
    for (const [key, group] of groupBy(openRows, title)) unsure += pairGroup(group, byName.get(key) ?? [], names, take);
  };
  const headed = (f: RowFile) => exactTitle(f.heading ?? "") !== "" || exactTitle(f.name) === "";
  same((r) => exactTitle(r.title), (f) => exactTitle(f.heading ?? ""), headed);
  for (const [row, f] of uniquePairs(list, files.filter(headed), openRows, openFiles, (r) => r.title, (f) => f.heading ?? "")) take(row, f);
  // Nur ohne Überschrift zählt der Dateiname.
  const nameless = (f: RowFile) => !headed(f);
  same((r) => exactTitle(r.title), (f) => exactTitle(f.name), nameless);
  same((r) => exactTitle(markdownFileName(r.title)), (f) => exactTitle(f.name), nameless);
  return { files: out, unsure };
}

function pairGroup<R extends Row>(rows: readonly R[], files: readonly RowFile[], names: readonly string[], take: (row: R, f: RowFile) => void): number {
  if (files.length === 0) return 0;
  if (rows.length === 1 && files.length === 1) { take(rows[0]!, files[0]!); return 0; }
  const columns = names.map((n, i) => [n, i] as const).slice(1);
  const cell = (r: R, i: number) => trimSpaces(r.cells[i] ?? "");
  const openRows = new Set(rows), openFiles = new Set(files), lines = new Map(files.map((f) => [f, f.lines()]));
  const join = (row: R, f: RowFile) => { openRows.delete(row); openFiles.delete(f); take(row, f); };
  // Alle Werte gleich: ohne jede Zeile gegen jede Datei zu halten.
  const key = (value: (column: string, i: number) => string) => columns.map(([n, i]) => squash(value(n, i))).join("\u001f");
  const byValues = groupBy(files, (f) => key((n) => lines.get(f)!.get(n) ?? ""));
  for (const row of rows) { const f = byValues.get(key((_, i) => cell(row, i)))?.shift(); if (f) join(row, f); }
  if (openRows.size === 0 || openFiles.size === 0) return 0;
  // Sonst die meisten Übereinstimmungen zuerst. Ein mehrzeiliger Wert steht nicht in einer Zeile: dann muss die Datei ihn enthalten.
  const score = (row: R, f: RowFile) => columns.filter(([n, i]) => { const v = cell(row, i); return v !== "" && (lines.get(f)!.get(n) === v || (v.includes("\n") && squash(f.text()).includes(squash(v)))); }).length;
  let unsure = 0;
  const scores = openRows.size * openFiles.size > MAX_PAIRS ? [] : [...openRows].flatMap((row) => [...openFiles].map((f) => ({ row, f, n: score(row, f) }))).sort((a, b) => b.n - a.n);
  const top = new Map<R, number>();
  for (const { row, n } of scores) top.set(row, Math.max(top.get(row) ?? 0, n));
  const ties = new Map<R, number>();
  for (const { row, f, n } of scores) if (n === top.get(row) && openFiles.has(f)) ties.set(row, (ties.get(row) ?? 0) + 1);
  for (const { row, f, n } of scores) {
    if (!openRows.has(row) || !openFiles.has(f)) continue;
    if (n === top.get(row) && (ties.get(row) ?? 0) > 1) unsure += 1;
    join(row, f);
  }
  const rest = [...openFiles];
  for (const row of [...openRows]) { const f = rest.shift(); if (!f) break; unsure += 1; join(row, f); }
  return unsure;
}
