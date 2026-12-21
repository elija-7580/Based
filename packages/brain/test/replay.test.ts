// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it, vi } from "vitest";
import { AgentReplays, REPLAY_BYTES, REPLAY_COUNT, type ReplayStorage } from "../src/agents/replay.js";
import { ModelEngine, runTurn, ScriptedEngine, type ChatEngine, type ToolPolicy } from "../src/engine.js";
import { AIError, type AIProvider, type AIResponse } from "../src/messages.js";
import type { ChatEvent } from "../src/events.js";

const request = { prompt: "Make one change", system: "Use the saved page" };
const reply = (content: string): AIResponse => ({
  message: { role: "assistant", content }, usage: { inputTokens: 5, outputTokens: 6 }, thinking: "",
});

function fixture(policy: ToolPolicy = { mode: "free" }) {
  const stream = vi.fn<AIProvider["stream"]>(async (messages, opts) => {
    if (messages.some(m => m.role === "tool")) {
      opts.onEvent?.({ type: "textDelta", text: messages.at(-1)!.content });
      return reply(messages.at(-1)!.content);
    }
    const r = reply("");
    r.message.toolCalls = [{ id: "1", name: "write", arguments: { title: "note" } }];
    return r;
  });
  const call = vi.fn(async () => ({ text: "stored", isError: false }));
  const engine = new ModelEngine({
    provider: { id: "local", displayName: "Test", models: ["m"], stream },
    model: "m", policy, today: () => "2000-01-01",
    tools: { specs: [{ name: "write", inputSchema: {}, description: "" }], isWrite: () => true, call },
  });
  return { engine, stream, call };
}

async function capture(replays: AgentReplays, engine: ChatEngine) {
  const session = replays.capture("run", engine, request);
  const events: ChatEvent[] = [];
  for await (const event of runTurn(session?.engine ?? engine, request, new AbortController().signal)) {
    events.push(event);
    session?.push(event);
  }
  session?.finish();
  return events;
}

function memory() {
  const rows = new Map<string, string>();
  const storage: ReplayStorage = {
    ids: () => [...rows.keys()].reverse(),
    read: id => rows.get(id),
    write(id, body) { rows.set(id, body); },
    remove(id) { rows.delete(id); },
  };
  const replays = new AgentReplays({ storage });
  replays.setEnabled(true);
  return { replays, rows, storage };
}

describe("private agent replay", () => {
  it("runs unchanged when disabled, discards in-flight captures on clear", async () => {
    const replays = new AgentReplays();
    const { engine, call } = fixture();
    await capture(replays, engine);
    expect(call).toHaveBeenCalledTimes(1);
    expect(replays.list()).toEqual([]);
    replays.setEnabled(true);
    const session = replays.capture("run", engine, request)!;
    replays.setEnabled(false);
    replays.setEnabled(true);
    session.push({ type: "result", isError: false, text: "late" });
    session.finish();
    expect(replays.list()).toEqual([]);
  });

  it.each([true, false])("replays model, permissions and tool without calling anything twice, approved %s", async approved => {
    const approve = vi.fn(async () => approved);
    const { engine, call, stream } = fixture({ mode: "ask", approve });
    const { replays } = memory();
    const events = await capture(replays, engine);
    const [summary] = replays.list();
    expect(summary).toMatchObject({ mode: "effects", status: "done", models: 2, tools: 1 });
    expect(JSON.stringify(summary)).not.toContain("note");
    const result = await replays.replay(summary!.id, request);
    expect(result.events).toEqual(events);
    expect(result.text).toBe(approved ? "stored" : "The user declined this action.");
    expect(approve).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledTimes(approved ? 1 : 0);
    expect(stream).toHaveBeenCalledTimes(2);
    await expect(replays.replay(summary!.id, { ...request, prompt: "Changed" })).rejects.toThrow("request mismatch");
  });

  it("replays context errors, truncated responses and provider failures", async () => {
    const { replays } = memory();
    const { engine, stream } = fixture();
    stream.mockRejectedValueOnce(AIError.http(413, "context_length_exceeded"))
      .mockResolvedValueOnce({ ...reply("first"), stopReason: "length" })
      .mockResolvedValueOnce(reply(" second"));
    const events = await capture(replays, engine);
    expect((await replays.replay(replays.list()[0]!.id)).events).toEqual(events);
    expect(stream).toHaveBeenCalledTimes(3);
    stream.mockRejectedValueOnce(new Error("network unavailable"));
    await capture(replays, engine);
    const failed = await replays.replay(replays.list()[0]!.id);
    expect(failed.events.at(-1)).toMatchObject({ type: "failed", message: "network unavailable" });
    expect(failed.summary.status).toBe("failed");
    expect(stream).toHaveBeenCalledTimes(4);
  });

  it("fails closed on changed model inputs, tool order, final result and unconsumed effects", async () => {
    const { replays, rows } = memory();
    const { engine, call, stream } = fixture();
    await capture(replays, engine);
    const id = replays.list()[0]!.id;
    const json = rows.get(id)!;
    const t = JSON.parse(json) as { request: typeof request; events: ChatEvent[]; effects: { key: string }[] };
    for (const invalid of [
      { ...t, request: { ...request, system: "changed" } },
      { ...t, effects: [t.effects[0], { ...t.effects[1], key: "other tool" }, t.effects[2]] },
      { ...t, effects: [t.effects[0], t.effects[2], t.effects[1]] },
      { ...t, events: [...t.events.slice(0, -1), { type: "result", text: "changed", isError: false }] },
      { ...t, effects: t.effects.concat(t.effects) },
    ]) {
      rows.set(id, JSON.stringify(invalid));
      await expect(replays.replay(id)).rejects.toThrow(/mismatch/);
    }
    expect(stream).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("keeps opaque engines clearly marked as event playback and bounds attempts independently", async () => {
    const { replays } = memory();
    const engine = new ScriptedEngine({ script: [{ text: "from CLI" }] });
    for (let n = 0; n < REPLAY_COUNT + 3; n++) await capture(replays, engine);
    expect(replays.list()).toHaveLength(REPLAY_COUNT);
    const first = replays.list()[0]!;
    expect(first.mode).toBe("events");
    expect((await replays.replay(first.id)).text).toBe("from CLI");
    replays.remove(first.id);
    await expect(replays.replay(first.id)).rejects.toThrow("Missing");
  });

  it("drops oversize recordings and survives storage errors without failing live execution", async () => {
    const { replays, storage } = memory();
    await capture(replays, new ScriptedEngine({ script: [{ event: { type: "notice", text: "x".repeat(REPLAY_BYTES) } }] }));
    expect(replays.list()).toEqual([]);
    storage.write = () => { throw new Error("full"); };
    const { engine, call } = fixture();
    expect((await capture(replays, engine)).at(-1)).toMatchObject({ type: "result", text: "stored" });
    expect(call).toHaveBeenCalledTimes(1);
    expect(replays.list()).toEqual([]);
  });
});

it("discards an attempt containing a transient device frame", async () => {
  const replays = new AgentReplays();
  replays.setEnabled(true);
  const { engine, call } = fixture();
  const result = { text: "Visible controls", isError: false, jpeg: "private-screen" };
  call.mockResolvedValue(result);
  await capture(replays, engine);
  expect(call).toHaveBeenCalledOnce();
  expect(replays.list()).toEqual([]);
});
