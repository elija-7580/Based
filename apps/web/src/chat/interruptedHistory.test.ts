// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { compactEvents, foldTranscript, historyFromEvents, parseChatEvents, ZERO_USAGE, type ChatRequest, type StoredChatEvent } from "@based/brain";
import { expect, it, vi } from "vitest";
import { ChatController, type ChatBackend, type MaskedWrite } from "./controller.js";

const preview = "unconfirmed preview";
const marker = "(interrupted – incomplete response)";

async function reopen(events: StoredChatEvent[]) {
  const saved = JSON.stringify(compactEvents(events));
  const requests: ChatRequest[] = [];
  const backend: ChatBackend = {
    chatList: async () => [],
    chatCreate: async () => { throw new Error("unexpected chat"); },
    chatLoad: async id => ({
      info: { id, title: id, createdAt: 0, updatedAt: 0, usage: ZERO_USAGE, events: events.length },
      events: parseChatEvents(JSON.parse(saved)),
    }),
    chatSave: async (_, base, tail) => ({ events: base + tail.length }),
    chatDelete: async () => {},
    chatToolSpecs: async () => ({ specs: [], write: [] }),
    chatTool: async () => { throw new Error("unexpected tool"); },
  };
  const chat = new ChatController({ backend });
  chat.setEngineFactory(() => ({ label: "test", async *run(req) {
    requests.push(req);
    yield { type: "text", text: "ok" };
    yield { type: "result", text: "ok", isError: false };
  } }));
  await chat.open("main");
  return { chat, requests };
}

const start: StoredChatEvent[] = [
  { type: "userMessage", text: "first" }, { type: "textDelta", text: "unconfirmed " }, { type: "textDelta", text: "preview" },
];

it.each<StoredChatEvent>([
  { type: "failed", message: "lost connection" },
  { type: "failed", message: "Stopped.", stopped: true },
  { type: "result", text: "private diagnostic", isError: true },
])("keeps the preview visible but out of the next model request after $type", async end => {
  const { chat, requests } = await reopen([...start, end]);
  const events = chat.getState().events;
  expect(foldTranscript(events).items[1]).toMatchObject({ kind: "assistant", turn: { text: preview, isError: true } });
  expect(historyFromEvents(events).at(-1)?.content).toBe(preview);
  chat.send("next");
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.history).toEqual([{ role: "user", content: "first" }, { role: "assistant", content: marker }]);
  expect(historyFromEvents(events).at(-1)?.content).toBe(preview);
});

it("retains confirmed tool output and a later successful reply across a missing end", async () => {
  const { chat, requests } = await reopen([
    start[0]!, { type: "text", text: "checking" }, { type: "toolUse", id: "1", name: "search", input: {} },
    { type: "toolResult", id: "1", output: "found", isError: false }, ...start.slice(1),
    { type: "toolStart", id: "2", name: "write" }, { type: "toolInputDelta", id: "2", json: "{" },
    { type: "userMessage", text: "second" }, { type: "textDelta", text: "confirmed" }, { type: "result", text: "confirmed", isError: false },
  ]);
  chat.send("next");
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.history).toEqual([
    { role: "user", content: "first" },
    { role: "assistant", content: "checking", toolCalls: [{ id: "1", name: "search", arguments: {} }] },
    { role: "tool", toolCallID: "1", content: "found" },
    { role: "assistant", content: marker }, { role: "user", content: "second" }, { role: "assistant", content: "confirmed" },
  ]);
});

it("does not promote a partial response to a fact when summarizing", async () => {
  const { chat } = await reopen([...start, { type: "failed", message: "network" }]);
  const write = vi.fn<MaskedWrite>().mockResolvedValue("summary");
  vi.spyOn(chat, "maskedWrite").mockResolvedValue(write);
  await expect(chat.compact()).resolves.toBe(1);
  expect(write.mock.calls[0]?.[1]).toContain("Based: " + marker);
  expect(write.mock.calls[0]?.[1]).not.toContain(preview);
});

it("keeps earlier confirmed text and tool receipts when the final stream fails", async () => {
  const { chat, requests } = await reopen([
    start[0]!, { type: "text", text: "checking" },
    { type: "toolUse", id: "1", name: "search", input: {} },
    { type: "toolResult", id: "1", output: "found", isError: false },
    ...start.slice(1), { type: "failed", message: "lost connection" },
  ]);
  chat.send("next");
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.history).toEqual([
    { role: "user", content: "first" },
    { role: "assistant", content: "checking", toolCalls: [{ id: "1", name: "search", arguments: {} }] },
    { role: "tool", toolCallID: "1", content: "found" },
    { role: "assistant", content: marker },
  ]);
});

it("carries a successful result without text events into the next request exactly once", async () => {
  const { chat, requests } = await reopen([
    start[0]!, { type: "result", text: "only in result", isError: false },
    { type: "userMessage", text: "second" }, { type: "text", text: "full reply" },
    { type: "result", text: "full reply", isError: false },
  ]);
  expect(foldTranscript(chat.getState().events).items[1]).toMatchObject({ kind: "assistant", turn: { text: "only in result" } });
  chat.send("next");
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.history).toEqual([
    { role: "user", content: "first" }, { role: "assistant", content: "only in result" },
    { role: "user", content: "second" }, { role: "assistant", content: "full reply" },
  ]);
});

it("summarizes the successful result after a tool, excluding error details and duplicate text", async () => {
  const { chat } = await reopen([
    start[0]!, { type: "result", text: "private diagnostic", isError: true },
    { type: "userMessage", text: "second" }, { type: "textDelta", text: "confirmed" },
    { type: "result", text: "confirmed", isError: false },
    { type: "userMessage", text: "third" }, { type: "toolUse", id: "1", name: "search", input: {} },
    { type: "toolResult", id: "1", output: "found", isError: false },
    { type: "result", text: "only in result", isError: false },
  ]);
  const write = vi.fn<MaskedWrite>().mockResolvedValue("summary");
  vi.spyOn(chat, "maskedWrite").mockResolvedValue(write);
  await expect(chat.compact()).resolves.toBe(3);
  const prompt = write.mock.calls[0]?.[1] ?? "";
  expect(prompt).not.toContain("private diagnostic");
  expect(prompt.match(/confirmed/g)).toHaveLength(1);
  expect(prompt).toContain("Based: only in result");
});
