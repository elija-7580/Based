// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import MessageFormat from "./icuMessage.js";

const require = createRequire(import.meta.url);
const core = dirname(dirname(realpathSync(require.resolve("@astryxdesign/core"))));
const original = (await import(/* @vite-ignore */ pathToFileURL(createRequire(join(core, "package.json")).resolve("intl-messageformat")).href)) as { default: new (message: string, locale: string) => { format(values: Record<string, unknown>): unknown } };
const catalog = JSON.parse(readFileSync(join(core, "locales/en.json"), "utf8")) as Record<string, string | { defaultMessage: string }>;
const messages = Object.values(catalog).map((m) => (typeof m === "string" ? m : m.defaultMessage));

/** Jeden Namen einer Meldung mit Zahlen und mit den Fällen ihrer Auswahl füllen. */
function samples(message: string): Record<string, unknown>[] {
  const names = [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1]!))];
  const words = [...new Set([...message.matchAll(/(\w+)\s*\{/g)].map((m) => m[1]!)), "etwas"];
  const all = [0, 1, 2, 1234.56, ...words].map((v) => Object.fromEntries(names.map((n) => [n, v])));
  // Zahlenfelder bekommen nie Wörter (das Original gäbe „NaN“ aus, Astryx tut es nicht)
  const numeric = new Set([...message.matchAll(/\{\s*(\w+)\s*,\s*(?:number|plural)/g)].map((m) => m[1]!));
  return all.map((s) => Object.fromEntries(Object.entries(s).map(([n, v]) => [n, numeric.has(n) && typeof v !== "number" ? 3 : v])));
}

describe("Meldungen der Astryx-Bausteine", () => {
  it("setzt jede Meldung des Katalogs zusammen wie intl-messageformat", () => {
    expect(messages.length).toBeGreaterThan(500);
    let compared = 0;
    for (const m of messages) for (const v of samples(m)) {
      expect(new MessageFormat(m, "en").format(v as never), `${m} ${JSON.stringify(v)}`).toBe(new original.default(m, "en").format(v));
      compared++;
    }
    expect(compared).toBeGreaterThan(3000);
  });

  it("wirft bei fehlenden Werten und bei Formen, die es nicht kennt", () => {
    expect(() => new MessageFormat("{a}").format({})).toThrow(/not provided/);
    for (const m of ["{d, date}", "{n, number, percent}", "<b>x</b>", "{n, plural, one {x}}", "{a", "a}", "'{a}'"]) expect(() => new MessageFormat(m), m).toThrow();
  });
});
