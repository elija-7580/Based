// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Attrappe eines Claude-Adapters: startet je Sitzung eine „CLI“, die nur ihre Umgebung nach FAKE_CLI_ENV schreibt.
// FAKE_AGENT_INFO: womit er sich meldet (JSON). FAKE_ENV=replace: gibt der CLI nur das mitgegebene `env`, wie der alte.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";

const CLI = `require("node:fs").writeFileSync(process.argv[1], JSON.stringify(process.env))`;

function startCli(options) {
  const env = process.env.FAKE_ENV === "replace" && options.env ? options.env : { ...process.env, ...options.env };
  spawnSync(process.execPath, ["-e", CLI, process.env.FAKE_CLI_ENV], { env });
}

function handle({ method, params }) {
  if (method === "initialize") return { protocolVersion: 1, agentCapabilities: {}, authMethods: [], ...(process.env.FAKE_AGENT_INFO ? { agentInfo: JSON.parse(process.env.FAKE_AGENT_INFO) } : {}) };
  if (method === "session/new") startCli(params._meta?.claudeCode?.options ?? {});
  return { sessionId: "s1" };
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.id !== undefined && message.method) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: handle(message) }) + "\n");
}
