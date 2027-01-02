// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Markdown-Export: welche Zeilenseite gehört zu welcher Zeile der CSV-Datei (Abnahme F3, GitHub #622). Der Dateiname ist
// gekürzt und ohne manche Zeichen, die Überschrift in der Datei nennt den Titel genau. Die Regel dafür
// steht in `identity.ts`.
import { markdownFileName } from "./markdown-export.js";
import { identify } from "./identity.js";
import { exactTitle, hasMention, sameHeading } from "./row-titles.js";
import { comparedKind, differs, written, type Place } from "./same-value.js";

/**
 * Heißt die Datei „Titel <id>_all.csv“? Nur sie nennt jede Zeile. Genau so geschrieben: „…_All.csv“ und „…_Not_all.csv“ sind
 * Ansichten mit diesem Namen, und ihr Filter kann Zeilen verbergen.
 */
export const listsEveryRow = (path: string): boolean => /[0-9a-fA-F]{32}_all\.csv$/.test(path);

export interface RowFile {
  path: string;
  /** Titel aus dem Dateinamen. */
  name: string;
  /** Überschrift der Datei. */
  heading: string | undefined;
  /** Eigenschaftszeilen am Anfang der Datei. */
  lines: () => ReadonlyMap<string, string>;
  text: () => string;
  /** Ordner der Datei: dort beginnen ihre Pfade. */
  place: Place;
}
interface Row { title: string; cells: readonly string[] }

/** Die CSV-Datei: Spalten mit ihrem Typ, ihr Ordner, und ob sie jede Zeile der Datenbank nennt. */
export interface RowTable { names: readonly string[]; kinds: readonly (string | undefined)[]; place: Place; complete: boolean }

/**
 * Datei je Zeile (Platz in der CSV). `unsure`: Zeilen, neben denen eine gleichnamige Datei offen blieb. Die Datei wird dann
 * eine eigene Zeile.
 */
export function matchRowFiles(rows: readonly Row[], files: readonly RowFile[], table: RowTable): { files: Map<number, string>; unsure: number } {
  const out = new Map<number, string>();
  if (files.length === 0) return { files: out, unsure: 0 };
  const columns = table.names.map((n, i) => [n, i] as const).slice(1), kinds = table.kinds.map((k, i) => comparedKind(k, rows.map((r) => r.cells[i] ?? "")));
  const lines = new Map<RowFile, ReadonlyMap<string, string>>(), cells = new Map<Row, string[]>(), texts = new Map<RowFile, string>();
  const line = (f: RowFile, n: string) => { let l = lines.get(f); if (!l) lines.set(f, (l = new Map([...f.lines()].map(([k, v]) => [k, written(v, f.place)])))); return l.get(n) ?? ""; };
  const cell = (r: Row, i: number) => { let c = cells.get(r); if (!c) cells.set(r, (c = r.cells.map((v) => written(v, table.place)))); return c[i] ?? ""; };
  const whole = (f: RowFile) => { let t = texts.get(f); if (t === undefined) texts.set(f, (t = written(f.text()))); return t; };
  // Von einem mehrzeiligen Wert nennt die Eigenschaftszeile nur den Anfang: dann muss die Datei ihn ganz enthalten.
  const contradicts = (r: Row, f: RowFile) => columns.some(([n, i]) => { const v = cell(r, i); return differs(v, line(f, n), kinds[i]) && !(v.includes("\n") && whole(f).includes(`${n}: ${v}`)); });
  const headed = (f: RowFile) => exactTitle(f.heading ?? "") !== "" || exactTitle(f.name) === "";
  const match = (list: readonly (Row & { at: number })[], among: readonly RowFile[], title: (r: Row) => string) => identify(list, among, {
    idA: () => undefined, idB: () => undefined, titleA: title, titleB: (f) => (headed(f) ? f.heading ?? "" : f.name), contradicts,
    values: { a: (r) => columns.map(([, i]) => cell(r, i)).join("\u001f"), b: (f) => columns.map(([n]) => line(f, n)).join("\u001f") },
    simplified: (r, f) => headed(f) && sameHeading(title(r), f.heading ?? "", hasMention(r.cells[0] ?? "")), sameExport: table.complete,
  });
  const first = match(rows.map((r, at) => ({ ...r, at })), files, (r) => r.title);
  // Ohne Überschrift zählt der Dateiname, und der lässt manche Zeichen weg.
  const second = match([...first.openA], [...first.openB].filter((f) => !headed(f)), (r) => markdownFileName(r.title));
  for (const { a, b } of [...first.pairs, ...second.pairs]) out.set(a.at, b.path);
  const open = new Set([...first.openB].filter((f) => headed(f) || second.openB.has(f)).map((f) => exactTitle(headed(f) ? f.heading ?? "" : f.name)));
  return { files: out, unsure: [...second.openA].filter((r) => open.has(exactTitle(r.title)) || open.has(exactTitle(markdownFileName(r.title)))).length };
}
