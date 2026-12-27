// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { readAmount } from "./AgentSettingsSection.js";

it("M204: ein getippter Betrag gilt mit Komma oder Punkt, Unlesbares wird nicht zu „keine Grenze“", () => {
  expect(["12,50", "12.5", " € 20 ", "0", "3 €"].map(readAmount)).toEqual([12.5, 12.5, 20, 0, 3]);
  expect(["", "  "].map(readAmount)).toEqual([null, null]);
  expect(["abc", "-5", "1.2.3", "12 13"].map(readAmount)).toEqual([undefined, undefined, undefined, undefined]);
});
