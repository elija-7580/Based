// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das CSS des Astryx-Themes in einer Form, die WebKit nicht bei jedem Element bremst (26.12.2026). Astryx legt die
// Regeln für Fließtext als `@scope (…) { :where(h1) { … } }` an. WebKit sortiert Regeln nach dem Namen rechts im
// Selektor; `:where(h1)` und `:scope` haben dort keinen, also prüft es alle dreizehn an jedem Element der App und läuft
// dafür jedes Mal zum Anfang des Dokuments. Auf einer Seite mit 2 000 Blöcken war das ein Drittel der Stilrechnung.

/**
 * Fließtext: dieselben Regeln als schlichte Elementnamen. Sie zählen damit (0,0,1) statt 0, bleiben aber in
 * `@layer reset`: Dort setzt sonst nur styles.css etwas an denselben Elementen, und zwar allein den Außenabstand.
 */
export function plainProse(css: string): string {
  return css.replace(/^@scope [^{]*\{\n/, "").replace(/\n\}\s*$/, "").replace(/:where\(([a-z0-9, ]+)\)/g, "$1");
}

/** Bausteine: `:scope` steht unter dem Attribut der Wurzel statt im `@scope`; der Rest bleibt, wie er ist. */
export function namedRoot(css: string, theme: string): string {
  const roots: string[] = [];
  const rest = css.replace(/^ {2}:scope (\{[^{}]*\})\n*/gm, (_, body: string) => { roots.push(`[data-astryx-theme="${theme}"] ${body}`); return ""; });
  return [...roots, rest].join("\n");
}

/** Beide Teile des Theme-CSS in dieser Form. Der Bau setzt sie ein (scripts/astryx-theme.ts), `<Theme>` legt sie ins Dokument. */
export function fastThemeCss(css: { prose: string; component: string }, theme: string): { prose: string; component: string } {
  return { prose: plainProse(css.prose), component: namedRoot(css.component, theme) };
}
