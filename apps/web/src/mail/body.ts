// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail anzeigen, der reine Teil: zitierten Text abtrennen, Links im Text finden, entscheiden, ob Text oder die
// Original-Formatierung zuerst gezeigt wird, und das Dokument für den abgeschotteten iframe bauen. Ohne DOM, getestet.
import { displayName, type MailAddress } from "@based/brain/mail";

const ATTRIBUTION = /^(?:On\s.{6,}\swrote|Am\s.{6,}\sschrieb\b.*|Le\s.{6,}\sa écrit\s?|El\s.{6,}\sescribió|Il\s.{6,}\sha scritto|Op\s.{6,}\sschreef\b.*):$/i;
const ORIGINAL = /^-{2,}\s*(?:Original Message|Ursprüngliche Nachricht|Forwarded message|Weitergeleitete Nachricht)\s*-{2,}$/i;

/**
 * Text einer Mail in den eigenen Teil und das Zitat darunter teilen. Das Zitat beginnt an der ersten Stelle, ab der
 * nur noch zitierte Zeilen („>“) folgen – samt der Zeile „On … wrote:“ davor – oder an „--- Original Message ---“.
 * Zitate mitten im Text (Antwort zwischen den Zeilen) bleiben stehen.
 */
export function splitQuoted(text: string): { body: string; quoted: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (ORIGINAL.test(lines[i]!.trim())) { cut = i; break; }
  }
  // Von unten: der letzte Block aus „>“-Zeilen (Leerzeilen dazwischen erlaubt).
  let j = Math.min(cut, lines.length);
  let seen = false;
  while (j > 0) {
    const l = lines[j - 1]!.trim();
    if (l.startsWith(">")) { seen = true; j--; } else if (!l) j--; else break;
  }
  if (seen) {
    cut = j;
    // „On … wrote:“ steht davor, manchmal auf zwei Zeilen umbrochen.
    let k = cut;
    while (k > 0 && !lines[k - 1]!.trim()) k--;
    const one = lines[k - 1]?.trim() ?? "";
    const two = `${lines[k - 2]?.trim() ?? ""} ${one}`;
    if (ATTRIBUTION.test(one)) cut = k - 1;
    else if (k > 1 && ATTRIBUTION.test(two)) cut = k - 2;
  }
  const body = lines.slice(0, cut).join("\n").replace(/\s+$/, "");
  const quoted = lines.slice(cut).join("\n").replace(/^\n+|\s+$/g, "");
  // Besteht die Mail nur aus dem Zitat (Weiterleitung ohne Text), bleibt alles sichtbar.
  return body.trim() ? { body, quoted } : { body: text.replace(/\s+$/, ""), quoted: "" };
}

export type TextPart = { text: string; href?: string };

/** Adressen im Text als Links: nur http(s) und mailto, Satzzeichen am Ende gehören nicht dazu. */
export function linkParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  const re = /\bhttps?:\/\/[^\s<>"']+|\b[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+\b/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    let hit = m[0];
    const trail = /[.,;:!?)\]}]+$/.exec(hit)?.[0] ?? "";
    // Eine schließende Klammer gehört zur Adresse, wenn sie darin geöffnet wurde (Wikipedia-Links).
    const keep = trail && hit.slice(0, -trail.length).includes("(") && trail.startsWith(")") ? 1 : 0;
    hit = hit.slice(0, hit.length - trail.length + keep);
    if (!hit) continue;
    const start = m.index;
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: hit, href: hit.startsWith("http") ? hit : `mailto:${hit}` });
    at = start + hit.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/**
 * Zuerst die Original-Formatierung zeigen? Nur, wenn der Text die Mail klar schlecht wiedergibt: (fast) nur Bilder,
 * Reste von Markup, überwiegend Adressen, oder ein mit Tabellen und Bildern gesetzter Newsletter. Sonst der Text –
 * er passt sich in Höhe und Schrift der App an, der abgeschottete Rahmen kann das nicht.
 */
export function prefersHtml(m: { text: string; html?: string | undefined }): boolean {
  const html = m.html;
  if (!html) return false;
  const text = m.text.trim();
  const images = (html.match(/<img\b/gi) ?? []).length;
  if (text.length < 40 && images > 0) return true;
  if (/<\/?(?:div|table|td|span|html|body|style)\b/i.test(text)) return true;
  const urls = text.match(/https?:\/\/\S+/g) ?? [];
  if (urls.length >= 3 && urls.join("").length / Math.max(1, text.length) > 0.35) return true;
  const tables = (html.match(/<table\b/gi) ?? []).length;
  return tables >= 2 && images >= 2;
}

/** Legt die Mail selbst Farben fest? Dann steht sie auf hellem Papier, sonst in den Farben der App. */
export const hasOwnColors = (html: string) => /\b(?:bgcolor|background(?:-color)?|color)\s*[:=]/i.test(html);

export interface MailDocumentOptions {
  /** Bilder aus dem Netz erlauben (nur https). */
  images: boolean;
  /** Farben und Schrift der App (der Rahmen kann keine CSS-Variablen lesen). */
  ink: string;
  muted: string;
  bg: string;
  line: string;
  font: string;
  dark: boolean;
  /**
   * Zufallswert je Dokument (`frameNonce()`): nur damit läuft das eine eigene Skript des Rahmens, das Höhe und Tasten
   * an die App meldet. Skripte und `on…`-Attribute der Mail sperrt die CSP weiter. Ohne Wert läuft gar kein Skript.
   */
  nonce?: string;
  /** In der iPhone-App: so breit wie das Gerät und in der Schriftgröße, in der dort gelesen wird. */
  phone?: boolean;
  /** Bilder, die der Based-Server geholt hat (Adresse → `data:`-Adresse). Der Rahmen fragt dann selbst nichts an. */
  inline?: Readonly<Record<string, string>> | undefined;
}

/** Zufallswert für `MailDocumentOptions.nonce`: je Dokument neu, die Mail kann ihn nicht kennen. */
export function frameNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Kennung der Meldungen aus dem Rahmen (`postMessage`); die App prüft zusätzlich den Absender (`event.source`). */
export const FRAME_MESSAGE = "based-mail-frame";

// Das eine Skript im Rahmen: meldet die Höhe des Inhalts (die Mail steht in voller Höhe, nichts rollt in sich) und
// Tasten außerhalb von Eingabefeldern (J, K, E … gelten auch nach einem Klick in den Mailtext). Es liest nichts aus
// der Mail aus und der Rahmen hat einen fremden Ursprung: an die App und ihre Daten kommt er nicht.
const FRAME_SCRIPT = `(function(){var P=parent,T="${FRAME_MESSAGE}";`
  + `function h(e){var b=document.body;if(b)P.postMessage({source:T,type:"height",height:Math.max(b.offsetHeight,b.scrollHeight),width:innerWidth,settled:!!(e&&e.type==="load")},"*")}`
  + `function k(e){var t=e.target;if(t&&t.closest&&t.closest("input,textarea,select,[contenteditable]"))return;`
  + `P.postMessage({source:T,type:e.type,key:e.key,code:e.code,shiftKey:e.shiftKey,altKey:e.altKey,ctrlKey:e.ctrlKey,metaKey:e.metaKey,repeat:e.repeat},"*")}`
  + `addEventListener("keydown",k,true);addEventListener("keyup",k,true);addEventListener("load",h,true);addEventListener("resize",h);`
  + `addEventListener("DOMContentLoaded",function(){h();if(window.ResizeObserver)new ResizeObserver(function(){h()}).observe(document.body)})})()`;

export const escapeHTML = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]!);
/** Bilder aus dem Netz verlieren ihre Adresse; der Alt-Text bleibt. */
export const withoutRemoteImages = (html: string) =>
  html.replace(/(<img\b[^>]*?\s)(src|srcset)\s*=\s*("https?:[^"]*"|'https?:[^']*'|https?:[^\s>]+)/gi, "$1data-blocked-$2=$3");

const IMG_TAG = /<img\b[^>]*>/gi;
const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  const v = m?.[1] ?? m?.[2] ?? m?.[3];
  return v === undefined ? undefined : v.replace(/&amp;/g, "&").trim();
};
/**
 * Zählpixel: ein Bild, das sich selbst als winzig oder unsichtbar ausweist. Es dient nur dazu, das Öffnen zu melden,
 * und wird deshalb nie geholt, auch nicht über den Server.
 */
export function isTracker(tag: string): boolean {
  const tiny = (v: string | undefined) => v !== undefined && /^\s*[0-2](px)?\s*$/i.test(v);
  if (tiny(attr(tag, "width")) || tiny(attr(tag, "height"))) return true;
  const style = attr(tag, "style") ?? "";
  return /(?:^|;)\s*(?:max-)?(?:width|height)\s*:\s*[0-2](?:px)?\s*(?:!important)?\s*(?:;|$)/i.test(style) || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}
/** Adressen der Bilder einer Mail, die über den Server geholt werden: nur https, ohne Zählpixel, jede einmal. */
export function remoteImageUrls(html: string): string[] {
  const out = new Set<string>();
  for (const tag of html.match(IMG_TAG) ?? []) {
    const src = attr(tag, "src");
    if (src && /^https:\/\//i.test(src) && !isTracker(tag)) out.add(src);
  }
  return [...out];
}
/** Eine `data:`-Adresse aus der Antwort des Servers; `undefined`, wenn Typ oder Daten nicht wie ein Bild aussehen. */
export function imageDataUrl(type: string | undefined, data: string | undefined): string | undefined {
  return type && data && /^image\/[a-z0-9.+-]+$/.test(type) && /^[A-Za-z0-9+/]+=*$/.test(data) ? `data:${type};base64,${data}` : undefined;
}
/** So viele Zeichen an `data:`-Adressen stehen höchstens in einem Dokument (etwa 18 MiB Bilder). */
export const INLINE_CHARS = 24 * 1024 * 1024;
/** Setzt geholte Bilder ein; alle anderen Bilder aus dem Netz verlieren ihre Adresse wie bei `withoutRemoteImages`. */
export function withInlineImages(html: string, inline: Readonly<Record<string, string>>): string {
  // Dasselbe Bild kann hundertfach in einer Mail stehen: das Dokument wächst trotzdem nicht über diese Grenze.
  let room = INLINE_CHARS;
  return withoutRemoteImages(html.replace(IMG_TAG, (tag) => {
    const src = attr(tag, "src");
    const data = src && !isTracker(tag) && Object.hasOwn(inline, src) ? inline[src] : undefined;
    if (!data || data.length > room || !/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+=*$/.test(data)) return tag;
    room -= data.length;
    return tag.replace(/\ssrcset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, ` src="${data}"`);
  }));
}

/** Werte aus dem Stil der App dürfen das Stylesheet nicht verlassen. */
const cssValue = (s: string) => s.replace(/[<>{};]/g, "").trim();

/**
 * Dokument für `<iframe sandbox srcDoc>`: strenge CSP (nichts aus dem Netz, Bilder nur als data: – https erst nach
 * „Load images“), Links öffnen ein neues Fenster, Grundstil in Schrift und Farben der App. Mails mit eigenen Farben
 * stehen auf hellem Papier (Systemfarben), damit dunkle Schrift nicht auf dunklem Grund landet.
 */
export function mailDocument(html: string, o: MailDocumentOptions): string {
  const nonce = o.nonce && /^[0-9a-f]{32}$/.test(o.nonce) ? o.nonce : undefined;
  const csp = `default-src 'none'; img-src data:${o.images ? " https:" : ""}; style-src 'unsafe-inline'${nonce ? `; script-src 'nonce-${nonce}'` : ""}`;
  const paper = hasOwnColors(html);
  const colors = paper
    ? "html{color-scheme:light}body{background:Canvas;color:CanvasText}a{color:LinkText}"
    : `html{color-scheme:${o.dark ? "dark" : "light"}}body{background:${cssValue(o.bg)};color:${cssValue(o.ink)}}a{color:inherit}blockquote{color:${cssValue(o.muted)};border-left:1px solid ${cssValue(o.line)}}`;
  // Ohne Erlaubnis verlieren Bilder aus dem Netz ihre Adresse (der Alt-Text bleibt): die CSP sperrt sie ohnehin, so
  // fragt der Rahmen gar nicht erst und zeigt keine kaputten Bilder.
  const body = o.images ? html : o.inline ? withInlineImages(html, o.inline) : withoutRemoteImages(html);
  // Breiten gegen das Fenster des Rahmens (vw): nur so schrumpfen Tabellen und Bilder mit fester Breite (Newsletter, 560–600 px)
  // in einer schmalen Lesefläche, statt seitlich herauszulaufen.
  const base = `body{margin:0;padding:1rem;font:${o.phone ? "1.0625rem" : "0.875rem"}/1.55 ${cssValue(o.font)};overflow-wrap:anywhere}img,table{max-width:min(100%,calc(100vw - 2rem))}img{height:auto}td,th{max-width:calc(100vw - 2rem)}pre{white-space:pre-wrap}blockquote{margin:0.5rem 0;padding-left:0.75rem}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeHTML(csp)}">${o.phone ? '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">' : ""}<base target="_blank">${nonce ? `<script nonce="${nonce}">${FRAME_SCRIPT}</script>` : ""}<style>${base}${colors}</style></head><body>${body}</body></html>`;
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const clock = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** „Dec 3“ bzw. „Dec 3, 2026“. Von Hand statt `toLocaleDateString`: das baut je Aufruf einen Formatierer, und die Liste fragt für jede Unterhaltung. */
const shortDate = (d: Date, year: boolean) => `${MONTHS[d.getMonth()]!.slice(0, 3)} ${d.getDate()}${year ? `, ${d.getFullYear()}` : ""}`;

const DAY_MS = 86_400_000;
const YEAR_AFTER_DAYS = 180;
/** Zeit in der Liste: heute die Uhrzeit, sonst „Dec 3“; das Jahr nur, wenn die Mail aus einem anderen und länger her ist. */
export function listTime(ms: number, now = new Date()): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  if (sameDay(d, now)) return clock(d);
  const old = Math.abs(now.getTime() - d.getTime()) > YEAR_AFTER_DAYS * DAY_MS;
  return shortDate(d, old && d.getFullYear() !== now.getFullYear());
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * Gruppe einer Unterhaltung in der Liste, nach Ortszeit: „Today“, „Yesterday“, „This week“ (die Woche beginnt am
 * Montag), „Last week“, danach der Monat („November“, außerhalb des laufenden Jahres mit Jahr).
 */
export function dateGroup(ms: number, now = new Date()): string {
  const d = new Date(ms);
  // Runden fängt die 23- und 25-Stunden-Tage der Zeitumstellung ab.
  const days = Math.round((dayStart(now) - dayStart(d)) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const sinceMonday = (now.getDay() + 6) % 7;
  if (days <= sinceMonday) return "This week";
  if (days <= sinceMonday + 7) return "Last week";
  const month = MONTHS[d.getMonth()]!;
  return d.getFullYear() === now.getFullYear() ? month : `${month} ${d.getFullYear()}`;
}

export type GroupedItem<T> = { kind: "group"; label: string } | { kind: "thread"; thread: T };

/** Liste (neueste zuerst) mit einer Überschrift vor jeder neuen Gruppe. */
export function groupByDate<T extends { date: number; sortAt?: number | undefined }>(threads: readonly T[], now = new Date()): GroupedItem<T>[] {
  const out: GroupedItem<T>[] = [];
  let last: string | undefined;
  for (const thread of threads) {
    const label = dateGroup(thread.sortAt ?? thread.date, now);
    if (label !== last) { out.push({ kind: "group", label }); last = label; }
    out.push({ kind: "thread", thread });
  }
  return out;
}

/** Zeit an einer Nachricht: „Dec 3, 2026, 14:05“. */
export function fullTime(ms: number): string {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? "" : `${shortDate(d, true)}, ${clock(d)}`;
}

/** Absender einer Unterhaltung für die Liste: „Ann, Bob“, das eigene Konto als „me“, ab vier als „Ann … Cy“. */
export function senderLine(participants: readonly MailAddress[], self: ReadonlySet<string>): string {
  const names = participants.map((p) => (self.has(p.address.toLowerCase()) ? "me" : displayName(p)));
  if (names.length === 0) return "(no sender)";
  if (names.length <= 3) return names.join(", ");
  return `${names[0]} … ${names[names.length - 2]}, ${names[names.length - 1]}`;
}

/** Empfänger in einer Zeile: „to me, Bob and 3 more“. */
export function recipientLine(to: readonly MailAddress[], cc: readonly MailAddress[], self: ReadonlySet<string>): string {
  const names = [...to, ...cc].map((p) => (self.has(p.address.toLowerCase()) ? "me" : displayName(p)));
  if (!names.length) return "";
  const shown = names.slice(0, 2).join(", ");
  return names.length > 2 ? `to ${shown} and ${names.length - 2} more` : `to ${shown}`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}
