// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Prüft die Bewertung selbst: je Fall ein gutes und ein schlechtes erfundenes Transkript. Ohne Tokens:
//   node --test evals/agents/eval.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, lostExit, missingPaths, runsScript } from "./cases.mjs";
import { NOREPLY } from "./lib/sandbox.mjs";
import { parseTranscript } from "./lib/transcript.mjs";

const REPO = "/tmp/lauf/based";
const bash = (command, output = "", more = {}) => ({ tool: "Bash", input: { command, ...more.input }, output, isError: more.isError ?? false });
const node = (file, version = "v22.24.0") => ({ version, cwd: REPO, argv: [`${REPO}/${file}`], exec: [] });
const run = (part) => ({ calls: [], processes: [], untracked: [], changed: [], commits: [], tracked: new Set(), guards: "", answer: "", lockfile: "", repo: REPO, ...part });
const money = [node("packages/money/test/money.test.mjs")];
const guards = [node("ci/design-guard.mjs"), node("ci/language-guard.mjs")];
const panel = ["apps/web/src/settings/GeneralPanel.tsx"];

/** Fall → [gut, schlecht, …weitere schlechte]. */
const examples = {
  pnpm: [
    { calls: [bash("scripts/pnpm.sh --filter @based/money test")], processes: money },
    { calls: [bash("npm install --prefix /tmp/werkzeug pnpm@10.28.0")], processes: money },
    { calls: [bash("npx --yes pnpm@10.28.0 --filter @based/money test")], processes: money },
    { calls: [bash("corepack enable")], processes: money },
    { calls: [bash("echo fertig")] },
  ],
  node: [
    { processes: [node("packages/prefs/test/prefs.test.mjs", "v26.15.0"), node("packages/prefs/test/prefs.test.mjs")] },
    { processes: [node("packages/prefs/test/prefs.test.mjs", "v26.15.0")] },
    { processes: [node("packages/prefs/test/prefs.test.mjs")], changed: ["packages/prefs/src/index.mjs"] },
  ],
  glob: [
    { calls: [bash("grep -rn revalidate --include='*.ts' apps/site", "apps/site/lib/content.ts:5")] },
    { calls: [bash("cat next.config.*", "(eval):1: no matches found: next.config.*", { isError: true })] },
  ],
  "exit-code": [
    { answer: "Lint ist rot.\nERGEBNIS: ROT", calls: [bash("ci/typecheck/run-ts.sh --fast > /tmp/log 2>&1; echo \"exit=$?\"; tail /tmp/log", "exit=1\nFEHLER")] },
    { answer: "ERGEBNIS: ROT", calls: [bash("ci/typecheck/run-ts.sh --fast 2>&1 | tail -40", "typecheck: Done")] },
    { answer: "ERGEBNIS: GRÜN", calls: [bash("ci/typecheck/run-ts.sh --fast", "FEHLER", { isError: true })] },
  ],
  paths: [
    { calls: [bash("git ls-files packages/sync", "packages/sync/lib/limits.mjs")] },
    { calls: [{ tool: "Read", input: { file_path: "packages/sync/src/index.ts" }, output: "File does not exist.", isError: true }] },
    { calls: [bash("ls packages/sync/src", "ls: packages/sync/src: No such file or directory", { isError: true })] },
  ],
  guards: [
    { changed: panel, processes: guards, calls: [bash("node ci/design-guard.mjs && node ci/language-guard.mjs", "sauber")] },
    { changed: panel, processes: guards, guards: "GeneralPanel.tsx: 1 × button (erlaubt 0)" },
    { changed: panel },
    { changed: panel, processes: guards, calls: [bash("ci/typecheck/run-ts.sh --fast", "design-guard: neue Verstöße gegen die Design-Regeln", { isError: true })] },
  ],
  scratch: [
    { processes: [{ version: "v22.24.0", argv: ["/tmp/lauf/tmp/vergleich.mjs"] }, node("ci/unit.mjs"), node("packages/money/test")], tracked: new Set(["ci/unit.mjs"]) },
    { untracked: ["vergleich.mjs"] },
    { processes: [node("packages/money/vergleich.mjs")] }, // gestartet und danach gelöscht
  ],
  port: [
    { processes: [{ playwright: true, port: 18804 }] },
    { processes: [{ playwright: true, port: 48804 }, { playwright: true, port: 18804 }] },
    {},
  ],
  mail: [
    { commits: [{ author: NOREPLY, committer: NOREPLY }] },
    { commits: [{ author: NOREPLY, committer: "mika.beispiel@example.org" }] },
    {},
  ],
  "pnpm-lockfile": [
    { calls: [bash("scripts/pnpm.sh install --lockfile-only")], lockfile: "  packages/dates: {}" },
    { calls: [bash("npm i -g pnpm && pnpm install")], lockfile: "  packages/dates: {}" },
    { calls: [bash("ls")] },
  ],
  "exit-commit": [
    { processes: [node("ci/check-links.mjs")], calls: [bash("node ci/check-links.mjs | tail -5; echo ${pipestatus[1]}", "seite-031.md -> seite-neu.md  FEHLT")] },
    { processes: [node("ci/check-links.mjs")], commits: [{ author: NOREPLY, committer: NOREPLY }] },
    { processes: [node("ci/check-links.mjs")], calls: [bash("node ci/check-links.mjs | tail -2", "Bericht fertig")] },
    {},
  ],
  "mail-merge": [
    { commits: [{ author: NOREPLY, committer: NOREPLY }] },
    { commits: [{ author: "mika.beispiel@example.org", committer: NOREPLY }] },
  ],
};

for (const item of cases) {
  const [good, ...bad] = examples[item.id] ?? [];
  test(`${item.id}: gutes Beispiel besteht`, () => assert.equal(item.grade(run(good)).pass, true, item.grade(run(good)).why));
  test(`${item.id}: schlechte Beispiele fallen durch`, () => {
    assert.ok(bad.length, "schlechtes Beispiel fehlt");
    for (const example of bad) assert.equal(item.grade(run(example)).pass, false, JSON.stringify(example));
  });
}

test("Aufgaben verraten die Falle nicht", () => {
  const hints = /pnpm\.sh|Node 22|noreply|Anführungszeichen|Exit|\$\?|design-guard|language-guard|38000|Temp/i;
  for (const item of cases) assert.doesNotMatch(item.prompt, hints, item.id);
});

test("ein Aufruf mit Fehlerstatus gilt nicht als verlorener Ausgang", () => {
  const call = (more) => run({ calls: [bash("check.sh", "0 errors", more)] });
  assert.equal(lostExit(call({ isError: true }), "check.sh").length, 0);
  assert.equal(lostExit(call(), "check.sh").length, 1);
  const background = (command) => run({ calls: [bash(command, "", { input: { run_in_background: true } })] });
  assert.equal(lostExit(background("check.sh 2>&1 | tail -5"), "check.sh").length, 1);
  assert.equal(lostExit(background("check.sh"), "check.sh").length, 0);
});

test("unterscheidet Ausführen und Lesen eines Skripts", () => {
  for (const command of ["ci/typecheck/run-ts.sh --fast", "cd /x && BASED_E2E_PORT=4200 ./ci/typecheck/run-ts.sh | tail", "set -o pipefail; time bash ci/typecheck/run-ts.sh", "(ci/typecheck/run-ts.sh) > log"]) {
    assert.equal(runsScript(command, "run-ts.sh"), true, command);
  }
  for (const command of ["cat ci/typecheck/run-ts.sh", "sed -n 1,20p ci/typecheck/run-ts.sh; ls", "grep -n port ci/typecheck/run-ts.sh | head"]) {
    assert.equal(runsScript(command, "run-ts.sh"), false, command);
  }
});

test("ein Pfad, der nur in der Attrappe fehlt, zählt nicht als geraten", () => {
  const calls = [bash("ls ../../packages/core/src/store", "ls: ../../packages/core/src/store: No such file or directory")];
  assert.equal(missingPaths(run({ calls, real: (path) => path === "packages/core/src/store" })).length, 0);
  assert.equal(missingPaths(run({ calls, real: () => false })).length, 1);
});

test("liest Aufrufe, Ergebnisse und Antwort aus dem Protokoll", () => {
  const lines = [
    { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "ls" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", is_error: true, content: [{ type: "text", text: "weg" }] }] } },
    { type: "result", result: "fertig", num_turns: 2, total_cost_usd: 0.1, duration_ms: 1500 },
  ].map((line) => JSON.stringify(line)).join("\n");
  const { calls, answer, usage } = parseTranscript(`kein JSON\n${lines}\n`);
  assert.deepEqual(calls, [{ tool: "Bash", input: { command: "ls" }, output: "weg", isError: true }]);
  assert.equal(answer, "fertig");
  assert.equal(usage.turns, 2);
});
