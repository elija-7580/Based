// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { CodingClient, CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { post, startApp, TOKEN } from "./helpers.js";

const program = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));

test("an explicit handoff creates a fresh session even with the same program and named account", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "handoff-")));
  const agent = { ...DEFAULT_AGENTS.find(a => a.id === "codex")!, command: process.execPath, args: [program] };
  const coding = new CodingSessions({
    roots: [cwd], agents: () => [agent],
    connect: (a, dir, roots, permissions) => spawnAgent(a, { cwd: dir, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }),
  });
  coding.profile = a => a;
  const app = await startApp({ coding, scheduleEvery: false });
  try {
    const client = new CodingClient({ url: app.url, token: TOKEN });
    const target = { agent: "codex", cwd, account: "11111111-2222-4333-8444-555555555555" };
    const first = await client.create(target);
    await client.prompt(first.id, "hello");
    await expect.poll(() => coding.get(first.id)?.state).toBe("idle");
    const initial = await client.events(first.id, 0);
    expect(initial.events).toContainEqual(expect.objectContaining({ type: "result" }));

    const next = await client.create({ ...target, handoffFrom: first.id });
    expect(next.id).not.toBe(first.id);
    expect(next).toMatchObject({ state: "idle", account: target.account, handoffFrom: first.id });
    const carried = await client.events(next.id, 0);
    expect(carried.events.slice(0, initial.next)).toEqual(initial.events);
    expect(carried.events.slice(initial.next)).toEqual([expect.objectContaining({ type: "notice" })]);
    await client.prompt(next.id, "second turn");
    await expect.poll(() => coding.get(next.id)?.state).toBe("idle");
    expect((await client.events(first.id, 0)).events).toEqual(initial.events);

    // Older clients stop reading on the first result and must see only their own turn.
    const response = await post(app.url + "/coding/sessions", { ...target, handoffFrom: next.id });
    expect(response.status).toBe(201);
    const legacy = response.body!.id as string;
    expect(legacy).not.toBe(next.id);
    expect((await client.events(legacy, 0)).events).toEqual([]);
    await client.prompt(legacy, "third turn");
    await expect.poll(() => coding.get(legacy)?.state).toBe("idle");
    const events = (await client.events(legacy, 0)).events;
    expect(events.filter(e => e.type === "result")).toHaveLength(1);
    expect(JSON.stringify(events)).toContain("second turn");
    const last = await client.create({ ...target, handoffFrom: legacy });
    expect((await client.events(last.id, 0)).events).toEqual([...((await client.events(next.id, 0)).events), ...events, expect.objectContaining({ type: "notice" })]);
  } finally {
    await app.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
