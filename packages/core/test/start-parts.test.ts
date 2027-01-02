// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Diese Teile braucht die Web-App schon im Startskript. Ein fester Import von zod (30 kB gzip) oder der Abfragen mit
// ihren Formeln (20 kB gzip) käme mit ihnen vor das erste Bild (apps/web/scripts/bundle-budget.mjs).
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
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

const sourceOf = (from: string, target: string) => join(dirname(from), target.replace(/\.js$/, ".ts"));
/** Die Datei, in der `name` steht, wenn `file` ihn nur weiterreicht (`export *`); sonst `file` selbst. */
function home(file: string, name: string): string {
  const code = readFileSync(file, "utf8");
  if (new RegExp(`^export (?:async )?(?:function\\*?|const|let|class|interface|type|enum) ${name}\\b`, "m").test(code)) return file;
  for (const [, names, target] of code.matchAll(/^export \{([^}]*)\} from "(\.[^"]+)"/gm)) {
    const passed = names!.split(",").map((p) => p.trim().replace(/^type /, "").split(" as ")).find((p) => (p[1] ?? p[0]) === name);
    if (passed) return home(sourceOf(file, target!), passed[0]!);
  }
  for (const [, target] of code.matchAll(/^export \* from "(\.[^"]+)"/gm)) {
    const next = sourceOf(file, target!), found = home(next, name);
    if (found !== next || new RegExp(`\\b${name}\\b`).test(readFileSync(next, "utf8"))) return found;
  }
  return file;
}
/** Dateien, aus denen `file` wirklich etwas benutzt, auch über Umwege. Nur Weitergereichtes zählt nicht. */
function used(file: string, seen = new Set<string>()): Set<string> {
  const name = relative(src, file);
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const [, names, target] of readFileSync(file, "utf8").matchAll(/^import (?!type\b)([^"';]+?) from "(\.[^"]+)"/gm)) {
    const next = sourceOf(file, target!);
    // `import * as`: Auch was die Datei nur weiterreicht, ist darüber erreichbar.
    if (!names!.startsWith("{")) { for (const f of reached(next)) if (f.endsWith(".ts")) used(join(src, f), seen); continue; }
    for (const part of names!.replace(/[{}]/g, "").split(",").map((p) => p.trim())) {
      if (part && !part.startsWith("type ")) used(home(next, part.split(" as ")[0]!), seen);
    }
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

  // database-ops.ts reicht Ansichten und Aufgaben-Tracker nur weiter. Der Start trägt sie erst, wenn er etwas daraus benutzt.
  it.each(["query/rows.ts", "store/database-ops.ts", "store/links.ts", "store/live.ts", "store/outline.ts", "store/pages.ts", "store/row-match-ops.ts"])(
    "%s benutzt für den Start des Store-Workers weder Ansichten noch Aufgaben-Tracker", (file) => {
      expect([...used(join(src, file))].filter((f) => /^store\/database-(views|tasks)/.test(f))).toEqual([]);
    });

  // Der Abgleich lädt das Zusammenlegen nach (`@based/core/sub-items-unite`); ein fester Export nähme es wieder in den Start.
  it("das Zusammenlegen doppelter Unterzeilen-Paare steht nicht im Paket-Einstieg", () => {
    expect([...reached(join(src, "index.ts"))]).not.toContain("store/sub-items-unite.ts");
  });

  it("erkennt benutzte Ansichten und Tracker auch hinter database-ops.ts", () => {
    expect(used(join(src, "store/template-gallery.ts"))).toContain("store/database-views.ts");
    expect(used(join(src, "store/database-views.ts"))).toContain("store/database-tasks.ts");
  });

  it("erkennt auch umbenannt Weitergereichtes und `import * as`", () => {
    const dir = mkdtempSync(join(tmpdir(), "based-start-parts-"));
    try {
      const write = (name: string, code: string) => { writeFileSync(join(dir, name), code); return join(dir, name); };
      write("views.ts", "export function addView() {}\n");
      write("ops.ts", 'export { addView as createView } from "./views.js";\nexport function addRow() {}\n');
      const files = (code: string) => [...used(write("start.ts", code))].map((f) => basename(f));
      expect(files('import { createView } from "./ops.js";\n')).toContain("views.ts");
      expect(files('import * as ops from "./ops.js";\n')).toContain("views.ts");
      expect(files('import { addRow } from "./ops.js";\n')).not.toContain("views.ts");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("erkennt die Einbindung über Umwege", () => {
    expect(reached(join(src, "index.ts"))).toContain("zod");
  });
});
