// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProviderEvent } from "@based/brain";
import { describe, expect, it, vi } from "vitest";
import { serverProvider } from "./serverProvider.js";

const server = { url: "https://s", token: "t" };
const lines = (...frames: unknown[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""));
const text = (t: string) => ({ event: { type: "textDelta", text: t } });
const result = { result: { text: "Hello world", toolCalls: [] } };

async function run(replies: (() => Response)[], reconnect = true) {
  const request = vi.fn(async () => (replies.shift() ?? (() => { throw new Error("one call too many"); }))());
  const events: ProviderEvent[] = [];
  const waiting: boolean[] = [];
  const answer = serverProvider(server, "openai/m", request as unknown as typeof fetch, reconnect ? (w) => waiting.push(w) : undefined)
    .stream([], { onEvent: (e: ProviderEvent) => events.push(e) } as never);
  const out = await answer.then((value) => ({ value }), (error: Error) => ({ error }));
  return { ...out, calls: request.mock.calls.length, events, waiting };
}

it("folgt mit einem Bild keiner Umleitung, ohne Bild wie bisher", async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) => lines(result));
  const provider = serverProvider(server, "openai/m", request as unknown as typeof fetch);
  for (const images of [undefined, [{ mimeType: "image/png" as const, data: "iVBORw0KGgo=" }]]) await provider.stream([{ role: "user", content: "a", ...(images ? { images } : {}) }], {} as never);
  expect(request.mock.calls.map(([, init]) => init.redirect)).toEqual([undefined, "error"]);
});

describe("Modell über den Server, der neu startet", () => {
  it("fragt nach einem Aussetzer noch einmal und zeigt den Text nicht doppelt", async () => {
    const r = await run([() => lines(text("Hello ")), () => new Response("", { status: 503 }), () => lines(text("Hello "), text("world"), result)]);
    expect(r).toMatchObject({ value: { text: "Hello world" }, calls: 3 });
    expect(r.events).toEqual([{ type: "textDelta", text: "Hello " }]);
    expect(r.waiting[0]).toBe(true);
    expect(r.waiting.at(-1)).toBe(false);
  }, 15_000);

  it("wiederholt nicht, sobald ein Werkzeug begonnen hat, und nicht ohne Rückmeldung an den Chat", async () => {
    const tool = await run([() => lines({ event: { type: "toolStart", id: "1", name: "create_page" } })]);
    expect(tool).toMatchObject({ calls: 1, error: expect.objectContaining({ message: expect.stringContaining("interrupted") }) });
    expect((await run([() => new Response("", { status: 503 })], false)).calls).toBe(1);
  });

  it("bricht der Strom als Netzfehler immer wieder ab, ist nach drei Aufrufen Schluss (sonst verbraucht jeder Versuch Tokens)", async () => {
    const cut = () => {
      let sent = false;
      return new Response(new ReadableStream({ pull(c) { if (sent) c.error(new TypeError("network error")); else { sent = true; c.enqueue(new TextEncoder().encode(JSON.stringify(text("Hel")) + "\n")); } } }));
    };
    expect(await run([cut, cut, cut, cut])).toMatchObject({ calls: 3, error: expect.objectContaining({ message: expect.stringContaining("interrupted") }) });
  }, 15_000);

  it("ein Fehler des Modells ist kein Aussetzer", async () => {
    expect(await run([() => lines({ error: "No credit" })])).toMatchObject({ calls: 1, error: expect.objectContaining({ message: "No credit" }) });
    expect((await run([() => new Response("", { status: 401 })])).calls).toBe(1);
    expect(await run([() => new Response("", { status: 429 })])).toMatchObject({ calls: 1, error: { httpStatus: 429 } });
    expect(await run([() => lines({ error: "Busy (HTTP 529)" })])).toMatchObject({ calls: 1, error: { httpStatus: 529 } });
  });
});

it("does not retry an image prompt as plain text on an older server", async () => {
  const request = vi.fn(async (_endpoint: string, _init?: RequestInit) => new Response("", { status: 404 }));
  const provider = serverProvider(server, "openai/m", request as unknown as typeof fetch);
  const images = [{ mimeType: "image/png" as const, data: "iVBORw0KGgoAAAANSUhEUg==" }];
  expect(provider.imageInput).toBe(true);
  await expect(provider.stream([{ role: "user", content: "Which one?", images }], {
    model: "m", tools: [], maxTokens: 5,
  })).rejects.toThrow("404");
  expect(request.mock.calls).toEqual([["https://s/agents/v1/model-images", expect.anything()]]);
});

// A complete last frame can arrive before the newline if the server closes the stream.
describe("server model response boundaries", () => {
  it("uses a final result without a newline once, including a split UTF-8 character", async () => {
    const final = { message: { role: "assistant", content: "Grüße" }, usage: { inputTokens: 2, outputTokens: 1 }, thinking: "" };
    const bytes = new TextEncoder().encode(JSON.stringify(text("Gr")) + "\n" + JSON.stringify({ result: final }));
    const split = bytes.indexOf(0xc3) + 1;
    const r = await run([() => new Response(new ReadableStream({
      start(c) { c.enqueue(bytes.slice(0, split)); c.enqueue(bytes.slice(split)); c.close(); },
    })), () => lines(result)]);
    expect(r).toMatchObject({ calls: 1, value: final, events: [text("Gr").event], waiting: [] });
  });

  it("does not repeat a terminal error without a newline", async () => {
    const r = await run([() => new Response(JSON.stringify({ error: "No credit" })), () => lines(result)]);
    expect(r).toMatchObject({ calls: 1, error: expect.objectContaining({ message: "No credit" }), waiting: [] });
  });

  it("does not replay a tool start in a final unterminated line", async () => {
    const event = { type: "toolStart", id: "1", name: "create_page" };
    const r = await run([() => new Response(JSON.stringify({ event })), () => lines(result)]);
    expect(r).toMatchObject({ calls: 1, events: [event], error: expect.objectContaining({ message: expect.stringContaining("interrupted") }) });
  });

  it("reconnects after a genuinely truncated result without showing partial text twice", async () => {
    const r = await run([() => new Response(JSON.stringify(text("Hello ")) + '\n{"result":'), () => lines(text("Hello "), result)]);
    expect(r).toMatchObject({ calls: 2, events: [text("Hello ").event], value: result.result, waiting: [true, false] });
  });

  it("does not treat a failed read as a clean end of stream", async () => {
    let sent = false;
    const r = await run([() => new Response(new ReadableStream({
      pull(c) {
        if (sent) return c.error(new TypeError("network error"));
        sent = true;
        c.enqueue(new TextEncoder().encode(JSON.stringify({ result: { text: "unconfirmed" } })));
      },
    })), () => lines(result)]);
    expect(r).toMatchObject({ calls: 2, value: result.result, waiting: [true, false] });
  });

  it.each(["null", "<html>private diagnostic</html>", '{"result":true}', '{"event":{}}'])("rejects malformed complete lines without exposing a response or retrying %s", async line => {
    const r = await run([() => new Response(line + "\n"), () => lines(result)]);
    expect(r).toMatchObject({ calls: 1, waiting: [], error: expect.objectContaining({ message: "Invalid model response. Try again." }) });
  });
});
