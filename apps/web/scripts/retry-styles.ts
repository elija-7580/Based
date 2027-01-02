// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Vite merkt sich jede Stildatei eines nachgeladenen Teils als erledigt, sobald es sie anfordert. Bricht das Laden ab (die App
// holt Teile still vorab), fragt es sie nie wieder an: Der Teil bleibt bis zum Neuladen ohne Gestaltung. Hier vergisst
// der Helfer eine gescheiterte Datei, und wer sie braucht, während sie noch lädt, wartet mit.
import type { Plugin } from "vite";

const HELPER = "vite/preload-helper";

/** Stellen im Helfer von Vite 6. Fehlt eine, bricht der Bau ab, statt die Korrektur still zu verlieren. */
const CHANGES: readonly (readonly [RegExp, string])[] = [
  [/if \(dep in seen\)\s*return;/, "if (dep in seen) return seen[dep];"],
  [/return new Promise\(\(res, rej\) => \{/, "return seen[dep] = new Promise((res, rej) => {"],
  [/\(\) => rej\(new Error\((`Unable to preload CSS for \$\{dep\}`)\)\)/, "() => { delete seen[dep]; link.remove(); rej(new Error($1)); }"],
];

export function retryHelper(code: string): string {
  return CHANGES.reduce((out, [find, put]) => {
    if (!find.test(out)) throw new Error(`retry-styles.ts: Vite's preload helper changed, ${String(find)} not found.`);
    return out.replace(find, put);
  }, code);
}

export function retryStyles(): Plugin {
  let found = false;
  return {
    name: "based-retry-styles",
    apply: "build",
    transform(code, id) {
      if (!id.includes(HELPER)) return;
      found = true;
      return { code: retryHelper(code), map: null };
    },
    buildEnd(error) {
      if (!error && !found) this.error("retry-styles.ts: Vite's preload helper was not found.");
    },
  };
}
