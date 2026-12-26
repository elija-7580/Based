// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { paint, painted } from "./nativePaint.js";

it("weiß auch bei hundert Bildern von jedem, was daraus wurde: Die Seite zeichnet sich nicht ohne Ende neu", async () => {
  const sources = Array.from({ length: 100 }, (_, i) => `paint:none:light:${i}`);
  let again = 0;
  await Promise.all(sources.map((s) => { expect(painted(s, () => again++)).toBeUndefined(); return paint(s); }));
  await Promise.resolve();
  expect(again).toBe(100);
  expect(sources.every((s) => "error" in (painted(s, () => again++) ?? {}))).toBe(true);
  expect(again).toBe(100);
});
