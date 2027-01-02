// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sagen zwei Dateien eines Exports denselben Wert (GitHub #622)? Zuerst muss er genau gleich sein. Eine andere Schreibweise
// zählt nur, wenn beide Seiten nach dem Typ der Spalte denselben Wert ergeben. Weggelassen wird nie etwas: „1,5“ ist nicht
// „15“, „@Ada“ nicht „Ada“. Ziele von Links werden gelesen statt gestrichen.
import { canonicalStringify } from "../json.js";
import { parseDate, plainDecimal } from "../query/value.js";
import { dirname, joinPath } from "./files.js";
import { fileTokens } from "./notion-markdown-layout.js";

/** Liegt unter diesem Pfad eine Datei im Export? */
export interface Place { dir: string; isFile: (path: string) => boolean }

const PAGE_LINK = / ?\((?:[^\s]*?%20|https:\/\/(?:www\.|app\.)?notion\.(?:so|com)\/(?:[^\s()]*[-/])?)([0-9a-f]{32})(?:\.(?:md|html)|\?[^\s()]*)?\)/gi;
/** Liegt die Datei im selben Ordner, steht nur ihr Name da („plan.pdf“). */
const FILE_NAME = /\.[a-z0-9]{1,8}$/i;
const MARKDOWN_LINK = /\[([^[\]\n]*)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/g;

/**
 * Ein Wert, unabhängig davon, in welchem Ordner seine Datei liegt: Links auf Seiten stehen mit deren Notion-ID, Dateien mit
 * ihrem Ort im Export, „[Name](Adresse)“ wie in der CSV als „Name (Adresse)“.
 */
export function written(value: string, place?: Place): string {
  const t = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (place && (t.includes("/") || FILE_NAME.test(t))) {
    // Manche CSV nennt ihre Dateien vom Ordner darüber aus.
    for (const dir of place.dir === "" ? [""] : [place.dir, dirname(place.dir)]) {
      const files = fileTokens(t, (path) => place.isFile(joinPath(dir, path))), at = files?.map((f) => (f.path === undefined ? undefined : joinPath(dir, f.path)));
      if (files && at!.some((p) => p !== undefined) && at!.every((p) => p === undefined || place.isFile(p))) return files.map((f, i) => at![i] ?? `${f.name ?? ""} (${f.url!})`).join(", ");
    }
  }
  if (!t.includes("(")) return t;
  return t.replace(MARKDOWN_LINK, (_all, name: string, to: string) => (name === to ? to : `${name} (${to})`)).replace(PAGE_LINK, (_all, id: string) => ` (${id.toLowerCase()})`).trim();
}

/** Zahl mit ihrer Einheit. Ein Komma trennt nur volle Tausendergruppen. */
function numberIn(t: string): string | undefined {
  const m = /^(-?)([^\d\s.,-]{0,3})\s?(-?)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e([-+]?\d+))?\s?([^\d\s.,-]{0,3})$/iu.exec(t);
  if (!m || (m[1] !== "" && m[3] !== "")) return undefined;
  const n = Number(`${m[1]!}${m[3]!}${m[4]!.replaceAll(",", "")}${m[5] === undefined ? "" : "e" + m[5]}`);
  return Number.isFinite(n) ? `${n} ${m[2]!.trim()}${m[6]!}` : undefined;
}

const ZONE = /\s*\(((?:GMT|UTC)[^()]*|[A-Z]{2,5})\)/g;
/** Datum, und die Zeitzone, wenn sie dabeisteht. */
function dateIn(t: string): { date: string; zone: string } | undefined {
  const zone = [...t.matchAll(ZONE)].map((m) => m[1]).join(" "), d = parseDate(t.replace(ZONE, "").replace(/^@/, ""));
  return d && { date: canonicalStringify(d), zone };
}

const CHECKED: ReadonlyMap<string, boolean> = new Map([["yes", true], ["true", true], ["no", false], ["false", false]]);
const LISTS: ReadonlySet<string> = new Set(["multiSelect", "files", "relation", "person"]);
const RELATION = /^(?:[^\n]*? \([0-9a-f]{32}\)(?:, |$))+$/;
/** Dateien einer Zelle nach ihrer Adresse: die CSV und die Seite geben derselben Datei verschiedene Namen. */
const FILE_LINK = /(?:^|, )[^\n]*?\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)(?=, |$)/g;
const addresses = (t: string) => parts(t.replace(FILE_LINK, (all, url: string) => `${all.startsWith(", ") ? ", " : ""}${url}`));
const parts = (t: string) => t.split(/,\s*/).filter((x) => x !== "").sort().join("\u001f");
const targets = (t: string) => (t.match(/ \([0-9a-f]{32}\)(?=, |$)/g) ?? []).sort().join();

const NUMBERED = /^(\p{L}[\p{L}\p{N}_]*-)\d+$/u;
/** Typ einer Spalte für den Vergleich: lauter verschiedene Nummern mit demselben Kürzel sind eine, auch wenn der Import sie als Text führt. */
export function comparedKind(kind: string | undefined, column: readonly string[]): string | undefined {
  const filled = column.map((v) => v.trim()).filter((v) => v !== ""), prefixes = new Set(filled.map((v) => NUMBERED.exec(v)?.[1]));
  return filled.length > 0 && prefixes.size === 1 && !prefixes.has(undefined) && new Set(filled).size === filled.length ? "uniqueID" : kind;
}

/** Der Wert eines Texts, wenn er nach `kind` einer ist: gleiche Schlüssel heißen gleicher Wert. */
export function valueKey(text: string, kind: string): string | undefined {
  const t = written(text);
  if (kind === "number") return numberIn(plainDecimal(t));
  if (kind === "multiSelect") return parts(t);
  if (kind === "checkbox") return CHECKED.get(t.toLowerCase())?.toString();
  if (kind !== "date") return undefined;
  const d = dateIn(t);
  return d && `${d.date} ${d.zone}`;
}

/** Derselbe Wert? Beide Seiten wie von `written`; `kind`: Typ der Spalte in Based, soweit bekannt. */
export function sameValue(a: string, b: string, kind?: string): boolean {
  if (a === b) return true;
  // Jede Datei nennt die Seiten einer Beziehung in ihrer Reihenfolge; welche es sind, sagen die Notion-IDs.
  if (RELATION.test(a) && RELATION.test(b)) return targets(a) === targets(b);
  switch (kind) {
    case "number": { const x = numberIn(a); return x !== undefined && x === numberIn(b); }
    case "date": { const x = dateIn(a), y = dateIn(b); return x !== undefined && y !== undefined && x.date === y.date && (x.zone === "" || y.zone === "" || x.zone === y.zone); }
    case "checkbox": { const x = CHECKED.get(a.toLowerCase()); return x !== undefined && x === CHECKED.get(b.toLowerCase()); }
    // In der CSV steht die Nummer mit ihrem Kürzel („JOB-91“), auf einer von Based geschriebenen Seite ohne.
    case "uniqueID": return [[a, b], [b, a]].some(([long, short]) => /^\d+$/.test(short!) && NUMBERED.test(long!) && long!.endsWith("-" + short!));
    case "files": return addresses(a) === addresses(b);
    default: return kind !== undefined && LISTS.has(kind) && parts(a) === parts(b);
  }
}

/** Widersprechen sich zwei Angaben? Eine fehlende widerspricht nichts. */
export const differs = (a: string, b: string, kind?: string): boolean => a !== "" && b !== "" && !sameValue(a, b, kind);

