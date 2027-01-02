// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sitzungen nur mit Based-Werkzeugen brauchen den neuen Adapter von Claude Code. Attrappen für Adapter und CLI;
// contained-cli.test.ts prüft dasselbe an den echten Programmen.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { AgentDefinition } from "../src/acp/agents.js";
import { adapterRefusal } from "../src/acp/company.js";
import { CodingSessions } from "../src/acp/sessions.js";
import { spawnAgent } from "../src/acp/stdio.js";

const ADAPTER = fileURLToPath(new URL("./fixtures/fake-claude-adapter.mjs", import.meta.url));
const CURRENT = { name: "@agentclientprotocol/claude-agent-acp", title: "Claude Agent", version: "0.120.1" };
const OLD = { name: "@zed-industries/claude-code-acp", title: "Claude Code", version: "0.16.2" };
const INSTALL = "npm install -g @agentclientprotocol/claude-agent-acp@latest";

let root = "", record = "";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "contained-adapter-")));
  record = join(root, "cli-env.json");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const login = () => ({ HOME: root, CLAUDE_CONFIG_DIR: join(root, "config"), ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ANTHROPIC_API_KEY: "invalid" });

async function start(info: unknown, contained: boolean, behaviour: Record<string, string> = {}) {
  const agent: AgentDefinition = { id: "claude", name: "Claude Code", command: process.execPath, args: [ADAPTER], icon: "x", enabled: true, note: "",
    env: { ...login(), ...behaviour, FAKE_CLI_ENV: record, ...(info ? { FAKE_AGENT_INFO: JSON.stringify(info) } : {}) } };
  const coding = new CodingSessions({ agents: () => [agent], roots: [root],
    connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }) });
  try {
    const view = await coding.create({ agentId: "claude", cwd: root, purpose: "chat", ...(contained ? { contained } : {}) });
    return { view, env: existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) as Record<string, string> : undefined };
  } finally { coding.closeAll(); }
}

it("keeps the sign-in of the CLI in a session with Based's tools only", async () => {
  const { view, env } = await start(CURRENT, true);
  expect(view).toMatchObject({ state: "idle", contained: true });
  expect(env).toMatchObject({ ...login(), CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" });
});

it.each([["the former adapter", OLD], ["an adapter that doesn't say what it is", undefined]])("does not start the CLI through %s", async (_name, info) => {
  const { view, env } = await start(info, true, { FAKE_ENV: "replace" });
  expect(view).toMatchObject({ state: "failed", error: expect.stringContaining(INSTALL) });
  expect(env).toBeUndefined();
});

it("leaves the owner's own session with the former adapter as it is", async () => {
  const { view, env } = await start(OLD, false, { FAKE_ENV: "replace" });
  expect(view.state).toBe("idle");
  expect(env).toMatchObject(login());
  expect(env).not.toHaveProperty("CLAUDE_CODE_DISABLE_ATTACHMENTS");
});

it("accepts only the known adapter from the first version that supports every limit", () => {
  const allowed = (info: unknown) => adapterRefusal("Claude Code", info as never) === undefined;
  for (const version of ["0.82.0", "0.82.1", "0.120.1", "1.0.0"]) expect(allowed({ ...CURRENT, version }), version).toBe(true);
  for (const version of ["0.81.9", "0.9.0", "0.120.1-preview.1", "", "latest", undefined, 1]) expect(allowed({ ...CURRENT, version }), String(version)).toBe(false);
  for (const info of [null, [], "x", {}, { ...CURRENT, name: "claude-agent-acp" }, { ...CURRENT, name: "@zed-industries/claude-agent-acp" }]) expect(allowed(info), JSON.stringify(info)).toBe(false);
});
