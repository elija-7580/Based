// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unit-Tests: alles aus vite.config.ts, dazu die Pakete als fertige Dateien. Der Build der App kennt das nicht.
import { mergeConfig, type ViteUserConfig } from "vitest/config";
import { bundledPackages } from "../../scripts/vitest-packages.js";
import app from "./vite.config.js";

export default mergeConfig(app as ViteUserConfig, { plugins: [bundledPackages(["core", "brain", "sync", "editor", "ui", "database-ui", "design-tokens"])] });
