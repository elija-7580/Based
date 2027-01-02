// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Alle Pakettests in einem Durchgang, ein Block je Paket.
import { readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
let failed = 0;
for (const name of readdirSync("packages").sort()) {
  const dir = `packages/${name}/test`;
  if (!existsSync(dir)) continue;
  console.log(`> @based/${name}`);
  const files = readdirSync(dir).filter((file) => file.endsWith(".test.mjs")).map((file) => `${dir}/${file}`);
  if (spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" }).status !== 0) failed++;
}
if (failed) process.exitCode = 1;
