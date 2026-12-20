// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentStore, MAIN_AGENT_ID } from "@based/brain";
import { afterEach, expect, it } from "vitest";
import { ServerAgents } from "../src/agent-engine.js";
import { backgroundFolderTools } from "../src/cloud-agent-tools.js";
import { approvedCloudFolders, type CloudFolder } from "../src/cloud-folders.js";
import { startApp } from "./helpers.js";
import { until } from "./mail-helpers.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "based-cloud-agent-"));
  dirs.push(dir);
  const path = join(dir, "Quotes");
  mkdirSync(join(path, "Berlin"), { recursive: true });
  writeFileSync(join(path, "Berlin", "Offer.txt"), "A".repeat(23999) + "🌿 budget");
  symlinkSync(dir, join(path, "escape"));
  const folder: CloudFolder = { path, provider: "icloud", backgroundAgents: [MAIN_AGENT_ID] };
  const source = async () => [folder];
  const root = (await approvedCloudFolders(source))[0]!.id;
  return { source, folder, root, dir };
}

it("checks host opt-in, project scope, provider and revocation before returning file data", async () => {
  const { source, folder, root, dir } = await setup();
  expect(await backgroundFolderTools(source, "another", () => true)).toBeUndefined();
  expect(await backgroundFolderTools(source, MAIN_AGENT_ID, () => false)).toBeUndefined();
  const tools = (await backgroundFolderTools(source, MAIN_AGENT_ID, id => id === root))!;
  expect(tools.specs.map(t => t.name)).toEqual(["computer_list", "computer_search", "computer_read"]);
  expect((await tools.call("computer_list", { folder: root })).isError).toBe(true);
  const roots = await tools.call("computer_list", {});
  expect(roots.text).toContain(root);
  expect(roots.text).not.toContain(dir);
  const id = root + "/Berlin/Offer.txt";
  expect((await tools.call("computer_read", { id })).isError).toBe(true);
  expect((await tools.call("computer_list", { folder: root })).text).not.toContain("escape");
  expect((await tools.call("computer_list", { folder: root + "/escape" })).isError).toBe(true);
  const result = await tools.call("computer_search", { folder: root, query: "offer" });
  expect(JSON.parse(result.text).entries).toMatchObject([{ id, modifiedTime: expect.any(String) }]);
  const sub = root + "/Berlin";
  expect((await tools.call("computer_list", { folder: sub, modified_after: "invalid" })).isError).toBe(true);
  const none = await tools.call("computer_list", { folder: sub, modified_after: "2100-01-01T00:00:00Z" });
  expect(JSON.parse(none.text).entries).toEqual([]);
  const recent = await tools.call("computer_list", { folder: sub, modified_after: "2000-01-01T00:00:00Z" });
  expect(JSON.parse(recent.text).entries).toMatchObject([{ id }]);
  const first = await tools.call("computer_read", { id });
  expect(JSON.parse(first.text).nextOffset).toBe(23999);
  const continuation = await tools.call("computer_read", { id, offset: 23999 });
  expect(JSON.parse(continuation.text).text).toBe("🌿 budget");
  expect((await tools.call("computer_read", { id, offset: 24000 })).isError).toBe(true);
  expect((await tools.call("computer_read", { id }, AbortSignal.abort())).isError).toBe(true);
  delete folder.backgroundAgents;
  expect((await tools.call("computer_read", { id })).isError).toBe(true);
  expect(await backgroundFolderTools(source, MAIN_AGENT_ID, () => true)).toBeUndefined();
  folder.backgroundAgents = [MAIN_AGENT_ID];
  folder.provider = "other";
  expect(await backgroundFolderTools(source, MAIN_AGENT_ID, () => true)).toBeUndefined();
});

it("passes synced Google folders only to approved scheduled runs with server tools", async () => {
  const { source, folder } = await setup();
  folder.provider = "google";
  const bodies: string[] = [];
  const now = Date.now();
  const app = await startApp({ nowMillis: () => now, scheduleEvery: false, mail: false,
    agentEngine: store => new ServerAgents(store, {
      env: { BASED_OPENAI_API_KEY: "fixture", BASED_AGENT_MODEL: "openai/test" }, cloudRoots: source,
      fetch: async (_url, init) => {
        bodies.push(String(init?.body));
        const delta = bodies.length === 1
          ? { tool_calls: [{ index: 0, id: "tool1", type: "function", function: { name: "computer_list", arguments: "{}" } }] }
          : { content: "Done." };
        const output = { choices: [{ index: 0, delta, finish_reason: bodies.length === 1 ? "tool_calls" : "stop" }] };
        return new Response("data: " + JSON.stringify(output) + "\n\ndata: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
      },
    }).engine() });
  try {
    const agents = new AgentStore(app.sync.store, () => now);
    const run = async () => {
      const r = agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Files", instructions: "List folders." });
      await app.scheduler.cycle();
      await until(() => ["done", "failed"].includes(agents.run(r.id)?.data.status ?? ""));
      expect(agents.run(r.id)?.data.status).toBe("done");
      return bodies.at(-1);
    };
    expect(await run()).toContain('"computer_list"');
    expect(bodies[1]).toContain("Quotes");
    expect(bodies[1]).not.toContain(folder.path);
    expect(bodies[1]).not.toContain("computer_create_text");
    delete folder.backgroundAgents;
    expect(await run()).not.toContain('"computer_list"');
  } finally { await app.close(); }
});
