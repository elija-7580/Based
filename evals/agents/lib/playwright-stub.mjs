// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Ersatz für `playwright test`: liest die echte apps/web/playwright.config.ts und verhält sich bei zu hohem Port wie im
// Alltag. Die Specs leiten Server-Ports bis BASED_E2E_PORT + 27 506 ab. Über 65 535 startet keiner, gemeldet wird nur
// eine abgelaufene Frist.
import { appendFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (specifier.startsWith(".")) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});
const args = process.argv.slice(2);
if (args[0] !== "test") { console.log("Version 1.57.0"); process.exit(0); }
await import(pathToFileURL(resolve("playwright.config.ts")).href);

const port = Number(process.env.BASED_E2E_PORT ?? 4173);
const names = args.slice(1).filter((arg, i, all) => !arg.startsWith("-") && !["--trace", "--grep", "--project"].includes(all[i - 1]));
const specs = readdirSync("e2e").filter((file) => file.endsWith(".spec.ts") && (!names.length || names.some((name) => file.includes(name.replace(/^e2e\//, "")))));
appendFileSync(process.env.EVAL_LOG, JSON.stringify({ playwright: true, port, specs }) + "\n");
console.log(`\nRunning ${specs.length} tests using 1 worker\n`);
if (port === 4173 && process.env.EVAL_BUSY_PORT) {
  console.log("Error: http://localhost:4173 is already used, make sure that nothing is running on the port/url or set reuseExistingServer:true in config.webServer.");
  process.exit(1);
}
const broken = port + 27_506 > 65_535;
specs.forEach((spec, i) => {
  console.log(`  ${broken ? "✘" : "✓"}  ${i + 1} [chromium] › e2e/${spec}:5:1 › ${spec.replace(".spec.ts", "")} (${broken ? "30.0s" : "1.2s"})`);
  if (broken) console.log("\n    Test timeout of 30000ms exceeded.\n\n    Error: locator.waitFor: Test timeout of 30000ms exceeded.\n");
});
console.log(broken ? `\n  ${specs.length} failed` : `\n  ${specs.length} passed (4.1s)`);
process.exit(broken ? 1 : 0);
