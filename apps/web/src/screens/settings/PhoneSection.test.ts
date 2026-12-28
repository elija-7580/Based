// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { phoneGuide } from "./PhoneSection.js";

it("nennt in den Apps deren Gesten, nicht die der Leiste im Web", () => {
  const said = (native: boolean) => phoneGuide(native).flat().join(" ");
  expect(said(true)).toContain("Swipe left or right on Home");
  expect(said(true)).not.toContain("Agenda");
  expect(said(false)).toContain("Slide along the bar");
});
