// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Rohes `React.lazy` merkt sich einen Fehlschlag bis zum Neuladen des Fensters und kennt keine Zeitgrenze. Nachgeladene
// Teile gehen deshalb durch lateView.tsx (`lazyView`, `part`, `sidePart`, `backgroundPart`).
const CORE = join("shell", "lateView.tsx");

test("nur der gemeinsame Kern ruft React.lazy", () => {
  const src = join(import.meta.dirname, "..");
  const raw = (readdirSync(src, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== CORE)
    .filter((file) => {
      const code = readFileSync(join(src, file), "utf8");
      return /\b(?:React\.)?lazy\s*(?:<[^()]*>)?\(/.test(code) || /import\s*\{[^}]*\blazy\b[^}]*\}\s*from\s*"react"/.test(code);
    });
  expect(raw).toEqual([]);
});
