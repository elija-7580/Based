// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentReplays, AgentStore, MAIN_AGENT_ID, ModelEngine, type AIProvider } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { configuredReplays, initReplayDirectory, replayStorage } from "../src/replay.js";
import { Scheduler } from "../src/scheduler.js";

describe.skipIf(!process.getuid)("server replay", () => {
  let root: string, dir: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "based-replay-test-"));
    dir = join(root, "traces");
    vi.stubEnv("BASED_REPLAY_DIR", dir);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("opts in only after explicit setup and rejects public directories, keys, links and traversal", () => {
    expect(configuredReplays()).toBeUndefined();
    initReplayDirectory(dir);
    expect(() => initReplayDirectory(dir)).toThrow();
    const disk = replayStorage(dir);
    expect(() => disk.remove("../other")).toThrow();
    expect(() => disk.write("../other", "data")).toThrow();
    chmodSync(dir, 0o755);
    expect(configuredReplays()).toBeUndefined();
    chmodSync(dir, 0o700);
    chmodSync(dir + ".key", 0o644);
    expect(configuredReplays()).toBeUndefined();
    chmodSync(dir + ".key", 0o600);
    const id = crypto.randomUUID();
    symlinkSync(dir + ".key", join(dir, id + ".rpl"));
    expect(() => disk.read(id)).toThrow();
    vi.stubEnv("BASED_REPLAY_DIR", "");
    expect(configuredReplays()).toBeUndefined();
  });

  it("authenticates both contents and the trace identity, and allows deletion of corrupted files", () => {
    initReplayDirectory(dir);
    const disk = replayStorage(dir);
    const id = crypto.randomUUID(), other = crypto.randomUUID();
    disk.write(id, "private");
    const bytes = readFileSync(join(dir, id + ".rpl"));
    writeFileSync(join(dir, other + ".rpl"), bytes, { mode: 0o600 });
    expect(() => disk.read(other)).toThrow();
    bytes[bytes.length - 1] = bytes.at(-1)! ^ 1;
    writeFileSync(join(dir, id + ".rpl"), bytes);
    expect(() => disk.read(id)).toThrow();
    new AgentReplays({ storage: disk }).clear();
    expect(disk.ids()).toEqual([]);
  });

  it("records a scheduler turn at the model and tool boundary, replays after restart without writes or billing", async () => {
    initReplayDirectory(dir);
    const store = new WorkspaceStore({ node: "offline", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store);
    const run = agents.createRun({ title: "secret project", kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID });
    const stream = vi.fn<AIProvider["stream"]>(async messages => ({
      message: messages.at(-1)?.role === "tool" ? { role: "assistant", content: "private result" } :
        { role: "assistant", content: "", toolCalls: [{ id: "a", name: "read", arguments: {} }] },
      thinking: "", usage: { inputTokens: 17, outputTokens: 4 },
    }));
    const call = vi.fn(async () => ({ text: "private data", isError: false }));
    const scheduler = new Scheduler(store, { engine: ({ policy }) => new ModelEngine({
      model: "m", provider: { id: "local", displayName: "local", models: ["m"], stream },
      tools: { specs: [{ name: "read", inputSchema: {}, description: "" }], isWrite: () => false, call }, policy,
    }) });
    await scheduler.runner!.start(run.id);
    scheduler.stop();
    const before = agents.run(run.id)!.data;
    expect(before.status).toBe("done");
    expect(before.usage.inputTokens).toBe(34);
    const offline = new AgentReplays({ storage: replayStorage(dir) });
    const [trace] = offline.list();
    expect(trace).toMatchObject({ runID: run.id, models: 2, tools: 1, mode: "effects" });
    const file = readFileSync(join(dir, trace!.id + ".rpl")).toString("utf8");
    expect(file).not.toContain("private data");
    expect(file).not.toContain("secret project");
    expect(file).not.toContain("private result");
    expect((await offline.replay(trace!.id)).text).toBe("private result");
    expect(stream).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledTimes(1);
    expect(agents.run(run.id)!.data).toEqual(before);
    expect(JSON.stringify(before)).not.toContain(trace!.id);
  });
});
