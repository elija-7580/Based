// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { defineConfig } from "vitest/config";
import { bundledPackages } from "../../scripts/vitest-packages.js";

export default defineConfig({ plugins: [bundledPackages(["core", "brain", "sync"])] });
