// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { decodeEntities } from "./html.js";

export const XML_LIMITS = { characters: 32 * 1024 * 1024, tokens: 1_000_000, depth: 256 } as const;

export interface XNode { name: string; attrs: Record<string, string>; children: XNode[]; text: string }

/** Minimaler XML-Leser (Elemente, Attribute, Text; keine DTD). Namen behalten das Präfix (`w:p`). */
export function parseXML(xml: string): XNode {
  if (xml.length > XML_LIMITS.characters) throw new Error("XML document is too large");
  let nodes = 0;
  const root: XNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XNode[] = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;
  // Immer am aktuellen Offset weiterlesen. Kommentare und CDATA sind Text, eine DTD ist kein Token.
  while (re.lastIndex < xml.length) {
    const m = re.exec(xml);
    if (!m) throw new Error("Invalid or unsupported XML declaration or element");
    if (++nodes > XML_LIMITS.tokens) throw new Error("Too many XML elements");
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) { top.children.push({ name: "#text", attrs: {}, children: [], text: m[1] }); continue; }
    if (m[6] !== undefined) { if (m[6].trim() !== "" || top.name === "w:t") top.children.push({ name: "#text", attrs: {}, children: [], text: decodeEntities(m[6]) }); continue; }
    if (m[3] === undefined) continue;
    if (m[2] === "/") { if (stack.length > 1) stack.pop(); continue; }
    if (stack.length > XML_LIMITS.depth) throw new Error("XML nesting is too deep");
    const attrs: Record<string, string> = Object.create(null);
    for (const a of (m[4] ?? "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decodeEntities(a[2] ?? a[3] ?? "");
    const node: XNode = { name: m[3], attrs, children: [], text: "" };
    top.children.push(node);
    if (m[5] !== "/") stack.push(node);
  }
  return root;
}
