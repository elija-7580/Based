#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Einstieg: lädt die TypeScript-Quellen über tsx (kein Build-Schritt nötig).
import { register } from "tsx/esm/api";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error("Node 22.13 or newer is needed (node:sqlite). This is " + process.versions.node + ".");
  process.exit(2);
}
register();
const { main } = await import("../src/import-main.ts");
process.exitCode = await main(process.argv.slice(2));
