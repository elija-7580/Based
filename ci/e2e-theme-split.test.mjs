// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// ci/e2e-theme-split.json: Was ein Browser im Pull Request auslässt, läuft im anderen Browser und im anderen Design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function list(split) {
  const r = spawnSync("pnpm", ["--filter", "@based/web", "exec", "playwright", "test", "--list"], {
    cwd: root, encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, BASED_THEME_SPLIT: split },
  });
  assert.equal(r.status, 0, r.stderr);
  // Die Zeile gehört zur Stelle im Code, nicht zum Fall
  return new Set(r.stdout.split("\n").filter((l) => /^ {2}\[/.test(l)).map((l) => l.trim().replace(/:\d+:\d+ › /, " › ")));
}

test("kein Fall fällt ganz weg: der andere Browser prüft ihn, der eigene prüft das andere Design", () => {
  const all = list(""), some = list("1");
  const left = [...all].filter((t) => !some.has(t));
  assert.ok(left.length > 300, `nur ${left.length} Fälle verteilt`);
  for (const t of left) {
    const chromium = t.startsWith("[chromium]");
    const [own, other] = chromium ? ["dark", "light"] : ["light", "dark"];
    const browser = chromium ? t.replace("[chromium]", "[webkit]") : t.replace("[webkit]", "[chromium]");
    const theme = [...t.matchAll(new RegExp(`\\b${own}\\b`, "g"))].map((m) => t.slice(0, m.index) + other + t.slice(m.index + own.length));
    assert.ok(some.has(browser), `im anderen Browser fehlt: ${t}`);
    assert.ok(theme.some((x) => some.has(x)), `das andere Design fehlt: ${t}`);
  }
});

// Nach PR 508: mail-apple.spec.ts legte die Mails nur im hellen Durchgang an, der dunkle fand in WebKit nichts vor.
test("verteilte Tests hängen nicht vom anderen Design ab und prüfen darin nichts Eigenes", () => {
  const split = JSON.parse(readFileSync(join(root, "ci/e2e-theme-split.json"), "utf8"));
  for (const file of Object.keys(split)) {
    const code = readFileSync(join(root, "apps/web/e2e", file), "utf8");
    assert.doesNotMatch(code, /mode:\s*"serial"|describe\.serial|beforeAll\(/, `${file}: Tests teilen sich einen Zustand`);
    // Nur Fotos dürfen sich nach dem Design richten.
    const own = code.split("\n").filter((l) => /\b(?:theme|t) [!=]== "(?:light|dark)"/.test(l) && !/shots|SCREENSHOTS/.test(l));
    assert.deepEqual(own, [], `${file}: das Design entscheidet, was geprüft wird`);
  }
});
