// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachgestelltes `t3 thread`, so weit Based es braucht. Antworten und Fehler wie beim echten (Quellstand 28.12.2026).
// Stand in state.json neben dem Kommando: { running, projects: { Ordner: Zeilen } }. Aufrufe in calls. Auch für coding-hosts.spec.ts.
const { appendFileSync, readFileSync, renameSync, writeFileSync } = process.getBuiltinModule("node:fs");
const { join } = process.getBuiltinModule("node:path");
const args = process.argv.slice(2), dir = __dirname, state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
const input = args.includes("-") ? readFileSync(0, "utf8") : undefined;
appendFileSync(join(dir, "calls"), JSON.stringify({ args, input, secret: process.env.BASED_TOKEN }) + "\n");
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (text) => { console.error(text); process.exit(1); };
// In einem Schritt: Ein anderer Aufruf kann gerade lesen.
const save = () => { const next = join(dir, "state" + process.pid); writeFileSync(next, JSON.stringify(state)); renameSync(next, join(dir, "state.json")); };
if (args[1] === "add") { if (state.projects[args[2]]) fail("\nERROR\n  An active project already exists for '" + args[2] + "'."); state.projects[args[2]] = []; save(); }
if (!state.running) fail("No running T3 Code server uses /home/x/.t3. Start T3 Code, then retry.");
const all = Object.values(state.projects).flat();
const row = (id, more) => ({ threadId: id, title: "Fix it", status: "running", latestRunId: "run:1", providerInstanceId: "claudeAgent", model: "opus", waitingForInput: false, settled: false, updatedAt: "2026-12-28T04:10:00Z", ...more });
if (args[1] === "list") { const rows = state.projects[args[2].slice(10)]; if (rows) console.log(JSON.stringify(rows)); else fail("No T3 Code project matches '" + args[2].slice(10) + "'. Pass a project id or a path inside a project."); }
if (args[1] === "start") {
  if (!args.some((a) => a.startsWith("--model="))) fail("Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models.");
  const n = all.filter((t) => t.threadId.startsWith("mcp:")).length, id = "mcp:new" + (n || "");
  state.projects[args[2]].unshift(row(id, { title: flag("title"), providerInstanceId: flag("provider"), model: flag("model"), first: input, tree: args.includes("--worktree=HEAD") })); save();
  console.log(JSON.stringify({ threadId: id, projectId: "p", runId: "run:1" }));
}
if (args[1] === "show") { const t = all.find((x) => x.threadId === args[2]); console.log(JSON.stringify({ thread: t.tree ? { worktreePath: "/trees/a" } : {}, messages: [{ role: "user", text: t.first ?? "Hello" }, { role: "assistant", text: t.reply ?? "Done." }], error: null })); }
if (args[1] === "send") { all.find((t) => t.threadId === args[2]).status = "running"; save(); console.log("{}"); }
if (args[0] === "app") fail("\nERROR\n  Could not reach the T3 Code desktop app.");
