// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Text-Helfer ohne DOM und ohne Node – Betreff für die Gruppierung, HTML → lesbarer Text, Vorschauzeile,
// Adresslisten. Server (Abgleich), App (Formulare) und Werkzeuge benutzen dieselben.
import type { MailAddress } from "./types.js";

// MARK: Betreff

// Antwort- und Weiterleitungs-Kürzel der gängigen Programme (en, de, skandinavisch, fr, it, es, pt, nl, pl), auch
// gezählt („Re[2]:“, „AW(3):“) und mit dem breiten Doppelpunkt.
const SUBJECT_PREFIX = /^(?:\s*(?:re|fwd?|aw|wg|antwort|antw|sv|vs|vb|tr|rif|ref|res|rv|enc|odp|pd|doorst|weitergeleitet)\s*(?:\[\d+\]|\(\d+\))?\s*[:：])+\s*/i;

/** Wie viel am Anfang eines Betreffs nur Antwort-/Weiterleitungs-Kürzel ist. */
function prefixLength(subject: string): number {
  return SUBJECT_PREFIX.exec(subject)?.[0].length ?? 0;
}

/** Betreff für die Gruppierung zu Unterhaltungen: ohne „Re:“, „AW:“, „Fwd:“ …, Leerraum zusammengezogen, klein. */
export function normalizeSubject(subject: string): string {
  const s = subject.replace(/\s+/g, " ").trim();
  return s.slice(prefixLength(s)).trim().toLowerCase();
}

// MARK: HTML → Text

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", zwnj: "", zwj: "", shy: "",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·", laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", sbquo: "‚",
  ldquo: "“", rdquo: "”", bdquo: "„", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§",
  deg: "°", plusmn: "±", times: "×", divide: "÷", frac12: "½", micro: "µ", para: "¶", rarr: "→", larr: "←", uarr: "↑", darr: "↓",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë",
  aacute: "á", agrave: "à", acirc: "â", aring: "å", Aring: "Å", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø", ccedil: "ç",
  Ccedil: "Ç", ntilde: "ñ", Ntilde: "Ñ", iacute: "í", igrave: "ì", icirc: "î", iuml: "ï", oacute: "ó", ograve: "ò", ocirc: "ô",
  uacute: "ú", ugrave: "ù", ucirc: "û", Eacute: "É", Egrave: "È", Aacute: "Á", Agrave: "À", Oacute: "Ó", Uacute: "Ú", iexcl: "¡",
  iquest: "¿",
};

/** `&amp;`, `&#8211;`, `&#x2014;` → Zeichen; Unbekanntes bleibt stehen. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,10});/gi, (all, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return all;
      // Unsichtbares (Preheader-Füllzeichen der Newsletter) und das geschützte Leerzeichen
      if (code === 0xa0 || code === 0x2007 || code === 0x202f) return " ";
      if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0xfeff || code === 0xad || code === 0x34f) return "";
      return String.fromCodePoint(code);
    }
    return ENTITIES[body] ?? ENTITIES[body.toLowerCase()] ?? all;
  });
}

/**
 * Tags ersetzen. Hinter dem letzten „>“ endet keiner mehr; dort liefe sonst jeder Versuch wieder bis zum Schluss, und
 * kaputtes HTML bräuchte quadratisch lange.
 */
function replaceTags(s: string, tag: RegExp, by: string): string {
  const end = s.lastIndexOf(">") + 1;
  return end ? s.slice(0, end).replace(tag, by) + s.slice(end) : s;
}
const stripTags = (s: string) => replaceTags(s, /<\/?[a-zA-Z!?][^>]*>/g, "");

/** Elemente samt Inhalt entfernen. Ohne Ende-Tag: mit `toEnd` alles bis zum Schluss, sonst bleibt es stehen. */
function dropBlocks(s: string, names: string, toEnd: boolean): string {
  const open = new RegExp(`<(${names})\\b[^>]*>`, "gi"), last = s.lastIndexOf(">") + 1, head = s.slice(0, last);
  const unclosed = new Set<string>();
  let out = "", at = 0;
  for (let m = open.exec(head); m; m = open.exec(head)) {
    const name = m[1]!.toLowerCase();
    if (unclosed.has(name)) continue;
    const close = new RegExp(`</${name}\\s*>`, "gi");
    close.lastIndex = open.lastIndex;
    if (close.exec(head)) { out += s.slice(at, m.index); at = open.lastIndex = close.lastIndex; continue; }
    if (toEnd) return out + s.slice(at, m.index);
    unclosed.add(name);
  }
  return out + s.slice(at);
}

/** Jeden Link durch `f(Adresse, Inhalt)` ersetzen; ein Durchlauf, auch wenn Ende-Tags fehlen. */
function replaceLinks(s: string, f: (url: string, inner: string) => string): string {
  const tag = /<(\/?)a\b[^>]*>/gi, head = s.slice(0, s.lastIndexOf(">") + 1);
  let out = "", at = 0, open: { start: number; end: number; url: string } | undefined;
  for (let m = tag.exec(head); m; m = tag.exec(head)) {
    if (m[1]) {
      if (/^<\/a\s*>$/i.test(m[0]) && open) { out += s.slice(at, open.start) + f(open.url, s.slice(open.end, m.index)); at = tag.lastIndex; open = undefined; }
      continue;
    }
    if (open) continue;
    let text = m[0], end = tag.lastIndex;
    // Ein „>“ in der Adresse selbst beendet den Tag noch nicht.
    const quote = /\bhref\s*=\s*(?:"[^"]*|'[^']*)$/i.test(text) ? /\bhref\s*=\s*(["'])/i.exec(text)?.[1] : undefined;
    if (quote) {
      const more = head.slice(end, end + 8192), q = more.indexOf(quote), close = q < 0 ? -1 : more.indexOf(">", q);
      if (close >= 0) { end += close + 1; text = head.slice(m.index, end); tag.lastIndex = end; }
    }
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(text);
    if (href) open = { start: m.index, end, url: href[1] ?? href[2] ?? href[3] ?? "" };
  }
  return out + s.slice(at);
}

/** Für den Vergleich „Linktext = Adresse“: ohne Schema, `www.`, Schrägstrich am Ende, Groß/Klein. */
const bareUrl = (s: string) => s.trim().toLowerCase().replace(/^(?:https?:\/\/|mailto:)/, "").replace(/^www\./, "").replace(/\/+$/, "");

/**
 * Lesbarer Text aus dem HTML einer Mail, ohne DOM: Skripte, Stile und Kopf fallen weg, Absätze, Zeilen, Listen und
 * Überschriften werden Zeilenumbrüche, ein Link behält seinen Text und bekommt die Adresse in Klammern, wenn sie
 * etwas anderes sagt. Kein Sicherheitsfilter – das Ergebnis ist Text und wird nie als HTML gezeigt.
 */
export function htmlToText(html: string): string {
  let s = html.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  s = dropBlocks(dropBlocks(s, "script|style", true), "head|title|template|noscript|svg|select|textarea", false)
    // Im HTML ist jeder Leerraum ein Leerzeichen; Umbrüche kommen nur aus den Elementen.
    .replace(/\s+/g, " ");
  s = replaceLinks(s, (href, text) => {
    const url = decodeEntities(href).trim();
    const plain = decodeEntities(stripTags(text)).replace(/\s+/g, " ").trim();
    if (!/^(?:https?:\/\/|mailto:)/i.test(url)) return text;
    const shown = url.replace(/^mailto:/i, "").replace(/\?.*$/, (q) => (/^mailto:/i.test(url) ? "" : q));
    if (!plain) return /<img\b/i.test(text) ? text : "";
    return bareUrl(plain) === bareUrl(shown) ? text : `${text} (${shown.replace(/&/g, "&amp;").replace(/</g, "&lt;")})`;
  });
  // Zwei Sorten Umbruch: „weich“ (div, tr, li – mehrere hintereinander sind einer) und „Absatz“ (p, h1 … – eine
  // Leerzeile). So macht verschachteltes Layout-HTML keine Leerzeilen-Wüste.
  const SOFT = "\ue000", PARA = "\ue001";
  s = s.replace(/[\ue000\ue001]/g, "");
  s = replaceTags(s, /<br\b[^>]*>/gi, "\n");
  s = replaceTags(s, /<hr\b[^>]*>/gi, `${SOFT}---${SOFT}`);
  s = replaceTags(s, /<li\b[^>]*>/gi, `${SOFT}- `);
  s = replaceTags(s, /<\/(?:td|th)\s*>/gi, " ");
  s = replaceTags(s, /<\/?(?:p|h[1-6]|blockquote|ul|ol|table|pre)\b[^>]*>/gi, PARA);
  s = replaceTags(s, /<\/?(?:div|tr|li|section|article|header|footer|address|dl|dt|dd|center)\b[^>]*>/gi, SOFT);
  s = s.replace(/[ \ue000\ue001]+/g, (run) => (run.includes(PARA) ? "\n\n" : run.includes(SOFT) ? "\n" : run));
  s = decodeEntities(stripTags(s));
  const lines = s.split("\n").map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim());
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// MARK: Vorschau

const ORIGINAL_MARK = /^-{2,}\s*(?:original message|ursprüngliche nachricht|forwarded message|weitergeleitete nachricht|message d'origine|messaggio originale|mensaje original)\s*-{2,}$/i;
const HEADER_LINE = /^(?:von|from|gesendet|sent|datum|date|an|to|betreff|subject|cc):\s/i;
const MOBILE_SIGNATURE = /^(?:sent from my |von meinem .+ gesendet|gesendet von (?:meinem|mail für|outlook)|get outlook for |outlook für )/i;

/** Beginnt hier die zitierte ältere Mail oder die Signatur? (`next`: die folgenden nichtleeren Zeilen) */
function endsBody(line: string, next: readonly string[]): boolean {
  if (line === "--" || line === "-- " || /^_{10,}$/.test(line) || ORIGINAL_MARK.test(line) || MOBILE_SIGNATURE.test(line)) return true;
  // „On Fri, 11 Dec 2026 at 12:30, Ann <ann@x.org> wrote:“ – Gmail bricht die Zeile vor „wrote:“ gern um.
  const joined = `${line} ${next[0] ?? ""}`;
  const attribution = (t: string) => /^(?:On\s.{6,}\swrote|Am\s.{6,}\sschrieb\b.*|Le\s.{6,}\sa écrit\s?|El\s.{6,}\sescribió|Il\s.{6,}\sha scritto|Op\s.{6,}\sschreef\b.*):$/i.test(t);
  if (attribution(line) || (/^(?:On|Am|Le|El|Il|Op)\s/i.test(line) && !/[.!?]$/.test(line) && attribution(joined))) return true;
  // Outlook: „Von: … / Gesendet: … / An: … / Betreff: …“ – nur als Block, ein einzelnes „From: …“ im Text zählt nicht.
  if (/^(?:von|from):\s/i.test(line) && next.slice(0, 3).some((n) => HEADER_LINE.test(n))) return true;
  return false;
}

/**
 * Anfang des eigentlichen Texts einer Mail für die Liste: ohne zitierte Zeilen, ohne die ältere Mail darunter und
 * ohne Signatur, in einer Zeile, höchstens `max` Zeichen (dann mit „…“).
 */
export function snippetOf(text: string, max = 200): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\u200b|\u200c|\u200d|\ufeff|\u00ad/g, ""));
  const kept: string[] = [];
  let size = 0;
  for (let i = 0; i < lines.length && size <= max; i++) {
    const raw = lines[i]!;
    const line = raw.trim();
    if (!line || line.startsWith(">")) continue;
    const next: string[] = [];
    for (let j = i + 1; j < lines.length && next.length < 3; j++) { const n = lines[j]!.trim(); if (n) next.push(n); }
    // „-- “ (mit Leerzeichen) ist die Signatur-Marke; `trim` hat es schon entfernt, deshalb zählt auch „--“ allein.
    if (endsBody(raw.trimStart() === "-- " ? "-- " : line, next)) break;
    kept.push(line);
    size += line.length + 1;
  }
  const flat = kept.join(" ").replace(/\s+/g, " ").trim();
  const limit = Math.max(1, Math.floor(max));
  const chars = Array.from(flat);
  return chars.length <= limit ? flat : chars.slice(0, limit - 1).join("").trimEnd() + "…";
}

// MARK: Adressen

const ADDRESS = /^[^\s@<>()[\],;:"\\]+@(?:[^\s@<>()[\],;:"\\.]+\.)+[^\s@<>()[\],;:"\\.]{2,}$/;
const isAddress = (s: string) => ADDRESS.test(s) && !s.includes("..") && !s.startsWith(".") && s.length <= 254;

/** An Komma, Semikolon und Zeilenumbruch teilen – nicht in Anführungszeichen und nicht in `<…>`. */
function splitList(input: string): { text: string; sep: string }[] {
  const out: { text: string; sep: string }[] = [];
  let cur = "", quoted = false, angle = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quoted) {
      cur += ch;
      if (ch === "\\" && i + 1 < input.length) cur += input[++i]!;
      else if (ch === "\"") quoted = false;
    } else if (ch === "\"") { quoted = true; cur += ch; }
    else if (ch === "<") { angle = true; cur += ch; }
    else if (ch === ">") { angle = false; cur += ch; }
    else if (!angle && (ch === "," || ch === ";" || ch === "\n")) { out.push({ text: cur, sep: ch }); cur = ""; }
    else cur += ch;
  }
  out.push({ text: cur, sep: "" });
  return out;
}

function parseOne(piece: string): MailAddress | undefined {
  const s = piece.trim();
  const m = /^(.*)<([^<>]*)>$/.exec(s);
  if (!m) {
    const bare = s.replace(/^mailto:/i, "");
    return isAddress(bare) ? { address: bare } : undefined;
  }
  const address = m[2]!.trim().replace(/^mailto:/i, "");
  if (!isAddress(address)) return undefined;
  let name = m[1]!.trim();
  if (name.length >= 2 && name.startsWith("\"") && name.endsWith("\"")) name = name.slice(1, -1).replace(/\\(.)/g, "$1").trim();
  else name = name.replace(/^'(.*)'$/, "$1").trim();
  return name && name !== address ? { name, address } : { address };
}

/** Jedes Stück der Eingabe mit dem, was daraus wurde (`undefined`: keine gültige Adresse). */
function parsePieces(input: string): { text: string; address: MailAddress | undefined }[] {
  const parts = splitList(input);
  const out: { text: string; address: MailAddress | undefined }[] = [];
  for (let i = 0; i < parts.length; i++) {
    let text = parts[i]!.text.trim();
    if (!text) continue;
    // Outlook kopiert „Lee, Ann <ann@x.org>“ ohne Anführungszeichen: ein Stück ohne Adresse vor einem Komma gehört
    // zum Namen des nächsten.
    while (parts[i]!.sep === "," && !/[@<]/.test(text) && i + 1 < parts.length && /^[^@<,;]*<[^<>]*>\s*$/.test(parts[i + 1]!.text) && parts[i + 1]!.text.trim()[0] !== "<") {
      text = `"${text}, ${parts[i + 1]!.text.trim().replace(/\s*<[^<>]*>$/, "")}" ${/<[^<>]*>\s*$/.exec(parts[i + 1]!.text)![0].trim()}`;
      i++;
    }
    out.push({ text, address: parseOne(text) });
  }
  return out;
}

/**
 * Empfängerzeile lesen: `Ann Lee <ann@x.org>, bob@y.de; "Last, First" <l@z.com>`. Ungültiges fällt weg, dieselbe
 * Adresse steht nur einmal (erste Schreibweise gewinnt).
 */
export function parseAddressList(input: string): MailAddress[] {
  const seen = new Set<string>();
  const out: MailAddress[] = [];
  for (const p of parsePieces(input)) {
    if (!p.address) continue;
    const key = p.address.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p.address);
  }
  return out;
}

/** Die Stücke einer Empfängerzeile, die keine gültige Adresse sind (für die Prüfung im Formular). */
export function invalidAddresses(input: string): string[] {
  return parsePieces(input).filter((p) => !p.address).map((p) => p.text);
}

/** `Ann Lee <ann@x.org>`; der Name steht in Anführungszeichen, wenn er Sonderzeichen enthält. */
export function formatAddress(a: MailAddress): string {
  const name = a.name?.replace(/[\r\n]+/g, " ").trim();
  if (!name || name === a.address) return a.address;
  const shown = /[()<>[\]:;@\\,."]/.test(name) ? `"${name.replace(/(["\\])/g, "\\$1")}"` : name;
  return `${shown} <${a.address}>`;
}

/** Wie man jemanden in der Liste nennt: der Name, sonst der Teil vor dem @. */
export function displayName(a: MailAddress): string {
  const name = a.name?.trim();
  if (name) return name;
  const at = a.address.lastIndexOf("@");
  return at > 0 ? a.address.slice(0, at) : a.address;
}

/** Betreff mit genau einem „Re: “ bzw. „Fwd: “ davor (ein vorhandenes Re:/AW: bzw. Fwd:/WG: bleibt, wie es ist). */
export function prefixedSubject(subject: string, kind: "reply" | "forward"): string {
  const s = subject.replace(/\s+/g, " ").trim();
  const head = s.slice(0, prefixLength(s));
  const first = /^\s*([a-z]+)/i.exec(head)?.[1]?.toLowerCase() ?? "";
  const isForward = ["fwd", "fw", "wg", "tr", "rv", "enc", "vs", "vb", "pd", "doorst", "weitergeleitet"].includes(first);
  if (head && (kind === "forward") === isForward) return s;
  return `${kind === "reply" ? "Re" : "Fwd"}: ${s}`;
}
