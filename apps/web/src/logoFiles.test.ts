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

  it("Logo-Intro, Buchungsseite und die Anmeldung für AI-Apps zeichnen dasselbe Zeichen", () => {
    expect(MARK).toEqual(GEOMETRY);
    for (const file of ["apps/server/src/booking-page.ts", "apps/server/src/mcp-oauth.ts"]) expect(read(file), file).toContain(walking("currentColor"));
  });
});
