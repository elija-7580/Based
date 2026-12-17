// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parseObjectLink, type ObjectLinkRef } from "@based/core";

/** Only destinations are references. A display label or URL is never an instruction to an agent. */
export function postLinks(text: string) {
  const links: ObjectLinkRef[] = [];
  const plain: string[] = [];
  const brackets: number[] = [];
  const spans = new Map<number, { end: number; url: string }>();
  const definitions = new Map<string, string>();
  const name = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
  for (const m of text.matchAll(/^ {0,3}\[([^\]\n]+)\]:[ \t]*(\S+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/gm)) {
    const label = name(m[1]!);
    if (!definitions.has(label)) definitions.set(label, m[2]!);
    spans.set(m.index, { end: m.index + m[0].length, url: "" });
  }
  // Match once rather than rescanning the rest of the comment for every unfinished link.
  const stack: number[] = [], closing = new Map<number, number>();
  const title = /(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')(?=\s*\))/y;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (stack.length && /\s/.test(text[i - 1]!)) {
      title.lastIndex = i;
      if (title.test(text)) { i = title.lastIndex - 1; continue; }
    }
    if (text[i] === "(") stack.push(i);
    else if (text[i] === ")" && stack.length) closing.set(stack.pop()!, i);
  }
  const reference = /\[([^\]\n]*)\]/y;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (text[i] === "[") brackets.push(i);
    if (text[i] !== "]") continue;
    const start = brackets.pop();
    if (start === undefined || spans.has(start)) continue;
    const end = closing.get(i + 1);
    if (end !== undefined) {
      const url = text.slice(i + 2, end).trim().split(/\s+/, 1)[0]!;
      spans.set(start, { end: end + 1, url });
      i = end;
    } else if (definitions.size) {
      reference.lastIndex = i + 1;
      const alias = reference.exec(text);
      const url = definitions.get(name(alias?.[1] || text.slice(start + 1, i)));
      if (url) spans.set(start, { end: alias ? reference.lastIndex : i + 1, url });
    }
  }
  const bare = /(?:based|https?|mailto):[^\s<>"']+/iy;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    let span = spans.get(i);
    if (!span) {
      if (i && /[\w/]/.test(text[i - 1]!)) continue;
      bare.lastIndex = i;
      const hit = bare.exec(text);
      if (!hit) continue;
      span = { end: bare.lastIndex, url: hit[0].replace(/[.,;:!?)\]}]+$/, "") };
    }
    const ref = parseObjectLink(span.url.replace(/^<|>$/g, ""));
    if (ref && ref.type !== "mail") links.push(ref);
    plain.push(text.slice(last, i));
    last = span.end;
    i = last - 1;
  }
  plain.push(text.slice(last));
  return { links, unlinked: plain.join(" ") };
}
