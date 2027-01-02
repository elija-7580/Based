// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Darf dieser Stand als „Based Next“ hinausgehen? Erster Schritt von .github/workflows/desktop.yml:
//   node ci/next-check.mjs --commit <sha> [--manual]
// und des Server-Pakets (.github/workflows/server-package.yml), dort mit dem zuletzt veröffentlichten Commit:
//   node ci/next-check.mjs --commit <sha> [--manual] --line server [--last <sha>]
// Installierte Kopien bieten jedes neue Release von selbst an. Deshalb nur Stände von main, deren voller Testlauf grün
// ist, und nie ein älterer als der zuletzt veröffentlichte (der bekäme sonst trotzdem die höhere Nummer).
// Schreibt build=true|false nach GITHUB_OUTPUT. Von Hand ist ein unpassender Stand ein Fehler, sonst nur ein Hinweis.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

/** Job in ci.yml, der nur nach einem vollen, grünen Lauf grün ist (nicht bei „only“). */
export const FULL_RUN = "Status (ts/status.txt)";

/** Was in der Mac-App steckt. Ändert sich davon nichts, braucht es keinen neuen Bau. */
const APP = [/^apps\/(web|desktop)\//, /^apps\/server\/(src\/|package\.json$)/, /^packages\//, /^pnpm-lock\.yaml$/, /^\.github\/workflows\/desktop\.yml$/];
export const inApp = (files) => files.some((f) => APP.some((p) => p.test(f)));

/** Was im Server-Paket steckt (ci/server-package.mjs): Quelle des Images und die Web-App. */
const SERVER = [/^apps\/web\//, /^apps\/server\/(src\/|scripts\/|package\.json$)/, /^packages\//, /^deploy\/[^/]+$/, /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.base\.json)$/];
export const inServer = (files) => files.some((f) => SERVER.some((p) => p.test(f)));

/** Neuestes Release-Tag `next-<x.y.z>`, ohne `next-latest`. */
export function newestTag(tags) {
  const nums = (t) => t.slice(5).split(".").map(Number);
  return tags.filter((t) => /^next-\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => { const x = nums(a), y = nums(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; }).at(-1);
}

/**
 * Ergebnis des neuesten vollen Laufs auf einem Commit: `runs` sind Läufe von ci.yml mit dem Ergebnis des Jobs FULL_RUN
 * (`full`). Pull Requests prüfen weniger Fälle, abgebrochene Läufe sagen nichts: beide zählen nicht.
 */
export function fullResult(runs) {
  return runs.filter((r) => r.event !== "pull_request" && (r.full === "success" || r.full === "failure") && r.conclusion !== "cancelled")
    .sort((a, b) => a.id - b.id).at(-1)?.full;
}

/** Alles, was gegen den Bau spricht (leer = bauen und veröffentlichen). */
export function problems({ onMain, full, last, relation, changed, manual }) {
  const out = [];
  if (!onMain) out.push("the commit is not on main");
  if (full !== "success") out.push(`the full test run on this commit is ${full ?? "missing"}, not success`);
  if (relation === "older") out.push(`the commit is not newer than the last release ${last}`);
  // Von Hand darf derselbe Stand noch einmal gebaut werden, etwa mit neuem Zertifikat.
  else if (last && !manual && !changed) out.push(`nothing in the app changed since ${last}`);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
  const manual = process.argv.includes("--manual");
  const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 26 }).trim();
  const contains = (older, newer) => { try { git("merge-base", "--is-ancestor", older, newer); return true; } catch { return false; } };
  const api = (path) => JSON.parse(execFileSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`], { encoding: "utf8", maxBuffer: 1 << 26 }));

  const sha = git("rev-parse", "--verify", "--end-of-options", `${arg("commit")}^{commit}`);
  const result = () => fullResult(api(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=50`).workflow_runs
    .filter((r) => r.event !== "pull_request" && r.conclusion && r.conclusion !== "cancelled")
    .map((r) => ({ id: r.id, event: r.event, conclusion: r.conclusion, full: api(`actions/runs/${r.id}/jobs?per_page=100`).jobs.find((j) => j.name === FULL_RUN)?.conclusion })));
  // Gleich nach dem Ende eines Laufs kennt die Liste von GitHub das Ergebnis manchmal noch nicht.
  let full = result();
  for (let i = 0; i < 3 && !full && !manual; i++) { await new Promise((r) => setTimeout(r, 20_000)); full = result(); }
  const server = arg("line") === "server";
  const last = server ? arg("last") || undefined : newestTag(git("tag", "--list", "next-*").split("\n"));
  const relation = last && !contains(last, sha) ? "older" : "newer";
  const changed = !last || (relation === "newer" && (server ? inServer : inApp)(git("diff", "--name-only", last, sha).split("\n")));
  const found = problems({ onMain: contains(sha, "origin/main"), full, last, relation, changed, manual });

  for (const p of found) console.log(`::${manual ? "error" : "notice"}::${p}`);
  if (!found.length) console.log(`${server ? "Server package" : "Based Next"} from ${sha}: ready to build`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `build=${!found.length}\ncommit=${sha}\n`);
  if (found.length && manual) process.exit(1);
}
