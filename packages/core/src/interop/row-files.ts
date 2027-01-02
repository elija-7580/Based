// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Markdown-Export: welche Zeilenseite gehört zu welcher Zeile der CSV-Datei (Abnahme F3, GitHub #622). Der Dateiname ist
// gekürzt und ohne manche Zeichen, die Überschrift in der Datei nennt den Titel genau. Die Regel dafür
// steht in `identity.ts`.
import { trimSpaces } from "./html.js";
import { markdownFileName } from "./markdown-export.js";
import { comparable, differs, identify } from "./identity.js";
import { exactTitle } from "./row-titles.js";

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

const squash = (t: string) => t.replace(/\s+/gu, " ").trim();

/**
 * Datei je Zeile (Platz in der CSV). `unsure`: Zeilen, neben denen eine gleichnamige Datei offen blieb. Die Datei wird dann
 * eine eigene Zeile.
 */
export function matchRowFiles(rows: readonly Row[], files: readonly RowFile[], names: readonly string[]): { files: Map<number, string>; unsure: number } {
  const out = new Map<number, string>();
  if (files.length === 0) return { files: out, unsure: 0 };
  const columns = names.map((n, i) => [n, i] as const).slice(1);
  const lines = new Map<RowFile, ReadonlyMap<string, string>>();
  const line = (f: RowFile, n: string) => { let l = lines.get(f); if (!l) lines.set(f, (l = f.lines())); return l.get(n) ?? ""; };
  const key = (value: (column: string, i: number) => string) => columns.map(([n, i]) => comparable(value(n, i))).join("\u001f");
  // Ein mehrzeiliger Wert steht nicht in einer Zeile: dann muss die Datei ihn enthalten.
  const contradicts = (r: Row, f: RowFile) => columns.some(([n, i]) => {
    const v = trimSpaces(r.cells[i] ?? "");
    return differs(v, line(f, n)) && !(v.includes("\n") && squash(f.text()).includes(squash(v)));
  });
  const headed = (f: RowFile) => exactTitle(f.heading ?? "") !== "" || exactTitle(f.name) === "";
  const match = (list: readonly (Row & { at: number })[], among: readonly RowFile[], title: (r: Row) => string) => identify(list, among, {
    idA: () => undefined, idB: () => undefined, titleA: title, titleB: (f) => (headed(f) ? f.heading ?? "" : f.name), contradicts,
    values: { a: (r) => key((_, i) => r.cells[i] ?? ""), b: (f) => key((n) => line(f, n)) },
    simplified: (_, f) => headed(f), sameExport: true,
  });
  const first = match(rows.map((r, at) => ({ ...r, at })), files, (r) => r.title);
  // Ohne Überschrift zählt der Dateiname, und der lässt manche Zeichen weg.
  const second = match([...first.openA], [...first.openB].filter((f) => !headed(f)), (r) => markdownFileName(r.title));
  for (const { a, b } of [...first.pairs, ...second.pairs]) out.set(a.at, b.path);
  const open = new Set([...first.openB].filter((f) => headed(f) || second.openB.has(f)).map((f) => exactTitle(headed(f) ? f.heading ?? "" : f.name)));
  return { files: out, unsure: [...second.openA].filter((r) => open.has(exactTitle(r.title)) || open.has(exactTitle(markdownFileName(r.title)))).length };
}
