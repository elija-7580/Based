// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { aboutPage, questionOnly } from "./phoneEvents.js";

it("nimmt nur den Seitenbezug weg, den Based angehängt hat (P1-050)", () => {
  expect(questionOnly(aboutPage("Warum?", "Plan [2026] (neu)", "based://page/p1"))).toBe("Warum?");
  const own = "Was meint er?\n\nAbout: [A](B)";
  expect(questionOnly(own)).toBe(own);
});
