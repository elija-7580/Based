// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Alle Logo-Dateien kommen aus einer Geometrie (docs/design/logo/build.mjs). Wer eine Datei von Hand ändert oder die
// Geometrie ändert, ohne neu zu erzeugen, sieht es hier.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error Skript ohne Typen
import { GEOMETRY, STROKE_PATH, outdated } from "../../../docs/design/logo/build.mjs";
import { MARK } from "./components/logoTimeline.js";

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

describe("Logo-Dateien", () => {
  it("die SVG-Dateien sind aktuell", () => expect(outdated()).toEqual([]));

  it("Logo-Intro, Buchungsseite und Website zeichnen dasselbe Zeichen", () => {
    expect(MARK).toEqual({ path: STROKE_PATH, stroke: GEOMETRY.stroke, dot: { x: GEOMETRY.cx, y: GEOMETRY.cy, radius: GEOMETRY.dot } });
    for (const file of ["apps/server/src/booking-page.ts", "apps/website/scripts/build.mjs"]) {
      expect(read(file), file).toContain(`d="${STROKE_PATH}"`);
      expect(read(file), file).toContain(`cx="${GEOMETRY.cx}" cy="${GEOMETRY.cy}" r="${GEOMETRY.dot}"`);
    }
  });
});
