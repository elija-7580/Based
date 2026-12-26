// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal-Werkzeug: HTML-Zeichen wie „&uuml;“ in vorhandenen Titeln und Texten auflösen.
import { decodeEntities, type Block, type Database } from "@based/core";

type Text = Block["text"];
/** Bleiben stehen, gleich wie geschrieben (`&amp;`, `&#38;`, `&#038;`): In Text über HTML meinen sie meistens sich selbst. */
const KEEP = new Set(["&", "<", ">"]);
/** Ein Tag im Text: das ist Quelltext, auch wenn der Block keiner ist. */
const TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i;
const ENTITY = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,9});/g;
/** Blöcke, in denen der Text Quelltext ist. */
export const CODE_TYPES = new Set(["code", "equation", "html", "embed", "mermaid"]);

export function decodeText(s: string): string {
  if (!s.includes("&") || TAG.test(s)) return s;
  // In einer Adresse ist „&copy;“ ein Teil der Adresse.
  return s.split(/(\S*:\/\/\S*)/).map((part, i) => i % 2 === 1 ? part : part.replace(ENTITY, (e) => {
    const c = decodeEntities(e);
    if (c === e || KEEP.has(c)) return e;
    const n = c.codePointAt(0)!;
    // Steuerzeichen und private Codes (Icon-Schriften) haben als Text keine Bedeutung.
    if (n < 0x20 || (n >= 0x7f && n < 0xa0) || (n >= 0xe000 && n <= 0xf8ff) || n >= 0xf0000 || n === 0xfffe || n === 0xffff) return e;
    return c;
  })).join("");
}

export function decodeRich(t: Text): Text {
  if (typeof t === "string") return decodeText(t);
  if (!Array.isArray(t)) return t;
  if (TAG.test(t.map((r) => r.t ?? "").join(""))) return t;
  return t.map((r) => (typeof r.t !== "string" || r.eq !== undefined || r.mention !== undefined || r.m?.c ? r : { ...r, t: decodeText(r.t) }));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export interface Fields { text?: Text; caption?: Text; cells?: NonNullable<Block["props"]>["cells"]; title?: Database["title"] }

/** Nur die Felder, die sich ändern. */
export function blockFix(b: Block): { before: Fields; after: Fields } | undefined {
  if (CODE_TYPES.has(b.type)) return undefined;
  const before: Fields = {}, after: Fields = {};
  const text = decodeRich(b.text);
  if (!same(text, b.text)) { before.text = b.text; after.text = text; }
  const caption = decodeRich(b.props?.caption);
  if (!same(caption, b.props?.caption)) { before.caption = b.props!.caption; after.caption = caption; }
  const cells = b.props?.cells?.map((c) => decodeRich(c)!);
  if (!same(cells, b.props?.cells)) { before.cells = b.props!.cells; after.cells = cells; }
  return Object.keys(after).length ? { before, after } : undefined;
}

export function databaseFix(d: Database): { before: Fields; after: Fields } | undefined {
  const title = decodeRich(d.title)!;
  return same(title, d.title) ? undefined : { before: { title: d.title }, after: { title } };
}

const FIELDS = ["text", "caption", "cells", "title"] as const;
type Rec = { props?: Record<string, unknown> } & Record<string, unknown>;
const get = (r: Rec, f: string) => (f === "caption" || f === "cells" ? r.props?.[f] : r[f]);

/** `to` einsetzen, aber nur, wenn alle Felder noch genau `from` sind (sonst hat inzwischen jemand geschrieben). */
export function swap<T extends object>(record: T, from: Fields, to: Fields): T | undefined {
  const r = structuredClone(record) as Rec;
  for (const f of FIELDS) {
    if (!(f in from)) continue;
    if (!same(get(r, f), from[f])) return undefined;
    if (f === "caption" || f === "cells") r.props = { ...r.props, [f]: to[f] };
    else r[f] = to[f];
  }
  return r as T;
}
