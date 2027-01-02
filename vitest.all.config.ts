// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Alle Vitest-Pakete in einem Lauf (`pnpm test:unit`): ein gemeinsamer Vorrat an Prozessen statt je Paket einer, und
// kein Paket wartet auf ein anderes. `pnpm -r test` und `vitest run` im Paketordner bleiben, wie sie sind.
// Der Name ist Absicht: eine `vitest.config.ts` hier oben nähme Vitest auch für Pakete ohne eigene Einstellungen.
// Nicht dabei: die Tests mit `node --test` (apps/desktop, apps/mobile, apps/website), siehe `pnpm test:node`.
import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { LongestFirst } from "./scripts/vitest-packages.js";

export default defineConfig({
  test: {
    projects: ["packages/{core,brain,sync,editor,database-ui,ui,design-tokens}", "apps/{server,web,cli}", "scripts/notion-import"],
    // Im gemischten Lauf brauchen auch Importe und Sync-Tests CPU für eigene Threads.
    // Die sechs GitHub-Jobs verteilen die Dateien bereits auf getrennte Runner.
    maxWorkers: process.env.GITHUB_ACTIONS === "true" ? availableParallelism() : 2,
    sequence: { sequencer: LongestFirst },
  },
});
