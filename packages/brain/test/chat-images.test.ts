// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnthropicProvider, ContextBudget, ModelEngine, OpenAIProvider, RedactingProvider, Redactor, RetryPolicy, runTurn, validChatImages, type ChatImage, type ChatMessage } from "../src/index.js";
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

describe("Umleitungen", () => {
  let home: Server, other: Server, to = "";
  const got: { path: string; body: string }[] = [], sent: string[] = [];
  const listen = (s: Server) => new Promise<string>((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
  const text = async (req: IncomingMessage) => { let all = ""; for await (const c of req) all += String(c); return all; };
  beforeAll(async () => {
    other = createServer((req, res) => void text(req).then((body) => { got.push({ path: req.url!, body }); res.writeHead(200, { "content-type": "text/event-stream" }).end('data: {"choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'); }));
    to = await listen(other);
    home = createServer((req, res) => void text(req).then((body) => { sent.push(body); res.writeHead(307, { location: to + req.url! }).end(); }));
  });
  afterAll(() => { home.close(); other.close(); });

  it("ein Bild geht nur an die Adresse, die dasteht; Text folgt wie bisher", async () => {
    const baseURL = await listen(home), retry = new RetryPolicy({ maxAttempts: 1 });
    const compatible = new OpenAIProvider({ apiKey: "k", baseURL, retry }), anthropic = new AnthropicProvider({ apiKey: "k", baseURL, retry });
    for (const provider of [compatible, anthropic]) {
      const engine = new ModelEngine({ provider: Object.assign(provider, { imageInput: true }), model: "m" });
      const events = await collect(runTurn(engine, { prompt: "Read this", images }, signal));
      expect(events.at(-1)).toMatchObject({ type: "failed", message: expect.stringContaining("Based never follows a redirect with a picture.") });
    }
    expect(sent).toHaveLength(2);
    expect(got).toEqual([]);
    const plain = await collect(runTurn(new ModelEngine({ provider: compatible, model: "m" }), { prompt: "Hello" }, signal));
    expect(plain.at(-1)).toMatchObject({ type: "result", text: "hi" });
    expect(got).toHaveLength(1);
  });
});
