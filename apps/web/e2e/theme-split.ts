// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readFileSync } from "node:fs";

/** Spec-Datei → Titel (mit Gruppen), „{theme}“ steht für light oder dark. */
export type ThemeSplit = Record<string, string[]>;

export const themeSplit = JSON.parse(readFileSync(new URL("../../../ci/e2e-theme-split.json", import.meta.url), "utf8")) as ThemeSplit;

/**
 * Tests, die in beiden Designs denselben Ablauf prüfen und keine Farbe: in Pull Requests läuft jeder zweimal statt
 * viermal, hell in Chromium und dunkel in WebKit. Auf main und lokal laufen alle vier. Das Ergebnis ist das Muster für
 * `grepInvert` des Browsers. Playwright vergleicht es mit „<Projekt> <Datei> <Gruppen und Titel> <Tags>“.
 */
export function otherTheme(browser: "chromium" | "webkit", split: ThemeSplit = themeSplit): RegExp {
  const skipped = browser === "chromium" ? "dark" : "light";
  const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const files = Object.entries(split).map(([file, titles]) =>
    `${quote(file)} (?:${titles.map((t) => quote(t.replace("{theme}", skipped))).join("|")})`);
  return new RegExp(`(?:^|[ /])(?:${files.join("|")})(?: @\\S+)*\\s*$`);
}
