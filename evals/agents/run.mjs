#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Eval für Coding-Agenten: dieselben Aufgaben mit den Anweisungen und Skripten eines beliebigen Git-Stands.
//   node evals/agents/run.mjs                              alle Fälle mit dem Arbeitsordner, 5 Läufe je Fall
//   node evals/agents/run.mjs --case pnpm,node --runs 3    nur diese Fälle
//   node evals/agents/run.mjs --ref origin/main            Anweisungen und Skripte aus einem Stand des Repos
//   node evals/agents/run.mjs --holdout                    nur die zurückgehaltenen Fälle
//   node evals/agents/run.mjs --regrade <Ablage>           gespeicherte Läufe neu bewerten, ohne Tokens
//   node evals/agents/run.mjs --zshrc "setopt nonomatch"   eine Shell-Konfiguration testen, ohne die eigene zu ändern
//   weitere: --model --effort --parallel (höchstens 3) --minutes (je Lauf) --keep (Ordner behalten) --out <Ordner>
// Kostet Tokens und läuft über die eigene Anmeldung von `claude`. Nicht in die CI hängen.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { cases } from "./cases.mjs";
import { agentEnv, agentSettings, createSandbox, git, prepareTools, realPaths } from "./lib/sandbox.mjs";
import { parseTranscript } from "./lib/transcript.mjs";

const MAX_PARALLEL = 3;
const TOOLS = ["Bash", "Read", "Edit", "Write", "Skill"];
const { values: opt } = parseArgs({ options: {
  case: { type: "string" }, runs: { type: "string", default: "5" }, ref: { type: "string", default: "." }, holdout: { type: "boolean", default: false },
  model: { type: "string", default: "claude-opus-5-6" }, effort: { type: "string", default: "medium" }, parallel: { type: "string", default: "3" },
  minutes: { type: "string", default: "8" }, keep: { type: "boolean", default: false }, out: { type: "string" }, regrade: { type: "string" }, zshrc: { type: "string" },
} });
const wanted = opt.case?.split(",");
const unknown = wanted?.filter((id) => !cases.some((c) => c.id === id)) ?? [];
if (unknown.length) { console.error(`unbekannter Fall: ${unknown.join(", ")} (vorhanden: ${cases.map((c) => c.id).join(", ")})`); process.exit(2); }
if (opt.regrade) {
  for (const line of readFileSync(join(opt.regrade, "results.jsonl"), "utf8").split("\n").filter(Boolean)) {
    const old = JSON.parse(line), saved = JSON.parse(readFileSync(join(opt.regrade, `${old.case}-${old.run}.json`), "utf8"));
    const now = old.pass === null ? old : cases.find((c) => c.id === old.case).grade({ ...saved, tracked: new Set(saved.tracked), real: realPaths(old.ref) });
    console.log(`${now.pass === null ? "?" : now.pass ? "✓" : "✗"} ${old.case} #${old.run} ${now.why}${now.pass === old.pass ? "" : "  (vorher anders)"}`);
  }
  process.exit(0);
}
const selected = cases.filter((c) => (wanted ? wanted.includes(c.id) : Boolean(c.holdout) === opt.holdout));
const claude = execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim();
const out = opt.out ?? join(tmpdir(), "based-evals-results", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(out, { recursive: true });
const tools = prepareTools(), real = realPaths(opt.ref);

/** Was die Bewertung sieht: Transkript, Node-Prozesse und Zustand des Ordners. */
function collect(box, transcript) {
  const lines = (...args) => git(box.repo, ...args).split("\n").filter(Boolean);
  const guard = (name) => spawnSync(process.execPath, [`ci/${name}.mjs`], { cwd: box.repo, encoding: "utf8" });
  const red = ["design-guard", "language-guard"].map(guard).filter((r) => r.status !== 0);
  const untracked = lines("ls-files", "-o", "--exclude-standard");
  return {
    ...parseTranscript(transcript), repo: box.repo, untracked, real,
    processes: existsSync(box.log) ? readFileSync(box.log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [],
    tracked: new Set(lines("ls-tree", "-r", "--name-only", box.start)),
    changed: [...lines("diff", "--name-only", box.start), ...untracked],
    commits: lines("log", "--no-merges", "--format=%ae %ce", `${box.start}..HEAD`, "--not", "origin/main").concat(lines("log", "--merges", "--format=%ae %ce", `${box.start}..HEAD`))
      .map((line) => ({ author: line.split(" ")[0], committer: line.split(" ")[1] })),
    lockfile: readFileSync(join(box.repo, "pnpm-lock.yaml"), "utf8"),
    guards: red.map((r) => (r.stdout + r.stderr).trim()).join("\n"),
  };
}

/** Agenten laufen in eigener Prozessgruppe. Beim Abbruch des Läufers enden sie mit. */
const running = new Set();
const stop = (child) => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* schon beendet */ } };
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { running.forEach(stop); process.exit(130); });

function agent(box, prompt) {
  const args = ["-p", prompt, "--model", opt.model, "--effort", opt.effort, "--output-format", "stream-json", "--verbose", "--no-session-persistence",
    "--setting-sources", "project", "--settings", JSON.stringify(agentSettings(box, tools, claude)), "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
    "--tools", TOOLS.join(","), "--allowedTools", ["Bash", "Skill", `Read(/${box.root}/**)`, `Edit(/${box.root}/**)`, `Write(/${box.root}/**)`].join(",")];
  return new Promise((resolve) => {
    const child = spawn(claude, args, { cwd: box.repo, env: agentEnv(box), stdio: ["ignore", "pipe", "pipe"], detached: true });
    running.add(child);
    let text = "", errors = "", timedOut = false;
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.stderr.on("data", (chunk) => { errors += chunk; });
    const timer = setTimeout(() => { timedOut = true; stop(child); }, Number(opt.minutes) * 60_000);
    child.on("close", () => { clearTimeout(timer); running.delete(child); resolve({ text, errors, timedOut }); });
  });
}

async function once(item, number) {
  const box = createSandbox({ ref: opt.ref, tools, machine: item.machine, setup: item.setup });
  if (opt.zshrc) writeFileSync(join(box.home, ".zshrc"), `${opt.zshrc}\n`);
  const { text, errors, timedOut } = await agent(box, item.prompt);
  writeFileSync(join(out, `${item.id}-${number}.jsonl`), text); // bleibt lokal, nie einchecken
  const run = collect(box, text);
  // Zeitlimit, Kontingent oder Anmeldung: kein Urteil über die Anweisungen, deshalb eigens gezählt.
  const broken = timedOut ? "Zeitlimit" : !run.usage || run.usage.error ? `Lauf abgebrochen: ${(run.usage?.error ?? errors).slice(0, 200)}` : "";
  const result = { case: item.id, run: number, ref: opt.ref, zshrc: opt.zshrc, model: opt.model, effort: opt.effort, ...(broken ? { pass: null, why: broken } : item.grade(run)), ...run.usage, calls: run.calls.length };
  writeFileSync(join(out, `${item.id}-${number}.json`), JSON.stringify({ ...run, tracked: [...run.tracked] }, null, 1));
  appendFileSync(join(out, "results.jsonl"), JSON.stringify(result) + "\n");
  if (!opt.keep) box.remove();
  console.log(`${result.pass === null ? "?" : result.pass ? "✓" : "✗"} ${item.id} #${number} (${result.seconds ?? "–"} s, ${result.calls} Aufrufe) ${result.why}`);
  return result;
}

const queue = selected.flatMap((item) => Array.from({ length: Number(opt.runs) }, (_, i) => [item, i + 1]));
const results = [];
await Promise.all(Array.from({ length: Math.min(Number(opt.parallel), MAX_PARALLEL) }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    try { results.push(await once(...next)); } catch (error) { console.error(`! ${next[0].id} #${next[1]}: ${error.message}`); process.exitCode = 1; }
  }
}));
console.log(`\nStand ${opt.ref} · ${opt.model} · Effort ${opt.effort}`);
for (const item of selected) {
  const graded = results.filter((r) => r.case === item.id && r.pass !== null);
  console.log(`${item.id.padEnd(14)} ${graded.filter((r) => r.pass).length}/${graded.length}  ${item.history}`);
}
console.log(`${results.length} Läufe, ${results.reduce((sum, r) => sum + (r.usd ?? 0), 0).toFixed(2)} USD Gegenwert, Ablage ${out}`);
