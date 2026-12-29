// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { AnthropicProvider, ContextBudget, ModelEngine, OpenAIProvider, RedactingProvider, Redactor, runTurn, validChatImages, type ChatImage, type ChatMessage } from "../src/index.js";
import { collect, ScriptedProvider } from "./helpers.js";

const images: ChatImage[] = [
  { mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIAK4vQpgAAAABJRU5ErkJggg==" },
  { mimeType: "image/jpeg", data: "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==" },
];
const opts = { model: "test", tools: [], maxTokens: 100 };
const signal = new AbortController().signal;

it("checks type, signature, encoding, number and total decoded bytes", () => {
  expect(validChatImages(images)).toBe(true);
  for (const value of [null, [], [null], [...images, ...images, ...images], [{ ...images[0], mimeType: "image/jpeg" }],
    [{ ...images[0], data: images[0]!.data + "????" }], [{ ...images[1], data: "/9j/" + "a".repeat(8 * 1024 * 1024) }]]) {
    expect(validChatImages(value)).toBe(false);
  }
});

it("encodes both pictures in order, without empty text or changing device results", () => {
  const chat: ChatMessage[] = [{ role: "user", content: "detail?", images }, { role: "user", content: "", images },
    { role: "user", content: "frame", jpeg: "old" }];
  const open = new OpenAIProvider({ apiKey: "test" }).requestBody(chat, opts);
  const api = new AnthropicProvider({ apiKey: "test" }).request(chat, opts).body;
  const prompt = { type: "text", text: "detail?" };
  const urls = images.map(i => ({ type: "image_url", image_url: { url: "data:" + i.mimeType + ";base64," + i.data } }));
  const parts = images.map(i => ({ type: "image", source: { type: "base64", media_type: i.mimeType, data: i.data } }));
  expect(open.messages).toMatchObject([{ content: [prompt, ...urls] }, { content: urls }, { content: [{ text: "frame" }, { image_url: { url: "data:image/jpeg;base64,old" } }] }]);
  expect(api.messages).toMatchObject([{ content: [prompt, ...parts] }, { content: parts }, { content: [{ text: "frame" }, { source: { data: "old" } }] }]);
  expect(ContextBudget.tokensOf(chat[1]!)).toBe(4 + 2 * ContextBudget.imageTokens);
});

it("forwards only to an opted-in transport, keeps bytes out of errors and events", async () => {
  const provider = Object.assign(new ScriptedProvider([{ text: "blue" }, { error: new Error(images[0]!.data) }]), { imageInput: true });
  const engine = new ModelEngine({ provider, model: "test" }).withStream(p => p.stream.bind(p));
  const request = { prompt: "Which colour?", images };
  for (const end of ["result", "failed"]) {
    const events = await collect(runTurn(engine, request, signal));
    expect(events.at(-1)?.type).toBe(end);
    expect(JSON.stringify(events)).not.toContain(images[0]!.data);
    expect(provider.seen.at(-1)?.at(-1)?.images).toEqual(images);
  }
  for (const blocked of [new ScriptedProvider([]), new RedactingProvider(provider, new Redactor())]) {
    const events = await collect(runTurn(new ModelEngine({ provider: blocked, model: "test" }), request, signal));
    expect(events).toMatchObject([{ type: "failed", message: expect.stringContaining("privacy") }]);
  }
  expect(provider.seen).toHaveLength(2);
});
