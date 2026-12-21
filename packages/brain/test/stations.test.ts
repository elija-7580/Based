// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { OpenAIProvider } from "../src/providers/openai.js";
import { ModelEngine, executeTool } from "../src/engine.js";
import { stationTools } from "../src/stations.js";
import type { ChatMessage } from "../src/messages.js";

const tools = stationTools([{id:"lab", name:"Lab", agents:["chat"]}], async () => ({ text: "window", jpeg: "ZmFrZQ==" }))!;
const call = { id: "shot", name: "desktop_control", arguments: { device: "lab", op: "screen", app: "Preview" } };
const signal = new AbortController().signal;

it("blocks computer use in plan mode and requires approval even under allow rules", async () => {
  for (const mode of ["plan", "free"] as const) {
    const result = await executeTool(tools, call, { mode, rules: () => "allow" }, signal, () => undefined);
    expect(result.jpeg).toBeUndefined();
  }
  expect((await tools.call("device_status", call.arguments)).isError).toBe(true);
  expect((await tools.call(call.name, {...call.arguments, device:"other"})).isError).toBe(true);
});

it("keeps screenshots out of the event transcript and passes them to a vision model", async () => {
  const provider = new OpenAIProvider({ apiKey: "test" });
  let request: ChatMessage[] = [];
  let count = 0;
  const engine = new ModelEngine({ model: "test", tools, policy: { mode: "ask", approve: async () => true },
    provider: { ...provider, stream: async messages => {
      request = messages.slice();
      return { message: { role: "assistant", content: "", toolCalls: count++ === 0 ? [call] : [] },
        usage: { inputTokens: 1, outputTokens: 1 }, thinking: "", stopReason: "end_turn" };
    } } });
  const events = [];
  for await (const event of engine.run({ prompt: "See window" }, signal)) events.push(event);
  expect(JSON.stringify(events)).not.toContain("ZmFrZQ==");
  expect(request.at(-1)?.jpeg).toBe("ZmFrZQ==");
  const options = { model: "test", tools: [], maxTokens: 200 };
  expect(JSON.stringify(provider.requestBody(request, options))).toContain("data:image/jpeg;base64,ZmFrZQ==");
  expect(JSON.stringify(new AnthropicProvider({apiKey:"test"}).request(request, options).body)).toContain("ZmFrZQ==");
});
