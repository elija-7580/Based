// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Swift `CharacterSet.whitespacesAndNewlines` (Zs, Tab, Zeilenumbrüche). */
const WS = /[\p{Zs}\t\n\v\f\r\u0085\u2028\u2029]/u;
/** Swift `CharacterSet.newlines`. */
const NL = /[\n\v\f\r\u0085\u2028\u2029]/u;

function trimSet(s: string, set: RegExp): string {
  const cps = Array.from(s);
  let a = 0, b = cps.length;
  while (a < b && set.test(cps[a]!)) a++;
  while (b > a && set.test(cps[b - 1]!)) b--;
  return cps.slice(a, b).join("");
}
/** Swift `trimmingCharacters(in: .whitespacesAndNewlines)`. */
export const trimWS = (s: string) => trimSet(s, WS);
/** Swift `trimmingCharacters(in: .newlines)`. */
export const trimNewlines = (s: string) => trimSet(s, NL);
/** Swift `trimmingCharacters(in: .whitespaces)` (ohne Zeilenumbrüche). */
export const trimSpaces = (s: string) => trimSet(s, /[\p{Zs}\t]/u);
export const isBlank = (s: string) => trimWS(s).length === 0;
