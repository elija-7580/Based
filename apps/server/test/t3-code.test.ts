// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// T3 Code über ein nachgestelltes `t3`-Kommando (fake-t3.cjs).
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, vi } from "vitest";
import { AgentHosts } from "../src/agent-hosts.js";
import { silentLogger } from "../src/log.js";
import { RuntimeAccounts } from "../src/runtime-accounts.js";
import { T3Code } from "../src/t3-code.js";
import { commandsDone } from "./host-commands.js";

vi.mock("../src/host-command.js", async (original) => (await import("./host-commands.js")).trackCommands(original));

const FAKE = `#!${process.execPath}\n` + readFileSync(new URL("fake-t3.cjs", import.meta.url), "utf8");

test("T3 Code: Projekte in freigegebenen Ordnern, Start, Rückfrage, weiterschreiben", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "t3-test-"))), root = join(home, "code"), app = join(root, "app"), bin = join(home, ".local", "bin", "t3"), file = join(dirname(bin), "state.json");
  mkdirSync(join(app, ".git"), { recursive: true });
  mkdirSync(join(root, "notes"));
  mkdirSync(dirname(bin), { recursive: true });
  const state = (change: (s: { running: boolean; projects: Record<string, Record<string, unknown>[]> }) => void) => { const s = JSON.parse(readFileSync(file, "utf8")) as Parameters<typeof change>[0]; change(s); writeFileSync(file + ".new", JSON.stringify(s)); renameSync(file + ".new", file); };
  const calls = () => { try { return readFileSync(join(dirname(bin), "calls"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; input?: string; secret?: string }); } catch { return []; } };
  writeFileSync(file, JSON.stringify({ running: false, projects: {} }));
  const coding = new CodingSessions({ agents: () => DEFAULT_AGENTS, roots: [root], connect: async () => { throw Error(); } });
  const profiles = new RuntimeAccounts({ home, env: { PATH: "/nowhere", BASED_TOKEN: "secret" }, approvedEnv: {} }, coding);
  const hosts = new AgentHosts(coding, profiles, [new T3Code(coding, profiles, { busy: 0, quiet: 0, none: 60_000 })], silentLogger, { retry: 20, poll: 20, idle: 60_000 });
  const t3 = () => hosts.view().hosts[0]!;
  const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); expect(ok()).toBe(true); };
  try {
    await hosts.act("t3", { action: "enable", value: true });
    await until(() => !!t3().problem);
    expect(t3().problem).toContain("npx t3 install");
    writeFileSync(bin, FAKE);
    chmodSync(bin, 0o755);
    await until(() => t3().problem === "T3 Code is not running on this computer. Start it there.");
    state((s) => { s.running = true; s.projects[app] = [
      { threadId: "a", title: "Old", status: "completed", latestRunId: "run:0", providerInstanceId: "codex", model: "gpt-x", settled: false, updatedAt: "2026-12-27T00:00:00Z" },
      { threadId: "b", title: "Filed away", status: "completed", providerInstanceId: "codex", model: "gpt-x", settled: true, updatedAt: "2026-12-26T00:00:00Z" }]; });
    await until(() => t3().agents.length === 1);
    expect(t3()).toMatchObject({ cannot: ["stop"], agents: [{ id: "a", name: "Codex", title: "Old", state: "ready", answered: true, folder: app }] });
    expect(t3().programs.map((p) => p.id)).toEqual(["default", "claudeAgent/opus", "claudeAgent/sonnet", "codex/gpt-x"]);
    // Nur der freigegebene Ordner und die Git-Ordner darin werden gefragt, und Schlüssel von Based gehen nicht mit.
    expect(new Set(calls().filter((c) => c.args[1] === "list").map((c) => c.args[2]))).toEqual(new Set([`--project=${root}`, `--project=${app}`]));
    expect(calls().every((c) => c.secret === undefined)).toBe(true);

    const begin = { action: "start", program: "claudeAgent/opus", title: "- Fix it", folder: app, worktree: true, text: "- The task\nin two lines", work: { rowID: "row", runID: "run" } };
    await expect(hosts.act("t3", { ...begin, program: "default" })).rejects.toThrow("no default model");
    expect(await hosts.act("t3", begin)).toMatchObject({ id: "mcp:new", folder: "/trees/a" });
    const start = calls().filter((c) => c.args[1] === "start").at(-1)!;
    expect(start.input).toBe("- The task\nin two lines");
    expect(start.args).toEqual(expect.arrayContaining(["--title=- Fix it", "--worktree=HEAD", "--provider=claudeAgent", "--model=opus"]));
    const mine = () => t3().agents.find((a) => a.id === "mcp:new")!;
    expect(mine()).toMatchObject({ state: "working", work: { rowID: "row" } });
    state((s) => { s.projects[app]![0]!.waitingForInput = true; });
    await until(() => mine().state === "needs");
    // T3 Code nähme den Text als Antwort auf die Frage.
    await expect(hosts.act("t3", { action: "send", agent: "mcp:new", text: "yes" })).rejects.toThrow("Answer the question in T3 Code");
    expect(calls().some((c) => c.args[1] === "send")).toBe(false);
    state((s) => { Object.assign(s.projects[app]![0]!, { waitingForInput: false, status: "completed" }); });
    await until(() => mine().state === "ready");
    expect(await hosts.act("t3", { action: "read", agent: "mcp:new" })).toEqual({ text: "> - The task\n> in two lines\n\nDone." });
    await hosts.act("t3", { action: "send", agent: "mcp:new", text: "more" });
    expect(mine().state).toBe("working");
    await expect(hosts.act("t3", { action: "open", agent: "mcp:new" })).rejects.toThrow("desktop app is not open");
    await expect(hosts.act("t3", { action: "stop", agent: "mcp:new" })).rejects.toThrow("Stop it in T3 Code");
    // Ein neues Projekt legt der Start an.
    expect(await hosts.act("t3", { ...begin, folder: join(root, "notes"), worktree: false })).toMatchObject({ folder: join(root, "notes") });
    expect(calls().filter((c) => c.args[1] === "start").at(-1)!.args).toEqual(expect.arrayContaining([join(root, "notes"), "--local"]));
  } finally { hosts.dispose(); await commandsDone(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
});
