// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Diese Teile braucht die Web-App schon im Startskript. Ein fester Import von zod (30 kB gzip) oder der Abfragen mit
// ihren Formeln (20 kB gzip) käme mit ihnen vor das erste Bild (apps/web/scripts/bundle-budget.mjs).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?"([^"]+)"/gm;

/** Alles, was eine Datei fest einbindet, auch über Umwege: Dateien relativ zu `src`, Pakete mit ihrem Namen. */
function reached(file: string, seen = new Set<string>()): Set<string> {
  const name = relative(src, file);
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const [, target] of readFileSync(file, "utf8").matchAll(IMPORT)) {
    if (!target!.startsWith(".")) { seen.add(target!); continue; }
    const next = join(dirname(file), target!.replace(/\.js$/, ".ts"));
    if (!existsSync(next)) throw new Error(`${name} imports ${target}, which was not found`);
    reached(next, seen);
  }
  return seen;
}

describe("Teile des Startskripts", () => {
  it.each(["json.ts", "query/days.ts", "store/trashed.ts"])("%s bindet weder zod noch Abfragen und Formeln ein", (file) => {
    const all = [...reached(join(src, file))];
    expect(all.filter((f) => f === "zod" || /^query\/(engine|calendar)|formula/.test(f))).toEqual([]);
  });

  // Der Store-Worker öffnet die Datei, zeigt die Gliederung und nimmt Änderungen an; rechnen lassen erst Agenten und Suche.
  it.each(["query/rows.ts", "store/database-ops.ts", "store/links.ts", "store/live.ts", "store/outline.ts", "store/pages.ts", "store/row-match-ops.ts"])(
    "%s bindet für den Start des Store-Workers weder Abfragen mit Formeln noch den HTML-Leser ein", (file) => {
      const all = [...reached(join(src, file))];
      expect(all.filter((f) => /^query\/(engine|formula)|^interop\/html/.test(f))).toEqual([]);
    });

  it("erkennt die Einbindung über Umwege", () => {
    expect(reached(join(src, "index.ts"))).toContain("zod");
  });
});
