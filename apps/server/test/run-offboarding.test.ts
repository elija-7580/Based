// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentStore, MAIN_AGENT_ID } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { get, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async original => (await import("./scrypt-once.js")).scryptOnce(await original()));

async function setupAdmin(url: string) {
  const password = "correct horse battery";
  await post(url + "/account/v1/setup", { login: "owner@example.org", password });
  const invite = await post(url + "/members/v1/invites", { login: "admin@example.org", role: "admin" });
  const joined = await post(url + "/members/v1/join", { code: invite.body!.code, password }, {});
  const admin = { Authorization: "Bearer " + String(joined.body!.token) };
  const members = (await get(url + "/members/v1")).body!.members as { id: string }[];
  return { admin, account: members[0]!.id };
}

it.each(["remove", "role"])("cuts off only the initiating admin's runs on %s", async action => {
  const started = vi.fn<(signal: AbortSignal) => void>();
  const app = await startApp({ scheduleEvery: false, mail: false, agentEngine: () => () => ({
    label: "Local",
    async *run(_, signal) {
      started(signal);
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      yield { type: "text", text: "Late response" };
    },
  }) });
  try {
    const { admin, account } = await setupAdmin(app.url);
    const path = app.url + "/members/v1/accounts/" + account;
    const client = new AgentStore(new WorkspaceStore({ node: "client", persistence: new MemoryPersistence() }));
    const server = new AgentStore(app.sync.store);
    const create = (agents: AgentStore, parentID?: string) => agents.createRun({
      kind: "subagent", status: "queued", title: "Test", agentID: MAIN_AGENT_ID, ...(parentID ? { parentID } : {}),
    }).id;
    const first = create(client), waiting = create(client), owner = create(server);
    const schedule = client.createSchedule("Brief", "every 10m", "Summarise").id;
    const records = [first, waiting, schedule].map(key => client.store.record(`block:${key}`));
    expect((await post(app.url + "/sync/v2/push", { records, deletions: [] }, admin)).status).toBe(200);
    const child = create(server, first);
    const scheduled = server.createRun({ kind: "schedule", status: "queued", title: "Test", agentID: MAIN_AGENT_ID, scheduleID: schedule }).id;
    const otherApp = await post(app.url + "/devices/mcp", { name: "Owner app", commands: [] });
    const commands = app.url + "/devices/mcp/" + (otherApp.body!.device as { id: string }).id + "/commands";
    expect((await get(commands, admin)).status).toBe(404);
    expect((await post(commands, { commands: [] }, admin)).status).toBe(404);
    expect((await post(commands, { commands: [] })).status).toBe(200);
    const runner = app.scheduler.runner!;
    const finished = runner.start(first);
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect((await post(path + "/" + action, { role: "member" })).status).toBe(200);
    expect(started.mock.calls[0]![0].aborted).toBe(true);
    await finished;
    for (const key of [first, waiting, child, scheduled]) expect(server.run(key)?.data.status).toBe("cancelled");
    expect(server.run(first)?.data.result ?? "").not.toContain("Late response");
    expect(server.run(owner)?.data.status).toBe("queued");
    expect((await get(app.url + "/sync/v2/info", admin)).status).toBe(401);
    if (action === "role") expect((await post(path + "/role", { role: "admin" })).status).toBe(200);
    server.retryRun(waiting);
    expect(server.run(waiting)?.data.status).toBe("queued");
    await runner.start(waiting);
    expect(started).toHaveBeenCalledOnce();
    expect((await post(app.url + "/mcp?run=" + waiting, {})).status).toBe(403);
  } finally { await app.close(); }
});

it("retains the initiating account through a restart without putting it into synced run data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-run-access-"));
  const opts = { db: join(dir, "server.sqlite"), scheduleEvery: false as const };
  try {
    const app = await startApp(opts);
    let account: string, run: string;
    try {
      const setup = await setupAdmin(app.url);
      account = setup.account;
      const client = new AgentStore(new WorkspaceStore({ node: "client", persistence: new MemoryPersistence() }));
      run = client.createRun({ kind: "subagent", status: "queued", title: "Test", agentID: MAIN_AGENT_ID }).id;
      const records = [client.store.record(`block:${run}`)];
      expect((await post(app.url + "/sync/v2/push", { records }, setup.admin)).status).toBe(200);
      expect(JSON.stringify(new AgentStore(app.sync.store).run(run)?.data)).not.toContain(account);
    } finally { await app.close(); }
    const next = await startApp(opts);
    try {
      expect((await post(next.url + "/members/v1/accounts/" + account + "/remove", {})).status).toBe(200);
      expect(new AgentStore(next.sync.store).run(run)?.data.status).toBe("cancelled");
    } finally { await next.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
