// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentStore, CodingSessions } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { ServerAgents } from "../src/agent-engine.js";
import { FakeMailTransport } from "../src/mail/index.js";
import { startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const root = mkdtempSync(join(tmpdir(), "mail-abo-"));
const fake = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
writeFileSync(join(root, "codex"), "#!/bin/sh\nif [ \"$1\" = login ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi\necho 'codex-cli 0.58.0'\n");
chmodSync(join(root, "codex"), 0o755);
const coding = new CodingSessions({
  agents: () => [{ id: "codex", name: "codex", command: process.execPath, args: [fake], enabled: true, env: {}, icon: "", note: "" }],
  roots: [root],
  connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }),
});
const codingHost = { home: root, env: { PATH: root }, approvedEnv: {} };
const transport = new FakeMailTransport();
const box = transport.mailbox(ME);
const app = await startApp({
  allowedOrigin: process.argv[2], coding, codingHost, mail: { transport }, scheduleEvery: 100,
  agentEngine: (store, ctx) => new ServerAgents(store, { coding, codingHost, env: {}, mail: ctx.mail }).engine(),
});
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
const agents = new AgentStore(app.sync.store);
agents.saveMain(d => { d.permissions.mode = "free"; });
agents.createSchedule("Mail", "", "[mail:triage] Summarise, prepare reply and task.", { trigger: { kind: "event", event: "mail.received" } });
await app.mail.addAccount(accountInput());
await until(async () => (await app.mail.accounts())[0]?.state === "connected");
for (let i = 0; i < 2; i++) await box.deliver({ from: "anna@example.org", subject: "Lunch", messageId: "<one@example.org>", text: "Lunch on Tuesday?" });
for (let i = 0; i < 200; i++) {
  const runs = agents.runs();
  const run = runs[0]?.data;
  if (runs.length > 1 || run?.status === "failed") throw new Error(String(run?.result));
  if (run?.status === "done" && run.modelRef === "chatgpt/auto" && run.mailTaskID && !box.sent.length && run.result?.includes("Anna asks")) {
    process.send?.(app.url);
    break;
  }
  await new Promise(r => setTimeout(r, 50));
  if (i === 199) throw new Error("No completed mail run: " + JSON.stringify(run));
}
