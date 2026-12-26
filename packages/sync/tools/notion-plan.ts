// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vergleicht einen alten Notion-Import mit einem neuen Test-Workspace und schreibt einen Vorschlag (plan.json, plan.md).
// Beide Workspaces werden nur gelesen. Aufruf aus dem Projektordner:
//   packages/core/node_modules/.bin/tsx packages/sync/tools/notion-plan.ts --old <alt.sqlite> --new <neu.sqlite> \
//     --from 2026-11-16T10:45+01:00 --to 2026-11-16T11:15+01:00 --out <ordner>
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { planReimport } from "@based/core";
import { planMarkdown } from "./plan-report.js";
import { readWorkspace } from "./read-only.js";

const USAGE = `Compares an old Notion import with a new test workspace. Reads both, changes neither.

  notion-plan --old <based.sqlite> --new <based.sqlite> --from <time> --to <time> --out <folder>

  --old, --new   based.sqlite or .based.zip; use copies, or quit Based first
  --from, --to   when the old import ran, with time zone, e.g. 2026-11-16T10:45+01:00
  --out          folder for plan.json and plan.md (outside the repository; existing plans are not overwritten)`;

function time(name: string, s: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s) || Number.isNaN(Date.parse(s))) throw new Error(`--${name} needs a time with a time zone, e.g. 2026-11-16T10:45+01:00`);
  return Date.parse(s);
}

/** Nächster vorhandener Ordner, mit aufgelösten Verknüpfungen. */
function real(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  return join(real(dirname(path)), relative(dirname(path), path));
}

export function runPlan(argv: string[], log: (s: string) => void = console.log): void {
  const { values: v } = parseArgs({ args: argv, options: { old: { type: "string" }, new: { type: "string" }, from: { type: "string" }, to: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } } });
  if (v.help) { log(USAGE); return; }
  if (!v.old || !v.new || !v.from || !v.to || !v.out) throw new Error(USAGE);
  const window = { start: time("from", v.from), end: time("to", v.to) };
  if (window.start >= window.end) throw new Error("--from must be before --to.");
  if (real(resolve(v.old)) === real(resolve(v.new))) throw new Error("--old and --new are the same file.");
  const out = resolve(v.out), repo = realpathSync(fileURLToPath(new URL("../../../", import.meta.url)));
  // Der Plan enthält private Texte, das Repo ist öffentlich.
  const inside = relative(repo, real(out));
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))) throw new Error("--out must be outside the repository: the plan contains private text.");
  const files = { json: join(out, "plan.json"), md: join(out, "plan.md") };
  for (const f of Object.values(files)) if (existsSync(f)) throw new Error(`${f} already exists. Choose another folder.`);

  const started = performance.now();
  const old = readWorkspace(v.old), fresh = readWorkspace(v.new);
  const read = performance.now();
  const plan = planReimport({ old, fresh, window });
  const planned = performance.now();
  mkdirSync(out, { recursive: true, mode: 0o700 });
  writeFileSync(files.json, JSON.stringify(plan, null, 1) + "\n", { flag: "wx", mode: 0o600 });
  writeFileSync(files.md, planMarkdown(plan), { flag: "wx", mode: 0o600 });
  const total = { replaceable: 0, carryOver: 0, keep: 0, decide: 0 };
  for (const e of plan.entries) total[e.action] += 1;
  log(`${plan.entries.length} entries: ${total.replaceable} replaceable, ${total.carryOver} carry over, ${total.keep} keep, ${total.decide} to decide`);
  log(`Read in ${((read - started) / 1000).toFixed(1)} s, compared in ${((planned - read) / 1000).toFixed(1)} s`);
  for (const w of plan.warnings) log(`Warning: ${w.code}${w.count !== undefined ? ` (${w.count})` : ""}`);
  log(files.md);
  log(files.json);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    runPlan(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
