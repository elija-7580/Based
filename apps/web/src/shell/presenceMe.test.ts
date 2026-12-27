// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { personOf, presenceName } from "@based/core";
import { presenceDevice } from "./presenceMe.js";

it("nennt anderen einen Namen, nie die ganze Adresse", () => {
  expect(personOf("ada.lovelace@example.com")).toBe("Ada Lovelace");
  expect(personOf("ada+based@example.com")).toBe("Ada");
  expect(personOf("émile_z@example.com")).toBe("Émile Z");
  expect(personOf("@example.com")).toBeUndefined();
  expect(personOf(undefined)).toBeUndefined();
});

it("kürzt den Gerätenamen der App, lässt Browser stehen", () => {
  expect(presenceDevice("Based on iPhone")).toBe("iPhone");
  expect(presenceDevice("Safari on Mac")).toBe("Safari on Mac");
});

it("zeigt Eingeladene mit ihrem Namen, auch wenn als Name nur die Adresse da ist", () => {
  expect(presenceName(" Anna-Lena Huber ")).toBe("Anna-Lena Huber");
  expect(presenceName("ada.lovelace@example.com")).toBe("Ada Lovelace");
  expect(presenceName("  ")).toBeUndefined();
  expect(presenceName("x".repeat(500))).toHaveLength(60);
});
