// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Darf dieser Stand als „Based Notes <version>“ hinausgehen? Erster Schritt von .github/workflows/release.yml:
//   node ci/release-check.mjs --version 1.0.0 --commit <sha>
// Ein Update lässt sich nicht zurückholen, installierte Kopien nehmen nur höhere Versionen. Deshalb vorher prüfen:
// Version größer als alle bisherigen, Notizen für genau diese Version, Commit auf main, Merge-Check dort grün.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const TAG_PREFIX = "stable-v";
export const CHECK_NAME = "Merge-Check (typecheck, lint, unit, Smoke, Beta)";

const parts = (v) => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(v)?.slice(1).map(Number);

/** Vergleicht zwei Versionen `x.y.z`. */
export function compare(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** Version des obersten Abschnitts der Notizen (`## 1.0.0` oder `## 1.0.0 – …`). */
export const notesVersion = (markdown) => /^## (\S+)/m.exec(markdown)?.[1];

/** Alles, was gegen die Veröffentlichung spricht (leer = darf hinaus). */
export function problems({ version, tags, notes, onMain, check }) {
  if (!parts(version)) return [`"${version}" is not a version like 1.2.3`];
  const out = [];
  const known = tags.filter((t) => t.startsWith(TAG_PREFIX)).map((t) => t.slice(TAG_PREFIX.length)).filter(parts);
  const newest = known.sort(compare).at(-1);
  if (newest && compare(version, newest) <= 0) out.push(`${version} is not newer than the last release ${newest}; installed copies would never see it`);
  const top = notesVersion(notes);
  if (top !== version) out.push(`the top section of docs/releases/RELEASE_NOTES.md is for ${top ?? "no version"}, not ${version}`);
  if (!onMain) out.push("the commit is not on main");
  if (check !== "success") out.push(`the check "${CHECK_NAME}" on this commit is ${check ?? "missing"}, not success; pick a commit where it is green or run CI on it`);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
  const version = arg("version") ?? "", commit = arg("commit") ?? "HEAD";
  const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
  const sha = git("rev-parse", `${commit}^{commit}`);
  let onMain = true;
  try { git("merge-base", "--is-ancestor", sha, "origin/main"); } catch { onMain = false; }
  const runs = JSON.parse(execFileSync("gh", ["api", "-X", "GET", `repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/check-runs`, "-f", `check_name=${CHECK_NAME}`], { encoding: "utf8" })).check_runs;
  // Mehrere Läufe auf demselben Commit: der neueste zählt.
  const check = runs.sort((a, b) => a.id - b.id).at(-1)?.conclusion ?? undefined;
  const found = problems({ version, tags: git("tag", "--list", `${TAG_PREFIX}*`).split("\n"), notes: readFileSync("docs/releases/RELEASE_NOTES.md", "utf8"), onMain, check });
  for (const p of found) console.log(`::error::${p}`);
  if (found.length) process.exit(1);
  console.log(`Based Notes ${version} from ${sha}: ready to build`);
}
