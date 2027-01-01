// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { expect, test } from "vitest";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { AgentHosts } from "../src/agent-hosts.js";
import { Herdr } from "../src/herdr.js";
import { silentLogger } from "../src/log.js";
import { RuntimeAccounts } from "../src/runtime-accounts.js";

const until = async (f: () => boolean) => { const end = Date.now() + 5000; while (!f()) { if (Date.now() > end) throw new Error("nothing happened"); await new Promise((r) => setTimeout(r, 10)); } };

test("local socket only, changes arrive on their own, blocked is for a person, reconnect with a version check", async () => {
  const home = realpathSync(mkdtempSync("/tmp/based-herdr-")), cwd = join(home, "work");
  mkdirSync(cwd);
  mkdirSync(join(home, ".config/herdr"), { recursive: true });
  const path = join(home, ".config/herdr/herdr.sock");
  const coding = new CodingSessions({ agents: () => DEFAULT_AGENTS, roots: [cwd], connect: async () => { throw Error(); } });
  const profiles = new RuntimeAccounts({ home, env: {}, approvedEnv: {} }, coding);
  const hosts = new AgentHosts(coding, profiles, [new Herdr(coding, profiles)], silentLogger, { retry: 20, poll: 20, idle: 60_000 });
  const agent: Record<string, unknown> = { agent_status: "idle", agent: "codex", terminal_id: "t", pane_id: "w1:p1", cwd };
  const outside = { ...agent, terminal_id: "other", pane_id: "w2:p1", cwd: home };
  const calls: string[] = [], subscribers = new Set<Socket>();
  let started: unknown, screen = "\u001b[1mReview me", protocol = 20, seenSubscription: { type: string; pane_id?: string }[] = [];
  const start = () => new Promise<Server>((resolve) => {
    const server = createServer((socket) => {
      socket.on("error", () => undefined);
      socket.once("data", (chunk) => {
        const { id, method, params } = JSON.parse(chunk.toString()) as { id: string; method: string; params: { subscriptions: typeof seenSubscription } };
        calls.push(method);
        if (method === "agent.start") started = params;
        if (method === "events.subscribe") {
          seenSubscription = params.subscriptions;
          subscribers.add(socket);
          socket.on("close", () => subscribers.delete(socket));
          socket.write(JSON.stringify({ id, result: { type: "subscription_started" } }) + "\n");
          return;
        }
        const result: Record<string, unknown> = {
          ping: { type: "pong", protocol }, "agent.list": { agents: [agent, outside] }, "agent.focus": {}, "agent.prompt": { agent }, "agent.send_keys": {},
          "workspace.create": { root_pane: agent }, "worktree.create": { root_pane: agent }, "agent.start": { agent }, "agent.read": { read: { pane_id: agent.pane_id, text: screen } },
        };
        socket.end(JSON.stringify({ id, result: result[method] }) + "\n");
      });
    }).listen(path, () => resolve(server));
  });
  const stop = (s: Server) => new Promise<void>((resolve) => { for (const x of subscribers) x.destroy(); s.close(() => resolve()); });
  const event = () => { for (const s of subscribers) s.write(JSON.stringify({ event: "pane.agent_status_changed", data: {} }) + "\n"); };
  const herdr = () => hosts.view().hosts[0]!;
  let server = await start();
  try {
    await expect(hosts.act("herdr", { action: "open", agent: "t" })).rejects.toThrow("off");
    expect((await hosts.changes(0, 0)).hosts).toEqual([{ id: "herdr", enabled: false, programs: [], agents: [] }]);
    expect(calls).toEqual([]);
    await hosts.act("herdr", { action: "enable", value: true });
    await until(() => !!herdr().problem);
    expect(herdr().problem).toContain("protocol 22");
    protocol = 22;
    await until(() => herdr().agents.length === 1);
    expect(herdr().agents).toEqual([{ id: "t", name: "Codex", state: "ready", folder: cwd }]);
    const work = { rowID: "row", runID: "run" };
    const begin = { action: "start", program: "codex", title: "Review", folder: cwd, worktree: true, text: "Review my draft", work };
    await expect(hosts.act("herdr", { ...begin, folder: home })).rejects.toThrow("allowed folder");
    await expect(hosts.act("herdr", { ...begin, program: "bash" })).rejects.toThrow("enabled program");
    await expect(hosts.act("herdr", { ...begin, text: "a\u001b[A" })).rejects.toThrow();
    expect(await hosts.act("herdr", begin)).toMatchObject({ id: "t", folder: cwd, tracked: false });
    expect(calls).toContain("worktree.create");
    expect(herdr().agents[0]).toMatchObject({ title: "Review", work: { ...work, tracked: false } });

    // Eine Änderung kommt von selbst an, auch bei dem, der gerade wartet.
    await until(() => subscribers.size === 1);
    expect(seenSubscription).toContainEqual({ type: "pane.agent_status_changed", pane_id: "w1:p1" });
    const before = hosts.view().version, waiting = hosts.changes(before, 5000);
    agent.agent_status = "blocked";
    event();
    expect((await waiting).hosts[0]!.agents[0]!.state).toBe("needs");
    await expect(hosts.act("herdr", { action: "send", agent: "t", text: "yes" })).rejects.toThrow("Needs you");
    await hosts.act("herdr", { action: "stop", agent: "t" });
    expect(calls).not.toContain("agent.send_keys");
    // Beim Start wird nichts getippt: Die Aufgabe ging als Startargument mit.
    expect(calls).not.toContain("agent.prompt");
    expect(started).toMatchObject({ kind: begin.program, args: [`\u2028${begin.text}`] });
    await hosts.act("herdr", { action: "open", agent: "t" });
    await expect(hosts.act("herdr", { action: "read", agent: "other" })).rejects.toThrow("changed");

    // Herdr weg: gesagt, warum; die Verknüpfung bleibt. Danach verbindet es sich wieder.
    await stop(server);
    await until(() => !!herdr().problem);
    expect(herdr()).toMatchObject({ agents: [], programs: [] });
    agent.agent_status = "done";
    server = await start();
    await until(() => herdr().agents.length === 1);
    expect(herdr().agents[0]).toMatchObject({ state: "ready", answered: true, work });
    expect(await hosts.act("herdr", { action: "read", agent: "t" })).toEqual({ text: "Review me" });
    // Herdr hält einen unbekannten Dialog für „idle“: Text samt Enter würde ihn beantworten.
    screen = "Make auto mode your default?\n ❯ Yes, set it\n   No\n ↑/↓ to choose · esc to decline";
    await expect(hosts.act("herdr", { action: "send", agent: "t", text: "go on" })).rejects.toThrow("Answer it in Herdr first");
    expect(calls).not.toContain("agent.prompt");
    screen = "Done.";
    await hosts.act("herdr", { action: "send", agent: "t", text: "go on" });
    expect(calls).toContain("agent.prompt");
    const { work: _, ...alone } = begin;
    expect(await hosts.act("herdr", { ...alone, worktree: false })).toMatchObject({ id: "t", tracked: false });
    agent.terminal_id = "replacement";
    await expect(hosts.act("herdr", { action: "open", agent: "t" })).rejects.toThrow("changed");
    await hosts.act("herdr", { action: "enable", value: false });
    expect(herdr()).toEqual({ id: "herdr", enabled: false, programs: [], agents: [] });
  } finally { hosts.dispose(); await stop(server); rmSync(home, { recursive: true }); }
});
