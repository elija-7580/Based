// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Alle Logo-Dateien kommen aus einer Geometrie (docs/design/logo/build.mjs). Wer eine Datei von Hand ändert oder die
// Geometrie ändert, ohne neu zu erzeugen, sieht es hier.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error Skript ohne Typen
import { GEOMETRY, outdated, walking } from "../../../docs/design/logo/build.mjs";
import { MARK } from "./components/logoTimeline.js";

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

describe("Logo-Dateien", () => {
  it("die SVG-Dateien sind aktuell", () => expect(outdated()).toEqual([]));

  it("das Symbol im Browser-Tab ist auch in Safaris dunkler Tableiste lesbar (weiße Kachel, eigener Dateiname)", () => {
    expect(read("apps/web/index.html")).toContain('href="/based-tab.svg"');
    const tab = read("apps/web/public/based-tab.svg");
    expect(tab).toContain('<rect width="100" height="100" rx="23" fill="#FFFFFF"/>');
    expect(tab).not.toContain("prefers-color-scheme");
  });

  it("Logo-Intro, Buchungsseite und die Anmeldung für AI-Apps zeichnen dasselbe Zeichen", () => {
    expect(MARK).toEqual(GEOMETRY);
    for (const file of ["apps/server/src/booking-page.ts", "apps/server/src/mcp-oauth.ts"]) expect(read(file), file).toContain(walking("currentColor"));
  });
});
