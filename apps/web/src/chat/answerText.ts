// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Inhalt einer Chat-Antwort zerlegen (docs/design/elements.md, „Inhalt einer Chat-Antwort“): reine Funktionen, die
// das Markdown vor dem Zeichnen vorbereiten. Code bleibt Code; Formeln in `\(…\)`, `\[…\]` und `$$…$$` mitten im
// Satz werden zu dem, was der Markdown-Baustein als Formel liest; Beträge („$5 and $10“) bleiben Text; ein Link auf
// ein Ding in Based, der allein in einem Absatz oder Listenpunkt steht, bekommt das Schema `based-row:` und wird
// als Zeile gezeichnet. Während des Streamens wird nur gezeichnet, was schon feststeht.
import { objectFromLink, objectOfRoute, type ObjectRef } from "../shell/objects.js";
import { routeFromHash } from "../shell/router.js";

/** Vor der Adresse eines Links, der allein in seinem Absatz oder Listenpunkt steht. */
export const ROW_SCHEME = "based-row:";
/**
 * Der Markdown-Baustein zeichnet `data:`-Adressen nie. Eingebettete Rasterbilder (png, jpeg, webp, gif) reisen
 * deshalb unter diesem Schema bis zu `imageSource`, das sie zurückübersetzt.
 */
export const DATA_SCHEME = "based-data:";

/** Das Ding hinter einem Link: `based://<art>/<id>`, eine Adresse der App oder ein Sprung `#page-…`. */
export function objectOfHref(href: string): ObjectRef | undefined {
  const raw = href.startsWith(ROW_SCHEME) ? href.slice(ROW_SCHEME.length) : href;
  if (raw.startsWith("#")) return raw.length > 1 ? objectOfRoute(routeFromHash(raw.slice(1))) : undefined;
  return objectFromLink(raw);
}

interface Piece { code: boolean; text: string }

/** Text in Codeblöcke (mit ihren Zäunen) und alles andere teilen. Ein offener Zaun gilt bis zum Ende als Code. */
export function splitFences(md: string): Piece[] {
  const pieces: Piece[] = [];
  let open: string | undefined;
  let buffer = "";
  const flush = (code: boolean) => {
    if (buffer) pieces.push({ code, text: buffer });
    buffer = "";
  };
  for (const line of md.split(/(?<=\n)/)) {
    const fence = /^ {0,3}(`{3,}|~{3,})([^\n]*)/.exec(line);
    if (!open) {
      if (fence && !(fence[1]![0] === "`" && fence[2]!.includes("`"))) {
        flush(false);
        open = fence[1]!;
      }
      buffer += line;
    } else {
      buffer += line;
      if (fence && fence[1]!.startsWith(open) && !fence[2]!.trim()) {
        open = undefined;
        flush(true);
      }
    }
  }
  flush(open !== undefined);
  return pieces;
}

const INLINE_CODE = /(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\1(?!`)/g;

/** `fn` auf alles außer Code im Text (`…`) anwenden. */
function outsideInlineCode(text: string, fn: (s: string) => string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(INLINE_CODE)) {
    out += fn(text.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fn(text.slice(last));
}

const escaped = (text: string, at: number) => {
  let n = 0;
  for (let i = at - 1; i >= 0 && text[i] === "\\"; i--) n++;
  return n % 2 === 1;
};

/** Einzug der Zeile, in der `at` liegt, samt Breite eines Listenzeichens: dort stehen Fortsetzungen. */
function indentAt(text: string, at: number): string {
  const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
  const marker = /^(\s*)((?:[-*+]|\d{1,9}[.)])\s+)?/.exec(line)!;
  return marker[1]! + " ".repeat(marker[2]?.length ?? 0);
}

/** Sieht der Inhalt nach TeX aus (und nicht nach einer Klammer, die nur maskiert wurde)? */
const MATHY = /[\\^_=+<>{}*/|]/;
const SHORT_SYMBOL = /^(?:\d*[A-Za-z]{1,2}\d*|[α-ωΑ-Ω])$/;

function displayBlock(body: string, indent: string): string {
  const lines = body.trim().split("\n").map((l) => indent + l.trim());
  return `\n\n${indent}$$\n${lines.join("\n")}\n${indent}$$\n\n`;
}

/**
 * Sieht ein Lauf von `$` bis `$` wie ein Betrag im Satz aus („$5 for tickets and 7$“)? Dann ist es keine Formel,
 * auch wenn die Regeln des Parsers sie zuließen.
 */
export function looksLikeAmount(body: string): boolean {
  return /^\d[\d.,]*\s*(?:[kKmMbB]|bn)?\s+[A-Za-z]{2,}/.test(body) && !/[\\^_={}]/.test(body);
}

/**
 * In einer Zeile die `$` eines Betrags maskieren, den der Parser als Formel läse. Geht wie der Parser von links
 * nach rechts: ein `$` öffnet nur vor Nicht-Leerraum und nicht nach einer Ziffer; das nächste freie `$` schließt
 * nur nach Nicht-Leerraum und nicht vor einer Ziffer. Öffner und Schließer werden beide maskiert, sonst fände ein
 * früheres `$` den übrig gebliebenen Schließer.
 */
function escapeAmounts(line: string): string {
  const mask = new Set<number>();
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== "$" || escaped(line, i) || line[i - 1] === "$" || line[i + 1] === "$") continue;
    if (line[i + 1] === undefined || /\s/.test(line[i + 1]!) || /\d/.test(line[i - 1] ?? "")) continue;
    let close = -1;
    for (let j = i + 1; j < line.length; j++) if (line[j] === "$" && !escaped(line, j)) { close = j; break; }
    if (close < 0 || line[close - 1] === "$" || line[close + 1] === "$" || /\s/.test(line[close - 1]!) || /\d/.test(line[close + 1] ?? "")) continue;
    if (looksLikeAmount(line.slice(i + 1, close))) { mask.add(i); mask.add(close); }
    i = close;
  }
  if (!mask.size) return line;
  let out = "";
  for (let i = 0; i < line.length; i++) out += mask.has(i) ? "\\$" : line[i];
  return out;
}

/** Formeln in die Schreibweise des Parsers bringen und Beträge schützen (nur außerhalb von Code aufrufen). */
function mathAndMoney(text: string): string {
  let s = text.replace(/(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g, (all, body: string, at: number, whole: string) =>
    body.trim() && (MATHY.test(body) || /^\s*\n[\s\S]*\n\s*$/.test(body)) ? displayBlock(body, indentAt(whole, at)) : all);
  s = s.replace(/(?<!\\)\\\(([^\n]+?)(?<!\\)\\\)/g, (all, body: string) => {
    const tex = body.trim();
    return tex && (MATHY.test(tex) || SHORT_SYMBOL.test(tex)) ? `$${tex}$` : all;
  });
  // `$$…$$` mitten in einer Zeile: der Parser kennt die abgesetzte Formel nur als eigenen Block.
  s = s.replace(/^([^\n]*?)(?<![\\$])\$\$(?!\$)([^\n$]+?)\$\$(?!\$)([^\n]*)$/gm, (all, before: string, body: string, after: string, at: number, whole: string) => {
    if (!body.trim() || (!before.trim() && !after.trim())) return all;
    return before.trimEnd() + displayBlock(body, indentAt(whole, at)) + after.trimStart();
  });
  return s.split("\n").map(escapeAmounts).join("\n");
}

const BARE_OBJECT = /(?<![\w/(<[])based:\/\/[a-z][a-z0-9-]{0,31}\/[^\s)<>"'\]]+/g;

/** Nackte Adressen `based://…` im Satz werden Links, damit sie als Erwähnung erscheinen. */
function linkBareObjects(text: string): string {
  return text.replace(BARE_OBJECT, (raw) => {
    const link = raw.replace(/[.,;:!?]+$/, "");
    return objectFromLink(link) ? `[${link}](${link})${raw.slice(link.length)}` : raw;
  });
}

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
const LONE_LINK = /^(\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?)\[((?:[^\]\\\n]|\\.)+)\]\((\S+?)\)[ \t]*$/;

function loneObjectLink(line: string): RegExpExecArray | undefined {
  const m = LONE_LINK.exec(line);
  return m && !/^\[[ xX]\]$/.test("[" + m[2] + "]") && objectOfHref(m[3]!) ? m : undefined;
}

/**
 * Links auf Dinge, die allein in einem Absatz oder Listenpunkt stehen, mit `based-row:` kennzeichnen. `open`: der
 * Text kann noch weitergehen (Streaming) – ein Link in der letzten Zeile wird zurückgehalten, bis feststeht, ob er
 * allein bleibt. So erscheint er genau einmal, als Erwähnung im Satz oder als Zeile.
 */
function markLoneLinks(text: string, open: boolean): string {
  const lines = text.split("\n");
  const mark = (i: number, m: RegExpExecArray) => { lines[i] = `${m[1]}[${m[2]}](${ROW_SCHEME}${m[3]})`; };
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    if (LIST_ITEM.test(line)) {
      const m = loneObjectLink(line);
      if (!m) continue;
      const next = lines[i + 1];
      if (next === undefined) {
        if (open) end = Math.min(end, i);
        else mark(i, m);
      } else if (!next.trim() || LIST_ITEM.test(next)) {
        if (open && i + 2 >= lines.length && !next.trim()) end = Math.min(end, i);
        else mark(i, m);
      }
      continue;
    }
    // Absatz: alle Zeilen bis zur nächsten Leerzeile
    let stop = i;
    while (stop + 1 < lines.length && lines[stop + 1]!.trim() && !LIST_ITEM.test(lines[stop + 1]!)) stop++;
    const matches = lines.slice(i, stop + 1).map(loneObjectLink);
    if (matches.every(Boolean) && !/^\s{4,}/.test(line)) {
      // Feststehend erst, wenn nach dem Absatz noch etwas kommt (Leerzeile und weiterer Text oder ein neuer Block).
      const settled = !open || lines.slice(stop + 1).some((l) => l.trim());
      if (settled) matches.forEach((m, k) => mark(i + k, m!));
      else end = Math.min(end, i);
    }
    i = stop;
  }
  return lines.slice(0, end).join("\n");
}

/** Markdown einer Antwort für den Markdown-Baustein vorbereiten. `streaming`: der Text wächst noch. */
export function prepareAnswer(md: string, streaming = false): string {
  const pieces = splitFences(md);
  return pieces.map((piece, i) => {
    if (piece.code) return piece.text;
    const prose = outsideInlineCode(piece.text, (s) => linkBareObjects(mathAndMoney(s))
      .replace(/(!\[[^\]\n]*\]\()data:(image\/(?:png|jpeg|webp|gif);base64,)/gi, "$1" + DATA_SCHEME + "$2"));
    return markLoneLinks(prose, streaming && i === pieces.length - 1);
  }).join("");
}

/** Ist der Codeblock mit diesem Inhalt im Text schon geschlossen (Zaun am Ende)? Für „erst zeichnen, wenn fertig“. */
export function fenceClosed(source: string, code: string): boolean {
  for (const piece of splitFences(source)) {
    if (!piece.code) continue;
    const lines = piece.text.replace(/\n$/, "").split("\n");
    if (lines.length < 2) continue;
    const closed = /^ {0,3}(`{3,}|~{3,})\s*$/.test(lines.at(-1)!);
    const body = lines.slice(1, closed ? -1 : undefined).join("\n");
    if (body.trim() === code.trim()) return closed;
  }
  return false;
}

/** Steht als Linktext nur die Adresse selbst da (mit oder ohne Protokoll, mit oder ohne Schrägstrich am Ende)? */
export function isBareAddress(label: string, href: string): boolean {
  const norm = (s: string) => s.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^mailto:/i, "").replace(/\/$/, "");
  return label.trim() !== "" && norm(label) === norm(href);
}

const SEGMENT_MAX = 24;

/** Nackte Adresse kurz: „host/erster-teil…“. Die volle Adresse gehört in den Tooltip. */
export function shortAddress(href: string): string {
  let url: URL;
  try { url = new URL(href); } catch { return href; }
  if (url.protocol === "mailto:") return url.pathname;
  if (!url.host) return href;
  const host = url.host.replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  let first = parts[0] ?? "";
  try { first = decodeURIComponent(first); } catch { /* bleibt, wie es ist */ }
  const cut = first.length > SEGMENT_MAX;
  const more = cut || parts.length > 1 || url.search !== "" || url.hash !== "";
  return host + (first ? "/" + (cut ? first.slice(0, SEGMENT_MAX) : first) : "") + (more ? "…" : "");
}

export type ImageSource =
  | { kind: "data"; src: string }
  | { kind: "asset"; src: string }
  | { kind: "remote"; src: string; host: string }
  | { kind: "other" };

/** Woher ein Bild kommt: eingebettet, eine Datei aus Based oder ein fremder Server (lädt nie ungefragt). */
export function imageSource(src: string, assetPrefix: string): ImageSource {
  const s = src.trim().startsWith(DATA_SCHEME) ? "data:" + src.trim().slice(DATA_SCHEME.length) : src.trim();
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(s)) return { kind: "data", src: s };
  if (s.startsWith(assetPrefix) && s.length > assetPrefix.length) return { kind: "asset", src: s };
  try {
    const url = new URL(s);
    if (url.protocol === "https:" || url.protocol === "http:") return { kind: "remote", src: url.href, host: url.host.replace(/^www\./, "") };
  } catch { /* keine Adresse */ }
  return { kind: "other" };
}

/** SVG-Text so, dass ein `<img>` ihn zeichnet: der Namensraum muss am Wurzelelement stehen. */
export function svgForImage(svg: string): string {
  const at = svg.search(/<svg[\s>]/i);
  if (at < 0) return svg;
  const end = svg.indexOf(">", at);
  if (end < 0 || /\sxmlns\s*=/.test(svg.slice(at, end))) return svg;
  return svg.slice(0, at + 4) + ' xmlns="http://www.w3.org/2000/svg"' + svg.slice(at + 4);
}
