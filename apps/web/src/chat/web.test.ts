// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const access = vi.hoisted(() => ({ server: undefined as { url: string; token: string } | undefined }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => access.server }));

const A = { url: "https://a.example", token: "token-a" }, B = { url: "https://b.example", token: "token-b" };
let web: typeof import("./web.js");
let seen: string[];
let hold: Promise<void> | undefined;

beforeEach(async () => {
  vi.resetModules();
  seen = [];
  hold = undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    seen.push(url + " " + new Headers(init.headers).get("authorization"));
    if (url.startsWith(A.url)) await hold;
    return Response.json(url.endsWith("/status") ? { search: "duck" } : { results: [{ title: "Hit", url: "https://x.example", snippet: "" }] });
  });
  web = await import("./web.js");
});
afterEach(() => vi.unstubAllGlobals());

it("checks a server once a minute, and a new one right away", async () => {
  access.server = A;
  await web.loadWebAccess();
  await web.loadWebAccess();
  expect(seen).toEqual(["https://a.example/web/v1/status Bearer token-a"]);
  access.server = B;
  await web.loadWebAccess();
  await web.webApiNow()!.search("q", 1);
  expect(seen.slice(1)).toEqual(["https://b.example/web/v1/status Bearer token-b", "https://b.example/web/v1/search Bearer token-b"]);
  access.server = undefined;
  expect((await web.loadWebAccess()).reason).toContain("needs a Based server");
  expect(web.webApiNow()).toBeUndefined();
});

it("E4-015: asks again right after a hiccup, and gives up on a server that never answers", async () => {
  access.server = A;
  const ok = globalThis.fetch;
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  expect((await web.loadWebAccess()).reason).toContain("503");
  let limit: AbortSignal | null | undefined;
  vi.stubGlobal("fetch", (_: string, init: RequestInit) => { limit = init.signal; return Promise.reject(new DOMException("", "TimeoutError")); });
  expect((await web.loadWebAccess()).reason).toContain("can't be reached");
  expect(limit).toBeInstanceOf(AbortSignal);
  vi.stubGlobal("fetch", ok);
  expect((await web.loadWebAccess()).provider).toBe("duck");
});

it("stops a running turn from using the server it started with once another is connected", async () => {
  access.server = A;
  await web.loadWebAccess();
  const tools = web.webTools()!;
  expect((await tools.call("web_search", { query: "q" })).isError).toBe(false);
  for (const next of [B, { ...A, token: "rotated" }, undefined]) {
    access.server = next;
    seen = [];
    expect(await tools.call("web_search", { query: "q" })).toEqual({ isError: true, text: "Web search failed: Your Based server changed. Send the message again." });
    expect((await tools.call("web_fetch", { url: "https://x.example" })).isError).toBe(true);
    expect(seen).toEqual([]);
  }
});

it("ignores a late answer from the server before", async () => {
  let release!: () => void;
  hold = new Promise((resolve) => { release = resolve; });
  access.server = A;
  const old = web.loadWebAccess();
  await vi.waitFor(() => expect(seen).toHaveLength(1));
  access.server = B;
  await web.loadWebAccess();
  release();
  await old;
  await web.webApiNow()!.search("q", 1);
  expect(seen.at(-1)).toBe("https://b.example/web/v1/search Bearer token-b");
});
