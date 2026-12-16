// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte-Abgleich mit dem Handy (Elijá, 14.12.2026: „sync zwischen meiner Kontakte-App am Handy usw. und Based“):
// die Felder einer vCard lesen, die Based auch hat, und eine bestehende Karte gezielt ändern. Alles andere auf der
// Karte (Fotos, Anschriften, Geburtstage, weitere Nummern, Notizen, Apple-Gruppen-Präfixe wie `item1.`) bleibt Zeile
// für Zeile, wie es war – Based kennt nur fünf Felder und darf den Rest auf dem Handy nicht verlieren.
// Rein, ohne Netz und ohne Store. Nach RFC 2426/6350 gebaut, kein fremder Code.

/** Was Based und die Kontakte-App gemeinsam haben. Leer = "". */
import type { PersonItem } from "./customers.js";

export interface ContactFields {
  name: string;
  phone: string;
  email: string;
  company: string;
  title: string;
}

export const CONTACT_FIELDS = ["name", "phone", "email", "company", "title"] as const satisfies readonly (keyof ContactFields)[];

export const emptyFields = (): ContactFields => ({ name: "", phone: "", email: "", company: "", title: "" });

interface Line {
  /** Wie in der Datei, mit Faltungen und ohne Zeilenende. */
  raw: string;
  /** Entfaltet. */
  text: string;
  /** Eigenschaft in Großbuchstaben, ohne Gruppe („TEL“). */
  name: string;
  /** Parameter in Großbuchstaben („;TYPE=CELL;TYPE=PREF“). */
  params: string;
  value: string;
}

function lines(vcard: string): Line[] {
  const out: Line[] = [];
  for (const piece of vcard.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const prev = out[out.length - 1];
    if (prev && /^[ \t]/.test(piece)) { prev.raw += "\r\n" + piece; prev.text += piece.slice(1); continue; }
    if (!piece && !prev) continue;
    out.push({ raw: piece, text: piece, name: "", params: "", value: "" });
  }
  for (const l of out) {
    const m = /^(?:[A-Za-z0-9-]+\.)?([A-Za-z0-9-]+)((?:;[^:]*)?):([\s\S]*)$/.exec(l.text);
    if (m) { l.name = m[1]!.toUpperCase(); l.params = m[2]!.toUpperCase(); l.value = m[3]!; }
  }
  return out.filter((l) => l.raw !== "");
}

const unescape = (s: string) => s.replace(/\\([nN,;:\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r\n?|\n/g, "\\n").replace(/([,;])/g, "\\$1");
/** Komponenten eines strukturierten Werts (N, ORG) an unmaskierten „;“ trennen. */
const components = (v: string) => v.split(/(?<!\\);/);

/** Auf 75 Bytes falten (RFC 6350 3.2), ohne UTF-8-Zeichen zu zerschneiden. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const isMobile = (params: string) => /(CELL|IPHONE|MOBILE)/.test(params);
const isPref = (params: string) => /PREF/.test(params);

/** Die Nummer, die Based zeigt: Handy vor bevorzugt vor der ersten. */
const phoneLine = (ls: Line[]) => { const tel = ls.filter((l) => l.name === "TEL"); return tel.find((l) => isMobile(l.params)) ?? tel.find((l) => isPref(l.params)) ?? tel[0]; };
const emailLine = (ls: Line[]) => { const mail = ls.filter((l) => l.name === "EMAIL"); return mail.find((l) => isPref(l.params)) ?? mail[0]; };
const telValue = (v: string) => unescape(v).replace(/^tel:/i, "").trim();
const mailValue = (v: string) => unescape(v).replace(/^mailto:/i, "").trim().toLowerCase();

/** Gruppen-Karten (Apple: X-ADDRESSBOOKSERVER-KIND:group, vCard 4: KIND:group) sind keine Personen. */
export function isGroupCard(vcard: string): boolean {
  return lines(vcard).some((l) => (l.name === "X-ADDRESSBOOKSERVER-KIND" || l.name === "KIND") && /^group$/i.test(l.value.trim()));
}

export function uidOfCard(vcard: string): string | undefined {
  return lines(vcard).find((l) => l.name === "UID")?.value.trim() || undefined;
}

/** Name aus N (Vorname Nachname), sonst FN. */
function nameOf(ls: Line[]): string {
  const fn = ls.find((l) => l.name === "FN");
  const fnText = fn ? unescape(fn.value).trim() : "";
  const n = ls.find((l) => l.name === "N");
  if (n) {
    const [last = "", first = "", middle = "", prefix = "", suffix = ""] = components(n.value).map((c) => unescape(c).trim());
    const built = [prefix, first, middle, last, suffix].filter(Boolean).join(" ");
    if (built) return fnText && fnText.replace(/\s+/g, " ") === built ? fnText : built;
  }
  return fnText;
}

export function cardFields(vcard: string): ContactFields {
  const ls = lines(vcard);
  const org = ls.find((l) => l.name === "ORG");
  const company = org ? unescape(components(org.value)[0] ?? "").trim() : "";
  const tel = phoneLine(ls), mail = emailLine(ls), title = ls.find((l) => l.name === "TITLE");
  let name = nameOf(ls);
  // Firmenkarten (nur ORG) heißen wie die Firma.
  if (!name) name = company;
  return {
    name: name.replace(/\s+/g, " "),
    phone: tel ? telValue(tel.value) : "",
    email: mail ? mailValue(mail.value) : "",
    company,
    title: title ? unescape(title.value).trim() : "",
  };
}

/** „Anna Maria Berger“ → N: Berger;Anna Maria;;; */
function nValue(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return `${escape(parts[0] ?? "")};;;;`;
  return `${escape(parts[parts.length - 1]!)};${escape(parts.slice(0, -1).join(" "))};;;`;
}

const set = (l: Line, prefix: string, value: string) => { l.raw = fold(prefix + value); };
/** Gruppe und Parameter einer Zeile behalten, nur den Wert tauschen. */
const prefixOf = (l: Line) => l.text.slice(0, l.text.length - l.value.length);

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

/** Portable card. Include public contact fields only, never page notes, account credentials or relationship data. */
export function personVCard(p: PersonItem): string {
  const card = newCard(p.id, { name: p.name, email: p.email ?? "", phone: p.phone ?? "",
    company: p.companyName ?? "", title: p.title ?? "" });
  if (!p.linkedin || !/^https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com(?:\/|$)/i.test(p.linkedin)) return card;
  return card.slice(0, -"END:VCARD\r\n".length) + fold("URL:" + oneLine(p.linkedin)) + "\r\nEND:VCARD\r\n";
}

/** Neue Karte für eine Person aus Based. */
export function newCard(uid: string, f: ContactFields): string {
  f = { ...f, phone: oneLine(f.phone), email: oneLine(f.email) };
  const name = f.name.trim() || f.email || f.phone || "Unnamed";
  const out = ["BEGIN:VCARD", "VERSION:3.0", "PRODID:-//Based//Based Contacts//EN", fold(`UID:${oneLine(uid)}`), fold(`N:${nValue(name)}`), fold(`FN:${escape(name)}`)];
  if (f.phone) out.push(fold(`TEL;TYPE=CELL:${f.phone}`));
  if (f.email) out.push(fold(`EMAIL;TYPE=INTERNET:${f.email}`));
  if (f.company) out.push(fold(`ORG:${escape(f.company)};`));
  if (f.title) out.push(fold(`TITLE:${escape(f.title)}`));
  out.push("END:VCARD");
  return out.join("\r\n") + "\r\n";
}

/**
 * Eine bestehende Karte auf `f` bringen: nur die Zeilen der fünf Felder ändern sich, und nur, wo der Wert anders ist.
 * Leere Felder löschen nur die Zeile, die Based zeigt (weitere Nummern und Adressen bleiben).
 */
export function patchCard(vcard: string, f: ContactFields): string {
  f = { ...f, phone: oneLine(f.phone), email: oneLine(f.email) };
  const ls = lines(vcard);
  const now = cardFields(vcard);
  if (CONTACT_FIELDS.every((k) => now[k] === f[k])) return vcard;
  const end = () => { const i = ls.findIndex((l) => l.name === "END"); return i < 0 ? ls.length : i; };
  const add = (text: string) => ls.splice(end(), 0, { raw: fold(text), text, name: "", params: "", value: "" });
  const drop = (l: Line) => ls.splice(ls.indexOf(l), 1);

  if (now.name !== f.name) {
    const name = f.name.trim() || f.email || f.phone || "Unnamed";
    const n = ls.find((l) => l.name === "N"), fn = ls.find((l) => l.name === "FN");
    if (n) set(n, prefixOf(n), nValue(name)); else add(`N:${nValue(name)}`);
    if (fn) set(fn, prefixOf(fn), escape(name)); else add(`FN:${escape(name)}`);
  }
  if (now.phone !== f.phone) {
    const tel = phoneLine(ls);
    if (tel && f.phone) set(tel, prefixOf(tel), /^tel:/i.test(tel.value) ? `tel:${f.phone}` : f.phone);
    else if (tel) drop(tel);
    else if (f.phone) add(`TEL;TYPE=CELL:${f.phone}`);
  }
  if (now.email !== f.email) {
    const mail = emailLine(ls);
    if (mail && f.email) set(mail, prefixOf(mail), f.email);
    else if (mail) drop(mail);
    else if (f.email) add(`EMAIL;TYPE=INTERNET:${f.email}`);
  }
  if (now.company !== f.company) {
    const org = ls.find((l) => l.name === "ORG");
    const rest = org ? components(org.value).slice(1) : [];
    if (org && (f.company || rest.some(Boolean))) set(org, prefixOf(org), [escape(f.company), ...rest].join(";"));
    else if (org) drop(org);
    else if (f.company) add(`ORG:${escape(f.company)};`);
  }
  if (now.title !== f.title) {
    const title = ls.find((l) => l.name === "TITLE");
    if (title && f.title) set(title, prefixOf(title), escape(f.title));
    else if (title) drop(title);
    else if (f.title) add(`TITLE:${escape(f.title)}`);
  }
  // REV zeigt Apple, dass sich die Karte geändert hat.
  const rev = ls.find((l) => l.name === "REV");
  if (rev) set(rev, prefixOf(rev), new Date().toISOString().replace(/\.\d{3}/, ""));
  return ls.map((l) => l.raw).join("\r\n") + "\r\n";
}
