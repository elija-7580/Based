// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Vorschlag für den Namen eines Scans, z. B. „2026-12-15 Papierwerk Rechnung 7319.pdf“ (Issue #1026). Es zählt nur, was
// eindeutig im Text steht. Ist etwas unklar, fehlt es im Namen; es wird nichts geraten und kein Modell gefragt.

const DAY = 86_400_000;
const MAX_LENGTH = 100;
/** Ein Beleg kann auch die Nummer eines anderen nennen. Dann gilt die Art, die weiter oben steht. */
const KINDS = [/Rechnung|Invoice/, /Quittung|Receipt/, /Lieferschein|Lieferung|Delivery note/];
/** Die Nummer in derselben Zeile. Ein Betrag oder ein Tag ist keine. */
const NUMBER = /(?:[^\S\n]*(?:-?[^\S\n]*(?:Nr|Nummer|No|Number)(?!\p{L})\.?|#|:))*[^\S\n]*(?!\d{4}-\d{2}-\d{2})((?=[\p{L}\d/-]*\d)[\p{L}\d][\p{L}\d/-]{1,23})(?![\p{L}\d]|[.,]\d)/u;
/** Tage, die nicht der des Belegs sind. */
const OTHER_DAY = /liefer|deliver|fällig|\bdue\b|zahlbar|druck|print|geb(?:oren|urt)|birth/i;
const NO_SENDER = /rechnung|invoice|quittung|receipt|liefer|delivery|datum|date|kunde|customer|seite|page|betrag|total|summe|hallo|hello|dear|sehr geehrte|kopie|copy/i;

const two = (n: number) => String(n).padStart(2, "0");
const iso = (date: Date) => [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
const only = (found: readonly string[]) => { const set = [...new Set(found)]; return set.length === 1 ? set[0] : undefined; };

/** Ein Tag, den es gibt und der nicht nach der Aufnahme liegt. */
function day(year: number, month: number, date: number, captured: Date): string | undefined {
  const made = new Date(Date.UTC(year, month - 1, date));
  if (year < 1990 || made.getUTCMonth() !== month - 1 || made.getUTCDate() !== date || made.getTime() > captured.getTime() + DAY) return undefined;
  return [year, two(month), two(date)].join("-");
}

/** Alle Tage im Text. „03/04/2026“ heißt nicht überall dasselbe und zählt deshalb nicht. */
function days(text: string, captured: Date): string[] {
  const german = [...text.matchAll(/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\d)/g)].map((m) => day(Number(m[3]), Number(m[2]), Number(m[1]), captured));
  const written = [...text.matchAll(/(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g)].map((m) => day(Number(m[1]), Number(m[2]), Number(m[3]), captured));
  return [...german, ...written].filter((found) => found !== undefined);
}

function dated(text: string, captured: Date): string | undefined {
  const lines = text.split("\n").filter((line) => !OTHER_DAY.test(line));
  const labelled = lines.filter((line) => /datum|\bdate\b/i.test(line)).flatMap((line) => days(line, captured));
  return only(labelled.length ? labelled : days(lines.join("\n"), captured));
}

/** „Rechnung 7319“: die Art mit ihrer Nummer, wenn im ganzen Dokument nur eine davon vorkommt. */
function titled(text: string): string | undefined {
  for (const kind of KINDS) {
    const found = [...text.matchAll(new RegExp("(?<!\\p{L})(" + kind.source + ")" + NUMBER.source, "giu"))]
      .map((m) => m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase() + " " + m[2]!);
    if (found.length) return only(found);
  }
  return undefined;
}

/** Der Name ganz oben im Briefkopf: eine kurze Zeile nur aus Wörtern. */
function sender(text: string): string | undefined {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length <= 40 && line.split(/\s+/).length <= 3 && /^\p{Lu}[\p{L}&. -]+$/u.test(line) && !NO_SENDER.test(line) ? line : undefined;
}

/** Was als Dateiname taugt, immer mit „.pdf“ am Ende. `undefined`: Es blieb nichts übrig. */
export function pdfName(typed: string): string | undefined {
  const clean = typed.normalize("NFC").replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").replace(/\p{Cc}/gu, " ").replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ").trim().replace(/(\.pdf)+$/i, "").replace(/^[. ]+|[. ]+$/g, "");
  const short = [...clean].slice(0, MAX_LENGTH).join("").trim();
  return short ? short + ".pdf" : undefined;
}

/** Ohne sicheren Inhalt heißt ein Scan nach dem Tag der Aufnahme. */
export const neutralName = (captured: Date): string => iso(captured) + " Scan.pdf";

export function scanName(pages: readonly string[], captured: Date): string {
  const text = pages.join("\n"), title = titled(text);
  if (!title) return neutralName(captured);
  return pdfName([dated(text, captured) ?? iso(captured), sender(pages[0] ?? ""), title].filter(Boolean).join(" ")) ?? neutralName(captured);
}
