// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachgestelltes Kommando von Orca, so weit Based es braucht. Antworten und Fehler wie beim echten (1.4.214, 28.12.2026).
// Stand in orca.json neben dem Kommando: { running, window, silent, repos, agents }. Aufrufe in orca-calls. Auch für coding-hosts.spec.ts.
const { appendFileSync, readFileSync, renameSync, writeFileSync } = process.getBuiltinModule("node:fs");
const { join } = process.getBuiltinModule("node:path");
const args = process.argv.slice(2), file = join(__dirname, "orca.json"), s = JSON.parse(readFileSync(file, "utf8")), verb = args.slice(0, 2).join(" ");
appendFileSync(join(__dirname, "orca-calls"), JSON.stringify({ args, secret: process.env.BASED_TOKEN }) + "\n");
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? (args.includes("--" + name) ? args[args.indexOf("--" + name) + 1] : undefined);
// In einem Schritt: Ein anderer Aufruf kann gerade lesen.
const save = () => { writeFileSync(file + process.pid, JSON.stringify(s)); renameSync(file + process.pid, file); };
const ok = (result) => { console.log(JSON.stringify({ id: "1", ok: true, result })); process.exit(0); };
const fail = (code, message = code) => { console.log(JSON.stringify({ id: "1", ok: false, error: { code, message } })); process.exit(1); };
const launch = (worktreeId) => {
  const n = s.agents.length, r = { orcaSessionId: "s" + n, kind: "terminal", agent: flag("agent"), state: "working", worktreeId, hostId: "local", paneKey: `tab${n}:leaf`, terminalHandle: "term_" + n, title: null, lastAssistantMessage: null, said: [{ kind: "message", role: "user", text: flag("prompt") }] };
  s.agents.unshift(r);
  save();
  return { outcome: { kind: "terminal", handle: r.terminalHandle, paneKey: r.paneKey }, worktreeId, prompt: { delivery: "submit", outcome: s.silent ? "not-delivered" : "handed-to-terminal" } };
};
const send = (r) => {
  if (r.state === "waiting") fail("agent_prompt_blocked");
  Object.assign(r, { state: "working", said: [...r.said ?? [], { kind: "message", role: "user", text: flag("text") }] });
  save();
  ok({});
};

if (!s.running) fail("runtime_unavailable", "Could not read Orca runtime metadata.");
if (verb === "agent installed") ok({ agents: [{ id: "claude", name: "Claude", default: false }, { id: "codex", name: "Codex", default: true }] });
if (verb === "agent list") ok({ agents: s.agents, truncated: false });
if (verb === "repo list") ok({ repos: s.repos });
if (verb === "repo add") {
  if (!s.repos.some((r) => r.path === flag("path"))) { s.repos.push({ id: "repo" + s.repos.length, path: flag("path"), kind: flag("kind") }); save(); }
  ok({});
}
const repo = s.repos.find((r) => "path:" + r.path === (flag("worktree") ?? flag("repo")));
if (verb === "agent launch") ok(launch(`${repo.id}::${repo.path}`));
if (verb === "worktree create") ok({ worktree: {}, launch: launch(`${repo.id}::${join(__dirname, "..", "trees", flag("name").replaceAll(" ", "-"))}`) });
if (verb === "agent read") ok({ entries: s.agents.find((r) => "orca_session_id:" + r.orcaSessionId === args[2]).said ?? [], state: "done" });
if (verb === "agent send") send(s.agents.find((r) => "orca_session_id:" + r.orcaSessionId === flag("id")));
if (verb === "terminal read") ok({ terminal: { tail: ["Trust this folder?", "❯ No, exit"] } });
if (verb === "terminal send") send(s.agents.find((r) => r.terminalHandle === flag("terminal")));
if (verb === "terminal switch") ok({ focus: { navigated: !!s.window } });
if (verb === "worktree activate") ok({ activated: true, hostWindow: s.window ? "requested" : "none" });
fail("invalid_argument", "Unknown command " + verb);
