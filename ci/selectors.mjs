// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Kleiner Leser für unsere CSS-Dateien: alle Selektoren einzeln, Verschachtelung aufgelöst (`&`). Nur für Wächter
// (css-speed.test.mjs), kein vollständiger CSS-Parser.

/** An `sep` teilen, aber nicht in Klammern oder Anführungszeichen. */
export function split(text, sep) {
  const out = [];
  let depth = 0, quote = "", from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (!depth && sep.includes(c)) { out.push(text.slice(from, i)); from = i + 1; }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Alle Selektoren einer Datei: `{ line, selector }`, je Teil einer Liste einer. */
export function selectors(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const out = [], stack = [];
  let head = 0, quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === ";") head = i + 1;
    else if (c === "}") { stack.pop(); head = i + 1; }
    else if (c === "{") {
      const raw = text.slice(head, i), prelude = raw.trim().replace(/\s+/g, " ");
      const parents = stack.at(-1) ?? [""];
      if (prelude.startsWith("@")) stack.push(/^@(media|supports|container|layer|scope|starting-style)/.test(prelude) ? parents : [""]);
      else {
        const line = text.slice(0, head + raw.length - raw.trimStart().length).split("\n").length;
        const own = parents.flatMap((p) => split(prelude, ",").map((s) => (p === "" ? s : s.includes("&") ? s.replaceAll("&", p) : /^[>+~]/.test(s) ? `${p} ${s}` : `${p} ${s}`)));
        for (const selector of own) out.push({ line, selector });
        stack.push(own);
      }
      head = i + 1;
    }
  }
  return out;
}

/** Einzelne Stücke eines Selektors von links nach rechts, ohne ihre Verbinder. */
export const compounds = (selector) => split(selector, " >+~");

/** Inhalt aller Klammern eines Pseudos entfernen: `.a:not(.b)` → `.a`. */
export function without(compound, pseudo) {
  let out = compound;
  for (let at; (at = out.search(new RegExp(`:${pseudo}\\(`))) >= 0;) {
    let depth = 0, end = at;
    for (; end < out.length; end++) { if (out[end] === "(") depth++; else if (out[end] === ")" && --depth === 0) break; }
    out = out.slice(0, at) + out.slice(end + 1);
  }
  return out;
}
