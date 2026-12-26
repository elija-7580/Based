// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Setzt die englischen Meldungen der Astryx-Bausteine („{count, plural, one {# line} other {# lines}}“) zusammen.
// Ersetzt im Bündel `intl-messageformat` samt Parser (vite.config.ts, Alias; ~33 kB im Startskript): Based zeigt nur
// die mitgelieferten englischen Texte, und die brauchen nur Platzhalter, number, plural und select. Alles andere
// wirft; icuMessage.test.ts vergleicht jede Meldung des Astryx-Katalogs mit dem Original.

type Value = string | number | bigint | boolean | null | undefined;
type Values = Record<string, Value>;
type Part =
  | { kind: "text"; text: string }
  | { kind: "pound" }
  | { kind: "arg"; name: string }
  | { kind: "number"; name: string; options: Intl.NumberFormatOptions }
  | { kind: "plural"; name: string; ordinal: boolean; cases: Map<string, Part[]> }
  | { kind: "select"; name: string; cases: Map<string, Part[]> };

const numberFormats = new Map<string, Intl.NumberFormat>();
const formatNumber = (locale: string, options: Intl.NumberFormatOptions, value: number | bigint) => {
  const key = `${locale} ${JSON.stringify(options)}`;
  let f = numberFormats.get(key);
  if (!f) numberFormats.set(key, f = new Intl.NumberFormat(locale, options));
  return f.format(value);
};

/** Zahlen-Kürzel hinter `::`, nur die beiden, die der Katalog benutzt. */
function skeleton(style: string): Intl.NumberFormatOptions {
  if (!style.startsWith("::")) throw new SyntaxError(`Unsupported number style: ${style}`);
  const options: Intl.NumberFormatOptions = {};
  for (const token of style.slice(2).trim().split(/\s+/)) {
    if (token === "group-off") options.useGrouping = false;
    else if (/^\.0+$/.test(token)) options.minimumFractionDigits = options.maximumFractionDigits = token.length - 1;
    else throw new SyntaxError(`Unsupported number skeleton: ${token}`);
  }
  return options;
}

function parse(message: string): Part[] {
  let at = 0;
  const fail = (): never => { throw new SyntaxError(`Unsupported message at ${at}: ${message}`); };
  const space = () => { while (/\s/.test(message[at] ?? "")) at++; };
  const until = (stop: RegExp) => { const from = at; while (at < message.length && !stop.test(message[at]!)) at++; return message.slice(from, at).trim(); };
  const expect = (c: string) => { if (message[at] !== c) fail(); at++; };

  const cases = (): Map<string, Part[]> => {
    const out = new Map<string, Part[]>();
    for (space(); message[at] !== "}"; space()) {
      const key = until(/[\s{}]/);
      space();
      if (!key || key.startsWith("offset:")) fail();
      expect("{");
      out.set(key, parts(true));
      expect("}");
    }
    if (!out.has("other")) fail();
    return out;
  };

  const argument = (): Part => {
    const name = until(/[,}]/);
    if (!/^\w+$/.test(name)) fail();
    if (message[at] === "}") { at++; return { kind: "arg", name }; }
    expect(",");
    const type = until(/[,}]/);
    let part: Part;
    if (type === "number") {
      if (message[at] === ",") { at++; part = { kind: "number", name, options: skeleton(until(/[}]/)) }; }
      else part = { kind: "number", name, options: {} };
    } else if (type === "plural" || type === "selectordinal") { expect(","); part = { kind: "plural", name, ordinal: type !== "plural", cases: cases() }; }
    else if (type === "select") { expect(","); part = { kind: "select", name, cases: cases() }; }
    else return fail();
    expect("}");
    return part;
  };

  /** Text und Platzhalter bis zum Ende bzw. bis zur schließenden Klammer; `#` zählt nur innerhalb einer Auswahl. */
  function parts(nested: boolean): Part[] {
    const out: Part[] = [];
    let text = "";
    const flush = () => { if (text) out.push({ kind: "text", text }); text = ""; };
    while (at < message.length) {
      const c = message[at]!;
      const next = message[at + 1] ?? "";
      if (c === "'" && next === "'") { text += "'"; at += 2; }
      else if (c === "'" && /[{}<>#]/.test(next)) fail();
      else if (c === "<" && /[a-z/]/i.test(next)) fail();
      else if (c === "{") { flush(); at++; out.push(argument()); }
      else if (c === "}") { if (!nested) fail(); break; }
      else if (c === "#" && nested) { flush(); at++; out.push({ kind: "pound" }); }
      else { text += c; at++; }
    }
    flush();
    return out;
  }
  return parts(false);
}

export default class MessageFormat {
  private readonly message: string;
  private readonly locale: string;
  private readonly parts: Part[];
  constructor(message: string, locale = "en") {
    this.message = message;
    this.locale = locale;
    this.parts = parse(message);
  }

  format = (values: Values = {}): string => this.write(this.parts, values, undefined);

  private write(parts: Part[], values: Values, counted: number | undefined): string {
    let out = "";
    for (const p of parts) {
      if (p.kind === "text") { out += p.text; continue; }
      if (p.kind === "pound") { if (counted !== undefined) out += formatNumber(this.locale, {}, counted); continue; }
      if (!(p.name in values)) throw new Error(`"${p.name}" was not provided to the message "${this.message}"`);
      const value = values[p.name];
      if (p.kind === "arg") out += typeof value === "number" || typeof value === "bigint" ? String(value) : value || "";
      else if (p.kind === "number") out += formatNumber(this.locale, p.options, value as number);
      else if (p.kind === "select") out += this.write(p.cases.get(String(value)) ?? p.cases.get("other")!, values, counted);
      else {
        const n = value as number;
        const rule = p.cases.get(`=${n}`) ?? p.cases.get(new Intl.PluralRules(this.locale, { type: p.ordinal ? "ordinal" : "cardinal" }).select(n)) ?? p.cases.get("other")!;
        out += this.write(rule, values, n);
      }
    }
    return out;
  }
}
