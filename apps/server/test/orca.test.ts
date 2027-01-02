// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Orca über ein nachgestelltes Kommando (fake-orca.cjs).
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { AgentHosts } from "../src/agent-hosts.js";
import { silentLogger } from "../src/log.js";
import { Orca } from "../src/orca.js";
import { RuntimeAccounts } from "../src/runtime-accounts.js";
import { commandsDone } from "./host-commands.js";

vi.mock("../src/host-command.js", async (original) => (await import("./host-commands.js")).trackCommands(original));

interface State { running: boolean; window?: boolean; silent?: boolean; repos: { id: string; path: string }[]; agents: Record<string, unknown>[] }

test("Orca: Terminals und Chats, Start, Rückfrage, weiterschreiben, öffnen", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "orca-test-"))), root = join(home, "code"), app = join(root, "app"), notes = join(root, "notes"), bin = join(home, "bin"), file = join(bin, "orca.json");
  for (const d of [join(app, ".git"), notes, bin]) mkdirSync(d, { recursive: true });
  const read = () => JSON.parse(readFileSync(file, "utf8")) as State;
  const state = (change: (s: State) => void) => { const s = read(); change(s); writeFileSync(file + ".new", JSON.stringify(s)); renameSync(file + ".new", file); };
  const calls = () => readFileSync(join(bin, "orca-calls"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; secret?: string });
  const row = (o: Record<string, unknown>) => ({ kind: "terminal", agent: "claude", state: "done", hostId: "local", title: null, lastAssistantMessage: null, ...o });
  writeFileSync(file, JSON.stringify({ running: false, repos: [{ id: "r1", path: app }, { id: "r2", path: "/elsewhere" }], agents: [
    row({ orcaSessionId: null, state: "waiting", worktreeId: `r1::${app}`, paneKey: "old:leaf", terminalHandle: "term_old" }),
    // Ein Worktree liegt außerhalb, sein Projekt ist freigegeben. Das zweite Projekt und der andere Rechner sind es nicht.
    row({ orcaSessionId: "chat1", kind: "chat", title: "Rename it", lastAssistantMessage: "Renamed.", worktreeId: "r1::/trees/rename", paneKey: "chat:leaf", said: [{ kind: "tool", name: "Bash" }, { kind: "message", role: "assistant", text: "Renamed." }] }),
    row({ orcaSessionId: "x", worktreeId: "r2::/elsewhere", paneKey: "x:leaf" }),
    row({ orcaSessionId: "y", hostId: "ssh:1", worktreeId: `r1::${app}`, paneKey: "y:leaf" }),
  ] } satisfies State));
  const coding = new CodingSessions({ agents: () => DEFAULT_AGENTS, roots: [root], connect: async () => { throw Error(); } });
  const profiles = new RuntimeAccounts({ home, env: { PATH: bin, BASED_TOKEN: "secret" }, approvedEnv: {} }, coding);
  const hosts = new AgentHosts(coding, profiles, [new Orca(coding, profiles)], silentLogger, { retry: 20, poll: 20, idle: 60_000 });
  const orca = () => hosts.view().hosts[0]!, byID = (id: string) => orca().agents.find((a) => a.id === id);
  const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); expect(ok()).toBe(true); };
  try {
    await hosts.act("orca", { action: "enable", value: true });
    for (const name of ["orca", "orca-ide"]) { writeFileSync(join(bin, name), `#!${process.execPath}\n` + readFileSync(new URL("fake-orca.cjs", import.meta.url), "utf8")); chmodSync(join(bin, name), 0o755); }
    await until(() => orca().problem === "Orca is not running on this computer. Start it there.");
    state((s) => { s.running = true; });
    await until(() => orca().agents.length === 2);
    expect(orca()).toMatchObject({ cannot: ["stop"], programs: [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude Code" }], agents: [
      { id: "old:leaf", name: "Claude Code", state: "needs", folder: app }, { id: "chat1", title: "Rename it", state: "ready", answered: true, folder: "/trees/rename" }] });
    expect(calls().every((c) => c.secret === undefined)).toBe(true);
    // Vor dem ersten Gespräch zeigt Based das Terminal.
    expect(await hosts.act("orca", { action: "read", agent: "old:leaf" })).toEqual({ text: "Trust this folder?\n❯ No, exit" });

    const begin = { action: "start", program: "claude", title: "Fix it", folder: app, worktree: false, text: "- The task\nin two lines", work: { rowID: "row", runID: "run" } };
    const s = await hosts.act("orca", begin) as { id: string };
    expect(s).toMatchObject({ folder: app });
    expect(calls().find((c) => c.args[1] === "launch")!.args).toEqual(expect.arrayContaining(["--worktree", `path:${app}`, "--agent", "claude", "--prompt=- The task\nin two lines"]));
    const mine = (change: Record<string, unknown>) => state((x) => { Object.assign(x.agents.find((a) => a.paneKey === s.id)!, change); });
    expect(byID(s.id)).toMatchObject({ state: "working", title: "Fix it", work: { rowID: "row" } });
    mine({ state: "waiting" });
    await until(() => byID(s.id)!.state === "needs");
    await expect(hosts.act("orca", { action: "send", agent: s.id, text: "yes" })).rejects.toThrow("Answer the question in Orca");
    expect(calls().some((c) => c.args[1] === "send")).toBe(false);
    // Nach /clear hat das Terminal ein neues Gespräch, ist aber derselbe Agent.
    mine({ state: "done", lastAssistantMessage: "Done.", orcaSessionId: "after-clear" });
    await until(() => byID(s.id)!.answered === true);
    await hosts.act("orca", { action: "send", agent: s.id, text: "- more" });
    expect(calls().findLast((c) => c.args[1] === "send")!.args).toEqual(expect.arrayContaining(["terminal", "send", "--text=- more", "--enter"]));
    expect(await hosts.act("orca", { action: "read", agent: s.id })).toEqual({ text: "> - The task\n> in two lines\n\n> - more" });

    // Chats gehen über ihre Kennung.
    expect(await hosts.act("orca", { action: "read", agent: "chat1" })).toEqual({ text: "[Bash]\n\nRenamed." });
    await hosts.act("orca", { action: "send", agent: "chat1", text: "again" });
    expect(byID("chat1")!.state).toBe("working");
    await expect(hosts.act("orca", { action: "open", agent: "chat1" })).rejects.toThrow("No Orca window is open");
    state((x) => { x.window = true; });
    for (const id of ["chat1", s.id]) await hosts.act("orca", { action: "open", agent: id });

    expect(await hosts.act("orca", { ...begin, worktree: true })).toMatchObject({ folder: join(home, "trees", "Fix-it") });
    await expect(hosts.act("orca", { ...begin, worktree: true, folder: notes })).rejects.toThrow("Git repository");
    state((x) => { x.silent = true; });
    await expect(hosts.act("orca", { ...begin, folder: notes })).rejects.toThrow("did not take the task");
    expect(calls().findLast((c) => c.args[1] === "add")!.args).toEqual(["repo", "add", "--path", notes, "--kind", "folder", "--json"]);
  } finally { hosts.dispose(); await commandsDone(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
});
