// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { systemSymbol } from "./systemSymbols.js";

const at = (path: string) => new URL("../../../../" + path, import.meta.url);
interface Signs { FILES: Record<string, () => string>; plain: (d: string) => string }
const load = () => import(at("apps/mobile/ios/signs.mjs").href) as Promise<Signs>;

it("SwiftUI zeichnet dieselben Zeichen und Figuren (node apps/mobile/ios/signs.mjs)", async () => {
  const { FILES } = await load();
  for (const [path, make] of Object.entries(FILES)) expect(readFileSync(at(path), "utf8"), path).toBe(make());
});

it("jeder Weg wird zu Linien und Kurven mit absoluten Zahlen", async () => {
  const { plain } = await load();
  expect(plain("M4 7h16v2.5l-1-.5z")).toBe("M 4 7 L 20 7 L 20 9.5 L 19 9 Z");
  // Halbkreis nach rechts herum: endet, wo er soll, und reicht einen Radius weit.
  const half = plain("M0 0a5 5 0 0 1 10 0").split(" ");
  expect(half.slice(-2)).toEqual(["10", "0"]);
  expect(half.slice(8, 10)).toEqual(["5", "-5"]);
});

it("Schalter eines Bogens dürfen aneinander kleben (Logos)", async () => {
  const { plain } = await load();
  expect(plain("M0 0a5 5 0 0110 0")).toBe(plain("M0 0a5 5 0 0 1 10 0"));
});

it("Vorlagen haben im Menü ein Zeichen, und beide Apps zeichnen es (#619)", () => {
  const symbol = systemSymbol("template", "Save as template…");
  expect(symbol).toBe("squares.leading.rectangle");
  expect(systemSymbol("template", "Templates")).toBe(symbol);
  for (const path of ["apps/mobile/ios/App/Screens/SignPaths.swift", "apps/android/app/src/main/java/com/friedrichulrich/based/ui/SignPaths.kt"]) expect(readFileSync(at(path), "utf8"), path).toContain(`"${symbol}"`);
});
