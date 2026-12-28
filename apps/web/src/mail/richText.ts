// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Formatierter Text beim Schreiben (Maßstab Apple Mail: fett, kursiv, unterstrichen, Listen, Links, Zitat). Das
// Schreibfeld ist ein `contenteditable`; was es enthält, läuft hier durch eine enge Erlaubnisliste, bevor es im Entwurf
// landet (der Server bereinigt beim Senden noch einmal). Daneben steht immer eine Textfassung, die ohne HTML lesbar ist.

import { splitDraftText } from "@based/brain/mail";
import { color } from "@based/design-tokens";

/** Erlaubte Elemente; alles andere wird ausgepackt (Inhalt bleibt), Skripte und Stile fallen ganz weg. */
const KEEP = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "A", "UL", "OL", "LI", "BR", "DIV", "P", "BLOCKQUOTE", "FONT", "IMG"]);
const DROP = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "TITLE", "HEAD", "SVG", "MATH", "FORM", "INPUT", "BUTTON", "TEXTAREA", "SELECT"]);
const BLOCK = new Set(["DIV", "P", "LI", "UL", "OL", "BLOCKQUOTE"]);
const MARKS = "b,strong,i,em,u,s,strike,a,ul,ol,blockquote,font,img";

/** Schriftgrößen (`<font size>`, die Form versteht jedes Mailprogramm); 3 ist normal und braucht kein Element. */
export const RICH_SIZES = [{ value: "2", label: "Small" }, { value: "3", label: "Normal" }, { value: "4", label: "Large" }, { value: "6", label: "Huge" }] as const;
/** Schriftfarben wie im Editor (helle Werte der Tokens `block-*-text`, denn die Farbe geht so an den Empfänger); „Default“ ist dessen eigene. */
const tone = (name: string) => color(name, "light").toLowerCase();
export const RICH_COLORS = [
  { value: tone("ink"), label: "Default" }, { value: tone("block-red-text"), label: "Red" }, { value: tone("block-orange-text"), label: "Orange" },
  { value: tone("block-green-text"), label: "Green" }, { value: tone("block-blue-text"), label: "Blue" }, { value: tone("block-purple-text"), label: "Purple" },
];
const SIZE_OK = new Set<string>(RICH_SIZES.filter((s) => s.value !== "3").map((s) => s.value));
const COLOR_OK = new Set<string>(RICH_COLORS.slice(1).map((c) => c.value));

/** Bilder im Text stehen als `data:`-Adresse; der Server hängt sie beim Senden als eingebettete Anhänge an. */
const IMAGE_SRC = /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/]+=*$/i;
/** Ein Bild und alle zusammen, in Zeichen (Grenzen des Servers beim Zurücklesen: 512 KiB und 2 MiB). */
export const RICH_IMAGE_CHARS = Math.floor((512 * 1024) / 3) * 4;
export const RICH_IMAGES_CHARS = Math.floor((2 * 1024 * 1024) / 3) * 4;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]!);

/** Nur http, https und mailto; alles andere (javascript:, data:) ist kein Link. */
export function safeHref(raw: string | null): string | undefined {
  const href = (raw ?? "").trim();
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : undefined;
}

const TABLE = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "COLGROUP"]);
/** Eine Tabellenzeile wird eine Textzeile, ihre Zellen trennt ein Tabulator: sonst wird aus 12 und 34 die Zahl 1234 (Astra E7-009). */
function tableRow(row: Element, doc: Document, room: { chars: number }): Node[] {
  const isBlock = (n: Node) => n.nodeType === 1 && BLOCK.has((n as Element).tagName.toUpperCase());
  const line = doc.createElement("div");
  let inline = false;
  for (const [at, cell] of [...row.children].entries()) {
    let kids = clean(cell, doc, room).filter((n, i, all) => n.nodeType !== 3 || n.textContent!.trim() || (i > 0 && i < all.length - 1));
    // Tabellenprogramme packen den Inhalt einer Zelle in einen Absatz.
    while (kids.length === 1 && ["DIV", "P"].includes((kids[0] as Element).tagName?.toUpperCase())) kids = [...kids[0]!.childNodes];
    const text = !kids.some(isBlock);
    if (at > 0 && inline && text) line.append("\t");
    line.append(...kids);
    inline = text;
  }
  return line.childNodes.length ? [line] : [];
}

function clean(node: Node, doc: Document, room: { chars: number }): Node[] {
  if (node.nodeType === 3) return [doc.createTextNode(node.textContent ?? "")];
  if (node.nodeType !== 1) return [];
  const el = node as Element, tag = el.tagName.toUpperCase();
  if (DROP.has(tag)) return [];
  if (tag === "TR") return tableRow(el, doc, room);
  // Zwischen den Zeilen einer Tabelle steht nur Einrückung.
  const own = TABLE.has(tag) ? [...el.childNodes].filter((c) => c.nodeType !== 3 || c.textContent!.trim()) : [...el.childNodes];
  const kids = own.flatMap((c) => clean(c, doc, room));
  if (!KEEP.has(tag)) return kids;
  if (tag === "A") {
    const href = safeHref(el.getAttribute("href"));
    if (!href) return kids;
    const a = doc.createElement("a");
    a.setAttribute("href", href);
    a.append(...kids);
    return [a];
  }
  if (tag === "IMG") {
    const src = (el.getAttribute("src") ?? "").trim();
    if (src.length > RICH_IMAGE_CHARS + 32 || src.length > room.chars || !IMAGE_SRC.test(src)) return [];
    room.chars -= src.length;
    const img = doc.createElement("img");
    img.setAttribute("src", src);
    img.setAttribute("alt", (el.getAttribute("alt") ?? "").slice(0, 200));
    const width = el.getAttribute("width") ?? "";
    if (/^[1-9]\d{0,3}$/.test(width)) img.setAttribute("width", width);
    return [img];
  }
  if (tag === "FONT") {
    const size = el.getAttribute("size") ?? "", ink = (el.getAttribute("color") ?? "").toLowerCase();
    if (!SIZE_OK.has(size) && !COLOR_OK.has(ink)) return kids;
    const font = doc.createElement("font");
    if (COLOR_OK.has(ink)) font.setAttribute("color", ink);
    if (SIZE_OK.has(size)) font.setAttribute("size", size);
    font.append(...kids);
    return [font];
  }
  const out = doc.createElement(tag === "STRIKE" ? "s" : tag.toLowerCase());
  out.append(...kids);
  return [out];
}

/** HTML aus dem Schreibfeld (oder der Zwischenablage) auf die erlaubten Elemente bringen; es bleiben nur `href`, geprüfte Bilder sowie Größe und Farbe aus der Auswahl. */
export function sanitizeRich(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const box = doc.createElement("div"), room = { chars: RICH_IMAGES_CHARS };
  box.append(...[...doc.body.childNodes].flatMap((c) => clean(c, doc, room)));
  return box.innerHTML;
}

/**
 * Eigener Teil und Zitat eines Entwurfs. Mit Formatierung steht das Zitat fest (`quoted`), seit sie eingeschaltet ist:
 * Wer danach selbst eine weitergeleitete Nachricht einfügt, hat damit nichts zitiert.
 */
export function draftParts(d: { text: string; html?: string | undefined; quoted?: string | undefined }): { text: string; quoted: string } {
  if (d.html === undefined || d.quoted === undefined) return splitDraftText(d.text);
  const end = d.quoted && "\n\n" + d.quoted;
  return end && !d.text.endsWith(end) ? splitDraftText(d.text) : { text: d.text.slice(0, d.text.length - end.length), quoted: d.quoted };
}

/** Trägt das HTML überhaupt Formatierung (sonst reicht der Text)? */
export function hasFormatting(html: string): boolean {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  return !!doc.body.querySelector(MARKS);
}

/**
 * Einen gespeicherten Entwurf wieder formatiert öffnen: sein HTML ohne das Zitat (das steht im Text und geht wie bei jeder
 * Antwort unverändert mit). Ohne Formatierung, oder wenn sich das Zitat im HTML nicht finden lässt, gibt es nichts – dann
 * bleibt es beim Textfeld.
 */
export function reopenRich(html: string | undefined, text: string): { html: string; text: string } | undefined {
  if (!html) return undefined;
  const doc = new DOMParser().parseFromString(`<body>${sanitizeRich(html)}</body>`, "text/html");
  const { quoted } = splitDraftText(text);
  if (quoted) {
    const flat = (s: string) => s.replace(/\s+/g, " ").trim();
    const head = flat(quoted.split("\n")[0]!);
    const quote = [...doc.body.querySelectorAll("blockquote")].reverse().find((q) => flat(q.previousElementSibling?.textContent ?? "") === head || flat(q.textContent ?? "").startsWith(head));
    if (!quote) return undefined;
    const before = quote.previousElementSibling;
    if (before && flat(before.textContent ?? "") === head) before.remove();
    while (quote.nextSibling) quote.nextSibling.remove();
    quote.remove();
  }
  // Die Hülle, in der der Entwurf gespeichert wurde, gehört nicht zum Text.
  const only = doc.body.childNodes.length === 1 ? doc.body.firstElementChild : null;
  const own = only?.tagName === "DIV" && [...only.children].some((c) => BLOCK.has(c.tagName)) ? only.innerHTML : doc.body.innerHTML;
  if (!hasFormatting(own)) return undefined;
  const plain = richToText(own);
  return { html: own, text: quoted ? `${plain}\n\n${quoted}` : plain };
}

/** Text ohne Formatierung als HTML fürs Schreibfeld: eine Zeile je `<div>`, leere Zeilen als `<div><br></div>`. */
export function textToRich(text: string): string {
  return text.replace(/\r\n?/g, "\n").split("\n").map((l) => `<div>${l ? esc(l) : "<br>"}</div>`).join("");
}

/**
 * Textfassung: Blöcke als Zeilen, Listen mit „- “ und „1. “, Zitate mit „> “, Links als „Text (Adresse)“. Für Text
 * ohne Formatierung ist das genau die Umkehrung von `textToRich`.
 */
export function richToText(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const lines: string[] = [];
  let line = "", open = false;
  const flush = () => { if (open) { lines.push(line); line = ""; open = false; } };
  const walk = (node: Node, prefix: string) => {
    if (node.nodeType === 3) { const t = (node.textContent ?? "").replace(/\u00a0/g, " "); if (t) { if (!open) line = prefix; line += t; open = true; } return; }
    if (node.nodeType !== 1) return;
    const el = node as Element, tag = el.tagName.toUpperCase();
    if (tag === "BR") {
      // Ein <br> als einziges Kind eines Blocks ist die leere Zeile selbst; sonst bricht es die Zeile um.
      if (!open) { line = prefix; open = true; }
      if (el.parentElement && BLOCK.has(el.parentElement.tagName.toUpperCase()) && el.parentElement.childNodes.length === 1) return;
      flush();
      return;
    }
    if (tag === "IMG") { if (!open) line = prefix; line += `[${el.getAttribute("alt") || "Image"}]`; open = true; return; }
    const block = BLOCK.has(tag);
    if (block) flush();
    if (tag === "UL" || tag === "OL") {
      let n = 0;
      for (const c of el.childNodes) {
        if (c.nodeType === 1 && (c as Element).tagName.toUpperCase() === "LI") { flush(); n++; walk(c, prefix + (tag === "OL" ? `${n}. ` : "- ")); flush(); }
        else walk(c, prefix);
      }
    } else if (tag === "BLOCKQUOTE") {
      for (const c of el.childNodes) walk(c, prefix + "> ");
    } else if (tag === "LI") {
      // Der Präfix der Liste gilt nur für die erste Zeile des Eintrags.
      let first = true;
      for (const c of el.childNodes) { walk(c, first ? prefix : " ".repeat(prefix.length)); if (open) first = false; }
    } else {
      for (const c of el.childNodes) walk(c, prefix);
      if (tag === "A") { const href = el.getAttribute("href") ?? "", label = el.textContent ?? ""; if (href && href !== label && href !== `mailto:${label}`) line += ` (${href})`; }
    }
    if (block) flush();
  };
  for (const c of doc.body.childNodes) walk(c, "");
  flush();
  return lines.join("\n").replace(/\s+$/, "");
}
