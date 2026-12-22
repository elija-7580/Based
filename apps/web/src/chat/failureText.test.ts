// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { failureText } from "./failureText.js";

it("erklärt fehlende Verbindung in allen drei Browsern und lässt Anbieterfehler stehen", () => {
  for (const raw of ["Failed to fetch", "TypeError: Load failed", "NetworkError when attempting to fetch resource."]) {
    expect(failureText(raw)).toContain("Couldn’t reach the model");
  }
  expect(failureText("HTTP 529: Overloaded")).toBe("HTTP 529: Overloaded");
});
