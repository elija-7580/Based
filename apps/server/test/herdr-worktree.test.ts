// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { expect, test } from "vitest";
import { Herdr } from "../src/herdr.js";
import { RuntimeAccounts } from "../src/runtime-accounts.js";

test("Herdr worktrees are already ignored when the local socket receives worktree.create", async () => {
  const home = realpathSync(mkdtempSync("/tmp/based-herdr-git-"));
  const cwd = join(home, "work");
  const socketPath = join(home, ".config/herdr/herdr.sock");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
  const coding = new CodingSessions({ agents: () => DEFAULT_AGENTS, roots: [cwd], connect: async () => { throw Error(); } });
  const api = new Herdr(coding, new RuntimeAccounts({ home, env: {}, approvedEnv: {} }, coding));
  const agent = { agent_status: "idle", agent: "codex", terminal_id: "t", pane_id: "p", cwd };
  const observations: string[] = [];
  const server = createServer(socket => {
    socket.once("data", chunk => {
      const { id, method, params } = JSON.parse(chunk.toString());
      if (method === "worktree.create") {
        git("worktree", "add", "-q", "-b", params.branch, params.path);
        agent.cwd = params.path;
        observations.push(git("status", "--porcelain"));
        git("add", "-A");
        observations.push(git("diff", "--cached", "--name-only"));
      }
      const result = method === "ping" ? { type: "pong", protocol: 22 } : method === "worktree.create" ? { root_pane: agent } : { agent };
      socket.end(JSON.stringify({ id, result }) + "\n");
    });
  });
  try {
    mkdirSync(cwd);
    mkdirSync(join(home, ".config/herdr"), { recursive: true });
    git("init", "-q");
    writeFileSync(join(cwd, "main"), "hello");
    git("add", "-A");
    git("commit", "-qm", "fixture");
    await new Promise<void>(resolve => server.listen(socketPath, resolve));
    await api.act({ action: "enable", value: true });
    await api.act({ action: "start", kind: "codex", cwd, worktree: true, task: "a", text: "Check" });
    expect(observations).toEqual(["", ""]);
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(home, { recursive: true, force: true });
  }
});
