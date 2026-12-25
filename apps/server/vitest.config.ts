// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Server-Tests warten viel (echte Server, IMAP, Neustarts) und rechnen wenig: mehr Prozesse als Kerne.
import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { bundledPackages, LongestFirst } from "../../scripts/vitest-packages.js";

export default defineConfig({
  plugins: [bundledPackages(["core", "brain", "sync", "editor", "ui", "design-tokens"])],
  test: { maxWorkers: availableParallelism() + 2, sequence: { sequencer: LongestFirst } },
});
