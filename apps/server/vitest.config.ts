// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Im gemeinsamen Lauf müssen alle Projekte derselben Gruppe das Worker-Limit aus vitest.all.config.ts teilen.
import { defineConfig } from "vitest/config";
import { bundledPackages, LongestFirst } from "../../scripts/vitest-packages.js";

export default defineConfig({
  plugins: [bundledPackages(["core", "brain", "sync", "editor", "ui", "design-tokens"])],
  test: { sequence: { sequencer: LongestFirst } },
});
