// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Vite merkt sich jede Stildatei eines nachgeladenen Teils als erledigt, sobald es sie anfordert. Bricht das Laden ab (die App
// holt Teile still vorab), fragt es sie nie wieder an: Der Teil bleibt bis zum Neuladen ohne Gestaltung. Hier vergisst
// der Helfer eine gescheiterte Datei, und wer sie braucht, während sie noch lädt, wartet mit.
// Antwortet der Server gar nicht, gilt der Versuch nach `ATTEMPT_MS` als gescheitert. Sein <link> bleibt als `late` stehen:
// Kommt die Datei doch noch, gilt sie, auch für den Versuch, der inzwischen läuft.
import type { Plugin } from "vite";
import { ATTEMPT_MS } from "../src/shell/loadLimits.js";

const HELPER = "vite/preload-helper";

const WAIT = `let mine;
          return mine = seen[dep] = new Promise((res, rej) => {
            const forget = () => { clearTimeout(timer); if (seen[dep] === mine) delete seen[dep]; };
            const timer = setTimeout(() => { link.dataset.late = ""; forget(); rej(new Error("No answer for " + dep)); }, ${ATTEMPT_MS});
            const open = (waiting[dep] ??= new Set());
            open.add(() => { clearTimeout(timer); res(); });`;
const LOADED = `link.addEventListener("load", () => {
              delete link.dataset.late;
              seen[dep] = true;
              for (const done of open) done();
              open.clear();
            })`;

/** Stellen im Helfer von Vite 6. Fehlt eine, bricht der Bau ab, statt die Korrektur still zu verlieren. */
const CHANGES: readonly (readonly [RegExp, string])[] = [
  [/const seen = \{\};?/, "const seen = {}, waiting = {};"],
  [/if \(dep in seen\)\s*return;/, "if (dep in seen) return seen[dep];"],
  [/if \(link2\.href === dep && /, "if (link2.href === dep && !(\"late\" in link2.dataset) && "],
  [/document\.querySelector\(`link\[href="\$\{dep\}"\]/, "document.querySelector(`link[href=\"${dep}\"]:not([data-late])"],
  [/return new Promise\(\(res, rej\) => \{/, WAIT],
  [/link\.addEventListener\("load", res\)/, LOADED],
  [/\(\) => rej\(new Error\((`Unable to preload CSS for \$\{dep\}`)\)\)/, "() => { forget(); link.remove(); rej(new Error($1)); }"],
];

export function retryHelper(code: string): string {
  return CHANGES.reduce((out, [find, put]) => {
    if (!find.test(out)) throw new Error(`retry-styles.ts: Vite's preload helper changed, ${String(find)} not found.`);
    return out.replace(find, (_all, text: string) => put.replace("$1", text));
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
