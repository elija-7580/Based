// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Das Theme-CSS ohne die Formen, die WebKit an jedem Element prüft (themeStyles.ts). Bricht nach einem Update von
// Astryx etwas davon, hat sich dort die Form der Regeln geändert.
import { generateThemeCSS } from "@astryxdesign/core/theme";
import { expect, test } from "vitest";
import { astryxThemes } from "./astryxTheme.js";
import { namedRoot, plainProse } from "./themeStyles.js";

const selectors = (css: string) => [...css.matchAll(/^\s*([^\s{}@][^{}]*?)\s*\{/gm)].map((m) => m[1]!);

for (const density of ["comfortable", "compact"] as const) {
  test(`Fließtext steht als Elementname, nicht in @scope (${density})`, () => {
    const css = generateThemeCSS(astryxThemes[density]).prose, plain = plainProse(css);
    expect(selectors(css).length).toBeGreaterThan(8);
    expect(plain).not.toMatch(/@scope|:where/);
    for (const s of selectors(plain)) expect(s).toMatch(/^[a-z][a-z0-9]*(, [a-z][a-z0-9]*)*$/);
    // Dieselben Regeln in derselben Reihenfolge, nur anders benannt
    expect(selectors(plain)).toEqual(selectors(css).map((s) => s.replace(/^:where\((.*)\)$/, "$1")));
    // Kein Außenabstand: den setzt styles.css in derselben Ebene mit gleichem Gewicht
    expect(plain).not.toMatch(/margin|padding/);
    expect(plain.split("{").length).toBe(plain.split("}").length);
  });

  test(`Die Wurzel des Themes steht unter ihrem Attribut (${density})`, () => {
    const theme = astryxThemes[density], css = generateThemeCSS(theme).component, named = namedRoot(css, theme.name);
    const roots = css.match(/^ {2}:scope \{/gm)!.length;
    expect(named).not.toContain(":scope");
    expect(named.split(`\n[data-astryx-theme="${theme.name}"] {`).length + Number(named.startsWith("[data-"))).toBe(roots + 1);
    expect(named).toContain(".astryx-button {");
    expect(named.split("{").length).toBe(css.split("{").length);
    expect(named.split("}").length).toBe(css.split("}").length);
  });
}
