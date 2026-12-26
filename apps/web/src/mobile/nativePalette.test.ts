// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const at = (path: string) => readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");

it.each([
  ["SwiftUI", "apps/mobile/ios/App/Screens/Palette.swift", 31],
  ["Compose", "apps/android/app/src/main/java/com/friedrichulrich/based/ui/Look.kt", 30],
])("%s hat dieselben Farben wie tokens.json", (_, file, count) => {
  const values = new Map<string, string>();
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const { name, value } = node as { name?: string; value?: { light?: string; dark?: string } };
    if (name && value?.light && value.dark) values.set(name, `${value.light} ${value.dark}`.toUpperCase());
    Object.values(node).forEach(walk);
  };
  walk(JSON.parse(at("packages/design-tokens/tokens.json")));
  const drawn = [...at(file).matchAll(/pair\(0x(\w{6}), 0x(\w{6})\)[),]? \/\/ ([\w-]+)/g)];
  expect(drawn.length).toBe(count);
  for (const [, light, dark, name] of drawn) expect(`#${light} #${dark}`.toUpperCase(), name).toBe(values.get(name!));
});
