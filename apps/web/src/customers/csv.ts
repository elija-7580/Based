// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: CSV lesen und schreiben – rein, ohne DOM. Firmen brauchen eine Spalte mit der Domain, Personen
// einen Namen oder eine Adresse. Spaltenköpfe ohne Rücksicht auf Groß- und Kleinschreibung.
import type { PipelineSummary, CompanyItem, ImportCompany, ImportContact, PersonItem } from "../worker/customers.js";
import { normalizeEmail, parseDomains } from "./domains.js";

/** Textdatei lesen: UTF-8 oder UTF-16 mit Kennung, sonst Windows-1252 (so speichert Excel „CSV“; als UTF-8 gelesen wäre „Jörg“ kaputt). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** CSV in Zeilen und Zellen; Trennzeichen Komma, Strichpunkt oder Tab (aus der Kopfzeile erkannt), Anführungszeichen nach RFC 4180. */
export function parseCSV(text: string, /** Zeile, in der ein Anführungszeichen aufgeht und nie zu. */ onOpen?: (line: number) => void): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const head = src.split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => head.split(ch).length - 1;
  const sep = count("\t") > count(",") && count("\t") >= count(";") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, line = 1, from = 1;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "\n" || (ch === "\r" && src[i + 1] !== "\n")) line++;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") { quoted = true; from = line; }
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") { i++; line++; }
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (quoted) onOpen?.(from);
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Explicit mapping is a whitelist. Unselected columns never reach the importer. */
export function mappedCSV(text: string, mapping: Record<string, string>): string {
  const rows = table(text);
  if ("error" in rows) throw new Error(rows.error);
  const fields = Object.entries(mapping).filter(([, index]) => index !== "");
  if (!fields.length) throw new Error("Choose at least one column.");
  if (new Set(fields.map(([, i]) => i)).size !== fields.length) throw new Error("Choose each column only once.");
  // Wie ein Export: das Ergebnis wird noch einmal eingelesen.
  return exportCSV(fields.map(([name]) => name), rows.slice(1).map(row => fields.map(([, index]) => row[Number(index)] ?? "")));
}

function columns(header: readonly string[], names: readonly string[]): number[] {
  const out: number[] = [];
  header.forEach((h, i) => { if (names.includes(h.trim().toLowerCase())) out.push(i); });
  return out;
}
const firstFilled = (row: readonly string[], cols: readonly number[]) => cols.map((i) => (row[i] ?? "").trim()).find((s) => s !== "");

export type Parsed<T> = { rows: T[]; skipped: number } | { error: string };

/** Ein offenes Anführungszeichen verschluckt den Rest der Datei: dann wird nichts eingelesen (E8-015). */
function table(text: string): string[][] | { error: string } {
  let open: number | undefined;
  const rows = parseCSV(text, (line) => { open = line; });
  if (open !== undefined) return { error: `Line ${open} has a quotation mark that is never closed. Fix that line, then import again.` };
  return rows.length ? rows.map((r) => r.map(textIn)) : { error: "This file is empty." };
}
const yes = (v: string | undefined) => v !== undefined && /^(yes|true|1|ja|x)$/i.test(v);
const LINKEDIN = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*linkedin\.com(?:\/|$)/i;
const timeOf = (v: string | undefined) => { const ms = v && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : NaN; return Number.isFinite(ms) ? { lastMs: ms } : {}; };

/** Firmen: Name aus „name“, „company“ oder „company name“; Domain aus „domain“, „domains“ oder „website“ (Pflicht). */
export function companiesFromCSV(text: string): Parsed<ImportCompany> {
  const all = table(text);
  if ("error" in all) return all;
  const [header = [], ...body] = all;
  const name = columns(header, ["name", "company", "company name"]);
  // Die Spalten des eigenen Exports (E8-017)
  const about = columns(header, ["description"]), archived = columns(header, ["archived"]), last = columns(header, ["last interaction"]);
  const domain = columns(header, ["domain", "domains", "website"]);
  if (!domain.length) return { error: "Add a Domain column with values like acme.com." };
  const rows: ImportCompany[] = [];
  let skipped = 0;
  for (const r of body) {
    const domains = parseDomains(domain.map((i) => r[i] ?? "").join(" "));
    if (!domains.length) { skipped += 1; continue; }
    const n = firstFilled(r, name);
    const text = firstFilled(r, about);
    rows.push({ domains, ...(n ? { name: n } : {}), ...(text ? { description: text } : {}), ...(yes(firstFilled(r, archived)) ? { archived: true } : {}), ...timeOf(firstFilled(r, last)) });
  }
  if (!rows.length) return { error: "No row has a domain like acme.com." };
  return { rows, skipped };
}

const PHONE_COLUMNS = ["phone", "phone number", "mobile", "mobile phone", "work phone", "telephone", "telefon", "mobil", "business phone", "home phone"];

/** Personen: „name“ (oder „first name“ + „last name“), „email“, Telefon aus den üblichen Spaltennamen; dazu „job title“ und „company“. */
export function contactsFromCSV(text: string): Parsed<ImportContact> {
  const all = table(text);
  if ("error" in all) return all;
  // „Connections.csv“ aus LinkedIns eigenem Export: über der Kopfzeile steht ein Absatz „Notes:“, die Adresse des Profils heißt „URL“.
  const head = /^notes:?$/i.test(all[0]?.[0]?.trim() ?? "") ? all.findIndex((r) => r[0]?.trim().toLowerCase() === "first name") : -1;
  const [header = [], ...body] = head > 0 ? all.slice(head) : all;
  const archived = columns(header, ["archived"]), contacted = columns(header, ["last contacted"]);
  const name = columns(header, ["name", "contact", "contact name", "full name"]);
  const first = columns(header, ["first name", "firstname", "given name", "vorname"]);
  const last = columns(header, ["last name", "lastname", "surname", "family name", "nachname"]);
  // Google Contacts numbers its value columns. Ignore type/label columns.
  const fields = header.map((h) => h.trim().toLowerCase().replace(/^(e-?mail|phone|website) \d+ - value$/, "$1")
    .replace(/^organization \d+ - (title|name)$/, "organization $1"));
  const email = columns(fields, ["email", "email address", "e-mail", "e-mail address", "e-mail-adresse"]);
  const phone = columns(fields, PHONE_COLUMNS);
  const external = columns(fields, ["external id"]);
  const links = columns(fields, ["linkedin", "linkedin url", "website", "url"]);
  const title = columns(fields, ["organization title", "job title", "title", "role", "position"]);
  const org = columns(fields, ["company", "company name", "organization", "organisation", "organization name", "firma"]);
  if (!name.length && !first.length && !last.length && !email.length && !phone.length) return { error: "Add a Name or an Email column." };
  const rows: ImportContact[] = [];
  let skipped = 0;
  for (const r of body) {
    let n = firstFilled(r, name) ?? [firstFilled(r, first), firstFilled(r, last)].filter(Boolean).join(" ");
    // Mehrere Werte in einer Zelle: mit Strichpunkt oder „ ::: “ (Google Contacts) getrennt, der erste zählt.
    const e = firstFilled(r, email)?.split(/;|,| ::: /)[0]?.trim();
    if (e && !normalizeEmail(e)) { skipped++; continue; }
    const externalID = firstFilled(r, external);
    const p = firstFilled(r, phone)?.split(/;| ::: /)[0]?.trim();
    if (!n && !e) {
      if (!p || p.replace(/\D/g, "").length < 6) { skipped += 1; continue; }
      n = p;
    }
    const linkedin = links.map((i) => r[i]?.trim()).find((v) => v && LINKEDIN.test(v));
    const t = firstFilled(r, title), o = firstFilled(r, org);
    rows.push({ ...(externalID ? { externalID } : {}), ...(n ? { name: n } : {}), ...(e ? { email: e } : {}), ...(p ? { phone: p } : {}), ...(t ? { title: t } : {}), ...(o ? { company: o } : {}), ...(linkedin ? { linkedin } : {}),
      ...(yes(firstFilled(r, archived)) ? { archived: true } : {}), ...timeOf(firstFilled(r, contacted)) });
  }
  if (!rows.length) return { error: "No row has a name or an email address." };
  return { rows, skipped };
}

const cellOut = (s: string) => (/[",;\t\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

export function toCSV(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((r) => r.map(cellOut).join(",")).join("\r\n") + "\r\n";
}

/** „+43 (660) 123-45“ oder „-5“: nur Ziffern und Trennzeichen, bleibt für andere Programme eine Nummer. */
const PLAIN_NUMBER = /^\s*(?:\+[\d\s()./-]+|[+-][\d.,]+)$/;
/** Formelzeichen am Anfang, auch hinter Leerraum, Anführungszeichen oder einem `'`; die breiten Formen liest Excel in japanischer Einstellung genauso. */
const FORMULA_START = /^([\s"']*)(?=[=+@＝＋－＠-])/;
const GUARDED_START = /^([\s"']*)'(?=[=+@＝＋－＠-])/;
/** Jeden Teil für sich: Excel trennt je nach Ländereinstellung auch an Strichpunkt, Tab und Zeilenumbruch in der Zelle. */
const eachPart = (s: string, change: (part: string) => string) => s.split(/([;\t\r\n])/).map(change).join("");
/** Text für eine Tabelle: was Excel als Formel läse, bekommt ein `'` davor; `textIn` nimmt es beim Import wieder weg.
 *  In der ersten Spalte auch Nummern: wo nur der Strichpunkt trennt, gehört die nächste Zelle mit zur ersten. */
const textOut = (s: string, column: number) => eachPart(s, (part) => (column > 0 && PLAIN_NUMBER.test(part) ? part : part.replace(FORMULA_START, "$1'")));
const textIn = (s: string) => eachPart(s, (part) => part.replace(GUARDED_START, "$1"));
/** Export für andere Programme, jede Zelle als Text. */
const exportCSV = (header: readonly string[], rows: readonly (readonly string[])[]): string => toCSV(header, rows.map((r) => r.map(textOut)));

/** Use the same totals the user can see, with one line per currency. */
export function salesCSV(items: readonly PipelineSummary[]) {
  return exportCSV(["Pipeline", "Currency", "Open deals", "Open value", "Forecast", "Won deals", "Won value", "Lost deals", "Overdue steps"],
    items.map(p => [p.name, p.currency ?? "", ...[p.open.count, p.open.amount, p.open.weighted, p.won.count, p.won.amount, p.lost.count, p.overdue].map(String)]));
}

/** Describe conflicts without exposing details of an existing private contact. */
export function contactConflicts(rows: readonly ImportContact[], existing: readonly PersonItem[]) {
  const known = new Map<string, string | undefined>();
  const emails = new Set<string>();
  for (const p of existing) {
    if (p.email) emails.add(p.email.toLowerCase());
    if (p.externalID) known.set(p.externalID, known.has(p.externalID) ? undefined : p.email?.toLowerCase());
  }
  const occurrences = new Map<string, number>();
  for (const r of rows.slice(0, 10_000)) if (r.externalID) occurrences.set(r.externalID, (occurrences.get(r.externalID) ?? 0) + 1);
  return rows.slice(0, 10_000).flatMap((r, i) => {
    const email = normalizeEmail(r.email ?? "");
    if (r.externalID && occurrences.get(r.externalID)! > 1) return [`Record ${i + 1}: repeated external ID`];
    if (r.externalID && known.has(r.externalID)) return !email || known.get(r.externalID) !== email ? [`Record ${i + 1}: external ID and email do not match`] : [];
    if (email && emails.has(email)) return [`Record ${i + 1}: duplicate email`];
    if (email) emails.add(email);
    return [];
  });
}

const iso = (ms: number | undefined) => (ms === undefined ? "" : new Date(ms).toISOString());

export const companiesCSV = (items: readonly CompanyItem[]): string =>
  exportCSV(["Company", "Domains", "Last interaction", "Description", "Archived"], items.map((c) => [c.name, c.domains.join("; "), iso(c.lastMs), c.description ?? "", c.archived ? "yes" : ""]));

export const peopleCSV = (items: readonly PersonItem[]): string => {
  const withID = items.some(p => p.externalID);
  return exportCSV(["Name", "Email", "Phone", "Company", "LinkedIn", "Last contacted", "Archived", "Job title", ...(withID ? ["External ID"] : [])], items.map((p) => [p.name, p.email ?? "", p.phone ?? "", p.companyName ?? "", p.linkedin ?? "", iso(p.lastMs), p.archived ? "yes" : "", p.title ?? "", ...(withID ? [p.externalID ?? ""] : [])]));
};

export const dealHeaders = ["External ID", "Deal", "Customer", "Stage", "Amount", "Owner", "Currency", "Outcome"];

export function dealsFromCSV(text: string) {
  const all = table(text);
  if ("error" in all) throw new Error(all.error);
  const [header = [], ...body] = all;
  const indexes = dealHeaders.map(name => columns(header, [name.toLowerCase()]));
  if (indexes.some((cols, i) => cols.length > 1 || (i < 4 && !cols.length))) throw new Error("Map External ID, Deal, Customer and Stage once each.");
  return body.map(row => {
    const [externalID = "", title = "", customer = "", stage = "", amount = "", owner = "", currency = "", outcome = ""] =
      indexes.map(cols => firstFilled(row, cols));
    return { externalID, title, customer, stage, amount, owner, currency, outcome };
  });
}

export function dealsCSV(rows: readonly import("../worker/customers.js").TransferDeal[]) {
  return exportCSV(dealHeaders, rows.map(r => [r.externalID, r.title, r.customer, r.stage, r.amount, r.owner, r.currency, r.outcome ?? ""]));
}
