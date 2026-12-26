// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parseArgs } from "node:util";
import { RefusedError } from "./safety.js";
import { message, runImport } from "./run.js";
import { readToken, redactor } from "./token.js";
import { apiBase } from "./transport.js";

const usage = `Import a Notion workspace into a separate test workspace. Reads Notion, never writes to it,
and never touches your real Based workspace.

  node scripts/notion-import/bin/import.mjs --out NEW_FOLDER EXPORT.zip [PART-2.zip ...]
  node scripts/notion-import/bin/import.mjs --out FOLDER --resume

  --out FOLDER   New or empty folder for the test workspace, report and inventory
  --resume       Continue an interrupted run in FOLDER (same export files)
  --check        Only check folder, token, export and disk space
Exit code: 0 done, 1 failed, 2 refused, 3 paused (run again with --resume)`;

export async function main(argv: string[]): Promise<number> {
  let values: { out?: string; resume?: boolean; check?: boolean; help?: boolean }, zips: string[];
  try {
    ({ values, positionals: zips } = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: "string" }, resume: { type: "boolean" }, check: { type: "boolean" }, help: { type: "boolean", short: "h" } } }));
  } catch (e) { console.error(`${message(e)}\n\n${usage}`); return 2; }
  if (values.help) { console.log(usage); return 0; }
  if (values.out === undefined || (zips.length === 0 && !values.resume)) { console.error(usage); return 2; }
  // Alles, was dieser Prozess anlegt, gehört nur diesem Nutzer.
  process.umask(0o077);
  const abort = new AbortController();
  let asked = false;
  const onSignal = () => {
    if (asked) process.exit(130);
    asked = true;
    console.log("Stopping after the current step. Press Ctrl+C again to quit at once.");
    abort.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let clean = (t: string) => t;
  try {
    const base = apiBase(process.env.BASED_NOTION_TEST_API);
    const token = readToken();
    clean = redactor(token);
    const r = await runImport({ zips, out: values.out, resume: values.resume === true, check: values.check === true, token, apiBase: base, signal: abort.signal,
      log: (l) => console.log(`${new Date().toISOString().slice(11, 19)} ${l}`) });
    if (r.status === "checked") console.log("Ready. Run the same command without --check to start.");
    if (r.status !== "paused") return 0;
    console.log(`Paused. ${r.reason ?? ""} Continue with: --out ${JSON.stringify(r.dir)} --resume`);
    return 3;
  } catch (e) {
    console.error(clean(`${e instanceof RefusedError ? "Refused" : "Failed"}: ${message(e)}`));
    if (!(e instanceof RefusedError)) console.error("If the test import had started, continue with the same --out and --resume.");
    return e instanceof RefusedError ? 2 : 1;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}
