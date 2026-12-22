// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Formatierter Text beim Schreiben (Maßstab Apple Mail: fett, kursiv, unterstrichen, Listen, Links, Zitat). Das
// Schreibfeld ist ein `contenteditable`; was es enthält, läuft hier durch eine enge Erlaubnisliste, bevor es im Entwurf
// landet (der Server bereinigt beim Senden noch einmal). Daneben steht immer eine Textfassung, die ohne HTML lesbar ist.

/** Erlaubte Elemente; alles andere wird ausgepackt (Inhalt bleibt), Skripte und Stile fallen ganz weg. */
const KEEP = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "A", "UL", "OL", "LI", "BR", "DIV", "P", "BLOCKQUOTE"]);
const DROP = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "TITLE", "HEAD", "SVG", "MATH", "FORM", "INPUT", "BUTTON", "TEXTAREA", "SELECT"]);
const BLOCK = new Set(["DIV", "P", "LI", "UL", "OL", "BLOCKQUOTE"]);
const MARKS = "b,strong,i,em,u,s,strike,a,ul,ol,blockquote";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]!);

/** Nur http, https und mailto; alles andere (javascript:, data:) ist kein Link. */
export function safeHref(raw: string | null): string | undefined {
  const href = (raw ?? "").trim();
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : undefined;
}

function clean(node: Node, doc: Document): Node[] {
  if (node.nodeType === 3) return [doc.createTextNode(node.textContent ?? "")];
  if (node.nodeType !== 1) return [];
  const el = node as Element, tag = el.tagName.toUpperCase();
  if (DROP.has(tag)) return [];
  const kids = [...el.childNodes].flatMap((c) => clean(c, doc));
  if (!KEEP.has(tag)) return kids;
  if (tag === "A") {
    const href = safeHref(el.getAttribute("href"));
    if (!href) return kids;
    const a = doc.createElement("a");
    a.setAttribute("href", href);
    a.append(...kids);
    return [a];
  }
  const out = doc.createElement(tag === "STRIKE" ? "s" : tag.toLowerCase());
  out.append(...kids);
  return [out];
}

/** HTML aus dem Schreibfeld (oder der Zwischenablage) auf die erlaubten Elemente bringen; Attribute außer `href` fallen weg. */
export function sanitizeRich(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const box = doc.createElement("div");
  box.append(...[...doc.body.childNodes].flatMap((c) => clean(c, doc)));
  return box.innerHTML;
}

/** Trägt das HTML überhaupt Formatierung (sonst reicht der Text)? */
export function hasFormatting(html: string): boolean {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  return !!doc.body.querySelector(MARKS);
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
