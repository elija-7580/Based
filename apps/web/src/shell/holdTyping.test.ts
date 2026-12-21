// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { heldText } from "./holdTyping.js";

it("Aufgefangenes: ein Zeilenumbruch gilt nur in mehrzeiligen Feldern", () => {
  expect(heldText({ title: "Steuer" }, false)).toBe("Steuer");
  expect(heldText({ title: "Milch", body: "Brot" }, true)).toBe("Milch\nBrot");
  // Einzeilig: was nach Enter kam, gehört nicht an den Namen.
  expect(heldText({ title: "Steuer", body: "Miete" }, false)).toBe("Steuer");
});
