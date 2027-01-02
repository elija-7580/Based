// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CodingSessions } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { expect, it } from "vitest";
import { serverAgentDefinitions } from "../src/main.js";

it.each([
  ["claude", "claude-agent-acp", "@zed-industries/claude-code-acp"],
  ["codex", "codex-acp", "@zed-industries/codex-acp"],
] as const)("prefers the installed %s adapter and retains the original npx launch on a clean Mac", async (id, command, pkg) => {
  const home = mkdtempSync(join(tmpdir(), "adapter-"));
  const env = { HOME: home, PATH: home };
  const fake = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
  const mark = join(home, "launch");
  const install = (name: string) => writeFileSync(join(home, name),
    '#!/bin/sh\n' + (name === "npx" ? "" : "export FAKE_AGENT_INFO='" + JSON.stringify({ name: "@agentclientprotocol/" + name, version: "0.120.1" }) + "'\n") + 'echo "' + name + ' $*" > launch\nexec "' + process.execPath + '" "' + fake + '"\n', { mode: 0o700 });
  try {
    install("npx");
    const pinned = await serverAgentDefinitions(env, [{ id, command, args: [] }]);
    expect(pinned.find(a => a.id === id)).toMatchObject({ command, args: [] });
    for (const direct of [false, true]) {
      if (direct) install(command);
      const agents = await serverAgentDefinitions(env);
      expect(existsSync(mark)).toBe(false);
      expect(agents.find(a => a.id === id)).toMatchObject(direct ? { command, args: [] } : { command: "npx", args: ["-y", pkg] });
      expect(agents.find(a => a.id === (id === "claude" ? "codex" : "claude"))?.command).toBe("npx");
      const coding = new CodingSessions({
        roots: [home], agents: () => agents,
        connect: (agent, cwd, roots, permissions) => spawnAgent(agent, { cwd, allowedRoots: roots, permissions, baseEnv: env }),
      });
      try {
        expect((await coding.create({ agentId: id, cwd: home })).state).toBe("idle");
        expect(readFileSync(mark, "utf8").trim()).toBe(direct ? command : "npx -y " + pkg);
        if (id === "claude") expect(await coding.create({ agentId: id, cwd: home, contained: true })).toMatchObject(direct ? { state: "idle" } : { state: "failed", error: expect.stringContaining("npm install -g @agentclientprotocol/claude-agent-acp") });
      } finally { coding.closeAll(); }
      rmSync(mark);
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});
