// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: Adressbuch als vCard lesen (.vcf, Versionen 2.1 bis 4.0 – der Export aus iCloud, Google
// Contacts, macOS „Kontakte“ und Outlook). Rein, ohne DOM. Gelesen wird, was Customers speichert: Name, erste
// Adresse, erste Nummer, Firma, Rolle, LinkedIn. Fotos, Anschriften und Geburtstage bleiben draußen.
import type { ImportContact } from "../worker/customers.js";
import { decodeText, type Parsed } from "./csv.js";

const unescape = (s: string) => s.replace(/\\([nN,;:\\])/g, (_, c: string) => (c === "n" || c === "N" ? " " : c)).trim();

/** Der Zeichensatz der Zeile; ohne Angabe oder unbekannt: UTF-8, und wenn es das nicht ist, wie Outlook es schreibt. */
function decoded(bytes: Uint8Array, charset: string | undefined): string {
  if (charset) try { return new TextDecoder(charset).decode(bytes); } catch { /* unbekannter Name */ }
  return decodeText(bytes);
}

function decodeQuotedPrintable(s: string, charset: string | undefined): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...new TextEncoder().encode(s[i]!));
  }
  return decoded(new Uint8Array(bytes), charset);
}

/** Zeilen entfalten (Fortsetzung beginnt mit Leerzeichen oder Tab; Quoted-Printable endet mit „=“). */
function unfold(text: string): string[] {
  const out: string[] = [];
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const prev = out[out.length - 1];
    if (prev !== undefined && /^[ \t]/.test(line)) out[out.length - 1] = prev + line.slice(1);
    else if (prev !== undefined && /QUOTED-PRINTABLE/i.test(prev.split(":", 1)[0] ?? "") && prev.endsWith("=")) out[out.length - 1] = prev.slice(0, -1) + line;
    else out.push(line);
  }
  return out;
}

export function contactsFromVCard(text: string): Parsed<ImportContact> {
  if (!/BEGIN:VCARD/i.test(text)) return { error: "This file has no contacts. Export a vCard (.vcf) from your address book." };
  const rows: ImportContact[] = [];
  let skipped = 0;
  let card: (ImportContact & { n?: string }) | undefined;
  for (const line of unfold(text)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon), params = head.toUpperCase().split(";");
    // „item1.EMAIL;type=INTERNET“ (Apple) → EMAIL
    const key = (params[0] ?? "").replace(/^[^.]*\./, "");
    let value = line.slice(colon + 1);
    if (params.some((p) => p.includes("QUOTED-PRINTABLE"))) value = decodeQuotedPrintable(value, params.find((p) => p.startsWith("CHARSET="))?.slice(8).replace(/"/g, ""));
    if (key === "BEGIN" && /^VCARD$/i.test(value.trim())) { card = {}; continue; }
    if (!card) continue;
    if ((key === "KIND" || key === "X-ADDRESSBOOKSERVER-KIND") && /^group$/i.test(value.trim())) { skipped++; card = undefined; continue; }
    if (key === "END") {
      const name = card.name || card.n || (!card.email && card.phone && card.phone.replace(/\D/g, "").length >= 6 ? card.phone : undefined);
      if (name || card.email) {
        const { n: _n, ...rest } = card;
        rows.push({ ...rest, ...(name ? { name } : {}) });
      } else skipped += 1;
      card = undefined;
      continue;
    }
    const c = card;
    const set = (k: "name" | "n" | "email" | "phone" | "company" | "title" | "linkedin", v: string, first = true) => { if (v && (!first || c[k] === undefined)) c[k] = v; };
    if (key === "FN") set("name", unescape(value));
    else if (key === "N") {
      const [family = "", given = "", middle = "", prefix = ""] = value.split(";").map(unescape);
      set("n", [prefix, given, middle, family].filter(Boolean).join(" "));
    } else if (key === "EMAIL") set("email", unescape(value).replace(/^mailto:/i, ""));
    else if (key === "TEL") set("phone", unescape(value).replace(/^tel:/i, ""));
    else if (key === "ORG") set("company", unescape(value.split(/(?<!\\);/)[0] ?? ""));
    else if (key === "TITLE") set("title", unescape(value));
    else if ((key === "URL" || key === "X-SOCIALPROFILE") && /^https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com(?:\/|$)/i.test(value)) set("linkedin", unescape(value));
  }
  if (!rows.length) return { error: "No contact in this file has a name or an email address." };
  return { rows, skipped };
}
