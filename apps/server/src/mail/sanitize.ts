// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: das HTML einer fremden Mail bereinigen, bevor es den Server verlässt. Skripte, Formulare, Rahmen, eingebettete
// Objekte, Ereignis-Attribute und `javascript:`-Adressen fallen weg; `cid:`-Bilder werden zu data:-Adressen; Links
// öffnen in einem neuen Fenster ohne Rückbezug. Die App zeigt das Ergebnis trotzdem nur in einem iframe mit `sandbox`
// und ohne Netz – das hier ist die erste von zwei Schranken. Bibliothek: sanitize-html (MIT), läuft ohne DOM.
import sanitizeHtml from "sanitize-html";

/** Ein eingebettetes Bild (Content-ID ohne spitze Klammern). */
export interface InlineImage { contentId: string; contentType: string; bytes: Uint8Array }

export interface SanitizeOptions {
  inline?: readonly InlineImage[] | undefined;
  /** Größtes einzelnes eingebettetes Bild (Standard 512 KiB). */
  maxInlineBytes?: number | undefined;
  /** Alle eingebetteten Bilder einer Mail zusammen (Standard 2 MiB). */
  maxInlineTotal?: number | undefined;
  /** Bilder aus dem Netz nur über https (für Signaturen: sie gehen an fremde Postfächer). */
  httpsImagesOnly?: boolean | undefined;
}

export interface SanitizedHtml {
  html: string;
  /** Es bleiben Bilder (oder Hintergründe), die aus dem Netz geladen würden. */
  remoteImages: boolean;
  /** Content-IDs, die als data: eingesetzt wurden. */
  inlined: string[];
}

export const MAX_INLINE_BYTES = 512 << 10;
export const MAX_INLINE_TOTAL = 2 << 20;

const TAGS = [
  "a", "abbr", "address", "article", "aside", "b", "bdi", "bdo", "big", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup",
  "dd", "del", "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header",
  "hr", "i", "img", "ins", "kbd", "li", "main", "mark", "nav", "ol", "p", "pre", "q", "s", "samp", "section", "small", "span", "strike", "strong",
  "style", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "time", "tr", "tt", "u", "ul", "var", "wbr",
];

const ATTRIBUTES = [
  "align", "alt", "bgcolor", "border", "cellpadding", "cellspacing", "class", "color", "colspan", "dir", "face", "height", "id", "lang", "role",
  "rowspan", "size", "span", "start", "style", "title", "type", "valign", "width",
];

const INLINE_TYPES = /^image\/(png|jpe?g|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon)$/i;

/**
 * CSS entschärfen (Stil-Attribute und `<style>`): keine `@import`, keine `expression()`/`behavior`/`-moz-binding`,
 * `url()` nur für http(s) – das lädt erst, wenn die App Bilder erlaubt – und für data:-Bilder. Nichts darf sich über
 * die Mail hinaus legen (`position: fixed`).
 */
export function scrubCss(css: string): { css: string; remote: boolean } {
  let remote = false;
  let out = css
    // Kommentare und Escapes zuerst: „u\72l(“ oder „@im/**/port“ dürfen die Prüfungen nicht umgehen.
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "")
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (_all, hex: string) => { const c = parseInt(hex, 16); return c > 0x1f && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : ""; })
    .replace(/\\/g, "")
    .replace(/(?:java|vb)script\s*:/gi, "")
    .replace(/@import\b[^;]*(?:;|$)/gi, "")
    .replace(/@font-face\s*\{[^}]*\}?/gi, "")
    .replace(/expression\s*\(/gi, "(")
    .replace(/(?:behavior|-moz-binding)\s*:[^;}]*/gi, "")
    .replace(/position\s*:\s*(?:fixed|sticky)/gi, "position: static")
    // In CSS hat „<“ nichts zu suchen (höchstens das alte „<!--“); so kann nichts aus dem Stil-Element ausbrechen.
    .replace(/</g, "");
  out = out.replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)?/gi, (_all, a?: string, b?: string, c?: string) => {
    const target = (a ?? b ?? c ?? "").trim();
    if (/^https?:\/\//i.test(target)) { remote = true; return `url("${target.replace(/["\\\n\r]/g, "")}")`; }
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(target)) return `url("${target.replace(/\s+/g, "")}")`;
    return "none";
  });
  return { css: out, remote };
}

const dataUrl = (image: InlineImage) => `data:${image.contentType.toLowerCase()};base64,${Buffer.from(image.bytes).toString("base64")}`;

/** HTML einer Mail bereinigen (siehe Kopf der Datei). Wirft nicht; aus kaputtem HTML wird, was sich retten lässt. */
export function sanitizeMailHtml(html: string, opts: SanitizeOptions = {}): SanitizedHtml {
  const maxOne = opts.maxInlineBytes ?? MAX_INLINE_BYTES, maxAll = opts.maxInlineTotal ?? MAX_INLINE_TOTAL;
  const images = new Map<string, InlineImage>();
  for (const i of opts.inline ?? []) images.set(i.contentId.replace(/^<|>$/g, "").toLowerCase(), i);
  const used = new Map<string, string>();
  let total = 0, remote = false;

  const inlineFor = (src: string): string | undefined => {
    let id = src.slice(4).trim();
    try { id = decodeURIComponent(id); } catch { /* so lassen */ }
    id = id.replace(/^<|>$/g, "").toLowerCase();
    const known = used.get(id);
    if (known) return known;
    const image = images.get(id);
    if (!image || !INLINE_TYPES.test(image.contentType) || image.bytes.byteLength > maxOne || total + image.bytes.byteLength > maxAll) return undefined;
    total += image.bytes.byteLength;
    const url = dataUrl(image);
    used.set(id, url);
    return url;
  };

  const clean = sanitizeHtml(html, {
    allowedTags: TAGS,
    // `<style>` ist erlaubt, sein Inhalt geht durch `scrubCss` (nach dem Bereinigen, unten).
    allowVulnerableTags: true,
    allowedAttributes: { "*": ATTRIBUTES, a: [...ATTRIBUTES, "href", "name", "target", "rel"], img: [...ATTRIBUTES, "src"], td: [...ATTRIBUTES, "background", "nowrap"], th: [...ATTRIBUTES, "background", "nowrap"], table: [...ATTRIBUTES, "background"], ol: [...ATTRIBUTES, "reversed"], time: [...ATTRIBUTES, "datetime"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https", "data"] },
    allowedSchemesAppliedToAttributes: ["href", "src", "background", "cite"],
    allowProtocolRelative: false,
    // Stile filtert `scrubCss`; die eingebaute Prüfung (postcss) verwirft sonst ganze Attribute.
    parseStyleAttributes: false,
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "textarea", "option", "noscript", "title", "select", "template", "object", "embed", "iframe", "frame", "frameset", "svg", "math", "audio", "video", "canvas"],
    transformTags: {
      "*": (tagName, attribs) => {
        const a = { ...attribs };
        if (a.style !== undefined) {
          const s = scrubCss(a.style);
          if (s.remote) remote = true;
          if (s.css.trim()) a.style = s.css; else delete a.style;
        }
        if (tagName === "img") {
          const src = (a.src ?? "").trim();
          if (/^cid:/i.test(src)) {
            const url = inlineFor(src);
            if (url) a.src = url; else delete a.src;
          } else if (/^data:/i.test(src)) {
            // data: nur für Rasterbilder (kein SVG – das kann Skripte tragen)
            if (!/^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i.test(src)) delete a.src;
          } else if (/^https?:\/\//i.test(src) && !(opts.httpsImagesOnly && !/^https:/i.test(src))) remote = true;
          else delete a.src;
        }
        if (tagName === "a") {
          if (a.href !== undefined && /^(?:https?:\/\/|mailto:|tel:)/i.test(a.href.trim())) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
          else { delete a.href; delete a.target; delete a.rel; }
        }
        if (a.background !== undefined) {
          if (/^https?:\/\//i.test(a.background.trim())) remote = true; else delete a.background;
        }
        return { tagName, attribs: a };
      },
    },
    // Bilder ohne (erlaubte) Quelle ganz weglassen
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
  });
  // Den Inhalt von `<style>` reicht sanitize-html unverändert durch – hier entschärfen.
  const styled = clean.replace(/<style>([\s\S]*?)<\/style>/gi, (_all, css: string) => {
    const s = scrubCss(css);
    if (s.remote) remote = true;
    return s.css.trim() ? `<style>${s.css}</style>` : "";
  });
  return { html: styled, remoteImages: remote, inlined: [...used.keys()] };
}
