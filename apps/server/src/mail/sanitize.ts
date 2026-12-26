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
  /** Alle eingebetteten Bilder einer Mail zusammen, jedes Vorkommen gezählt (Standard 2 MiB). */
  maxInlineTotal?: number | undefined;
  /** Bilder und Hintergründe aus dem Netz nur über https (für Signaturen: sie gehen an fremde Postfächer). */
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
/** Größer wird kein bereinigtes HTML (Zeichen); darüber zeigt die App den Text. */
export const MAX_OUTPUT_CHARS = 8 << 20;
/** Tiefer verschachtelte Elemente fallen weg, ihr Text bleibt. Newsletter kommen auf einige Dutzend Ebenen. */
const MAX_DEPTH = 400;
/** So viele offene Elemente zugleich liest der Parser noch zügig; darüber wächst seine Zeit quadratisch. */
const MAX_OPEN = 20_000;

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
export function scrubCss(css: string, opts: { httpsOnly?: boolean | undefined } = {}): { css: string; remote: boolean } {
  let remote = false, out = css;
  // So oft, bis sich nichts mehr ändert.
  for (let round = 0; round < 6; round++) {
    const before = out;
    out = out
      // Kommentare und Escapes zuerst: „u\72l(“ oder „@im/**/port“ dürfen die Prüfungen nicht umgehen.
      .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "")
      .replace(/\\([0-9a-f]{1,6})\s?/gi, (_all, hex: string) => { const c = parseInt(hex, 16); return c > 0x1f && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : ""; })
      .replace(/\\/g, "")
      // In CSS hat „<“ nichts zu suchen (höchstens das alte „<!--“); so kann nichts aus dem Stil-Element ausbrechen.
      .replace(/<!--|-->|</g, "")
      .replace(/(?:java|vb)script\s*:/gi, "")
      .replace(/@import\b[^;]*(?:;|$)/gi, "")
      .replace(/@font-face\s*\{[^}]*\}?/gi, "")
      .replace(/expression\s*\(/gi, "(")
      .replace(/(?:behavior|-moz-binding)\s*:[^;}]*/gi, "")
      .replace(/position\s*:\s*(?:fixed|sticky)/gi, "position: static")
      // Bilder nur über url(); ein url() davor gilt weiter.
      .replace(/(?<![\w-])(?:-[a-z]+-)?(?:image-set|image|src)\s*\(/gi, "none(")
      .replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)?/gi, (_all, a?: string, b?: string, c?: string) => {
        const target = (a ?? b ?? c ?? "").trim();
        if ((opts.httpsOnly ? /^https:\/\//i : /^https?:\/\//i).test(target)) { remote = true; return `url("${target.replace(/["\\\n\r]/g, "")}")`; }
        if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(target)) return `url("${target.replace(/\s+/g, "")}")`;
        return "none";
      });
    if (out === before) return { css: out, remote };
  }
  // Nach so vielen Runden immer noch etwas zu entfernen: das ist kein Stil einer gewöhnlichen Mail.
  return { css: "", remote: false };
}

const dataUrl = (image: InlineImage) => `data:${image.contentType.toLowerCase()};base64,${Buffer.from(image.bytes).toString("base64")}`;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/** Bleiben mehr als `MAX_OPEN` Elemente offen? Grob gezählt; eine gewöhnliche Mail kommt nicht in die Nähe. */
function tooDeep(html: string): boolean {
  let open = 0;
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)/gi)) {
    if (m[1]) { if (open > 0) open--; } else if (!VOID.has(m[2]!.toLowerCase()) && ++open > MAX_OPEN) return true;
  }
  return false;
}

/** HTML einer Mail bereinigen (siehe Kopf der Datei). Wirft nicht; aus kaputtem HTML wird, was sich retten lässt. */
export function sanitizeMailHtml(html: string, opts: SanitizeOptions = {}): SanitizedHtml {
  if (tooDeep(html)) return { html: "", remoteImages: false, inlined: [] };
  const maxOne = opts.maxInlineBytes ?? MAX_INLINE_BYTES, maxAll = opts.maxInlineTotal ?? MAX_INLINE_TOTAL;
  const images = new Map<string, InlineImage>();
  for (const i of opts.inline ?? []) images.set(i.contentId.replace(/^<|>$/g, "").toLowerCase(), i);
  const used = new Map<string, string>();
  let total = 0, remote = false;

  const inlineFor = (src: string): string | undefined => {
    let id = src.slice(4).trim();
    try { id = decodeURIComponent(id); } catch { /* so lassen */ }
    id = id.replace(/^<|>$/g, "").toLowerCase();
    const image = images.get(id);
    if (!image || !INLINE_TYPES.test(image.contentType) || image.bytes.byteLength > maxOne || total + image.bytes.byteLength > maxAll) return undefined;
    // Dasselbe Bild steht jedes Mal ganz im HTML, also zählt es auch jedes Mal.
    total += image.bytes.byteLength;
    const url = used.get(id) ?? dataUrl(image);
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
    nestingLimit: MAX_DEPTH,
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "textarea", "option", "noscript", "title", "select", "template", "object", "embed", "iframe", "frame", "frameset", "svg", "math", "audio", "video", "canvas"],
    transformTags: {
      "*": (tagName, attribs) => {
        // Ohne Attribute: nur so erkennt der letzte Schritt jedes Stil-Element.
        if (tagName === "style") return { tagName, attribs: {} };
        const a = { ...attribs };
        if (a.style !== undefined) {
          const s = scrubCss(a.style, { httpsOnly: opts.httpsImagesOnly });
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
          if (/^https?:\/\//i.test(a.background.trim()) && !(opts.httpsImagesOnly && !/^https:/i.test(a.background.trim()))) remote = true; else delete a.background;
        }
        return { tagName, attribs: a };
      },
    },
    // Bilder ohne (erlaubte) Quelle ganz weglassen
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
  });
  // Den Inhalt von `<style>` reicht sanitize-html unverändert durch – hier entschärfen.
  const styled = clean.replace(/<style>([\s\S]*?)<\/style>/gi, (_all, css: string) => {
    const s = scrubCss(css, { httpsOnly: opts.httpsImagesOnly });
    if (s.remote) remote = true;
    return s.css.trim() ? `<style>${s.css}</style>` : "";
  });
  if (styled.length > MAX_OUTPUT_CHARS) return { html: "", remoteImages: false, inlined: [] };
  return { html: styled, remoteImages: remote, inlined: [...used.keys()] };
}
