// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { lazyManifest, renderWorker, shellFiles, shellManifest } from "../../scripts/web-app-shell.js";
import { installHint } from "./webApp.js";

const scope = "https://owner.example/app/";
const script = "assets/entry-abcdefgh.js";
const prefix = "based-shell-v1:" + scope + "|";
const hash = "AQID";

function setup(manifest = [["index.html", hash], [script, hash]]) {
  const handlers = new Map<string, (event: object) => void>();
  const put = vi.fn();
  const caches = {
    open: vi.fn(async (_name: string) => ({ put })),
    keys: async () => [prefix + "old", "another-app", "based-shell-v1:https://owner.example/other/|old"],
    delete: vi.fn(),
    match: vi.fn(async (): Promise<Response | undefined> => new Response("static shell")),
  };
  const fetch = vi.fn(async (_request: Request) => new Response("online"));
  runInNewContext(renderWorker(manifest), {
    Request, URL, caches, fetch, registration: { scope }, setTimeout, clearTimeout,
    addEventListener: (name: string, handler: (event: object) => void) => handlers.set(name, handler),
  });
  function event(name: string, request?: object) {
    let result: Promise<Response> | undefined;
    function handle(value: Promise<Response>) { result = value; }
    handlers.get(name)!({ waitUntil: handle, respondWith: handle, request });
    return result;
  }
  const load = (url: string, mode = "navigate", method = "GET", headers = new Headers()) =>
    event("fetch", { url, method, mode, headers });
  return { event, load, fetch, caches, put };
}

describe("Based web app", () => {
  it("goes to the network when the cache never answers", async () => {
    vi.useFakeTimers();
    try {
      const { load, caches, fetch } = setup();
      caches.match.mockReturnValueOnce(new Promise(() => undefined));
      const answer = load(scope + script, "same-origin");
      await vi.advanceTimersByTimeAsync(3000);
      expect(await (await answer)!.text()).toBe("online");
      expect(fetch).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("keeps workspace files, source maps and large optional modules out of the shell", () => {
    const sqlite = "assets/sqlite3-abcdefgh.wasm";
    expect(shellFiles([script, sqlite, "user.json", script + ".map", "assets/ort-abcdefgh.wasm"]))
      .toEqual([...shellFiles([]), script, sqlite]);
  });
  it("keeps the full default app offline and defers optional typography on every channel", () => {
    const font = "assets/schibsted-grotesk-latin-abcdefgh.woff2";
    const agent = "assets/tools-abcdefgh.js";
    const worker = "assets/store.worker-abcdefgh.js";
    const files = [font, agent, worker];
    for (const channel of ["beta", "dev"]) {
      const manifest = shellManifest(files, channel, () => hash);
      expect(manifest).toContainEqual([worker, hash]);
      expect(manifest).toContainEqual([font, hash, "lazy"]);
      expect(manifest).toContainEqual(channel === "beta" ? [agent, hash, "lazy"] : [agent, hash]);
    }
  });
  it("stores a deferred part on beta as soon as a stored part imports it, whatever chunk it was merged into", () => {
    const [home, agent, chat, shared, land, ai] = ["Home", "AgentText", "ChatView", "connection", "land", "mcp"].map((name) => `assets/${name}-abcdefgh.js`) as [string, string, string, string, string, string];
    // Home imports a part the build merged into AgentText, and that one needs connection. ChatView is only loaded on demand, AI code never unasked.
    const code: Record<string, string> = {
      [home]: 'import{a}from"./AgentText-abcdefgh.js";const c=()=>import("./ChatView-abcdefgh.js");',
      [agent]: 'import"./connection-abcdefgh.js";import"./mcp-abcdefgh.js";export const a=1;',
      [chat]: 'import{m}from"./connection-abcdefgh.js";',
    };
    const manifest = shellManifest([home, agent, chat, shared, land, ai], "beta", () => hash, (path) => code[path] ?? "");
    for (const needed of [home, agent, shared]) expect(manifest).toContainEqual([needed, hash]);
    for (const later of [chat, land, ai]) expect(manifest).toContainEqual([later, hash, "lazy"]);
  });
  it("leaves the agent part of the first-days checklist out of the beta install", () => {
    const [list, prepare] = ["assets/FirstDaysList-abcdefgh.js", "assets/prepareTask-abcdefgh.js"] as const;
    const code: Record<string, string> = { [list]: 'const p=()=>import("./prepareTask-abcdefgh.js");' };
    const manifest = (channel: string): string[][] => shellManifest([list, prepare], channel, () => hash, (path) => code[path] ?? "");
    expect(manifest("beta")).toContainEqual([list, hash]);
    expect(manifest("beta")).toContainEqual([prepare, hash, "lazy"]);
    expect(manifest("dev")).toContainEqual([prepare, hash]);
  });
  it("downloads a deferred view only on first use, with integrity and offline reuse", async () => {
    const map = "assets/land-abcdefgh.js";
    const { event, load, caches, put, fetch } = setup(shellManifest([map], "beta", () => hash));
    await event("install");
    expect(fetch.mock.calls.some(([request]) => request.url === scope + map)).toBe(false);
    caches.match.mockResolvedValueOnce(undefined);
    expect(await (await load(scope + map, "cors"))?.text()).toBe("online");
    expect(fetch.mock.calls.at(-1)?.[0].integrity).toBe("sha256-" + hash);
    expect(put.mock.calls.at(-1)?.[0]).toBe(scope + map);
    fetch.mockClear();
    expect(await (await load(scope + map, "cors"))?.text()).toBe("static shell");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("the worker of test builds stores nothing but the entry on install and verifies each file on first use", async () => {
    const { event, load, caches, put, fetch } = setup(lazyManifest([["index.html", hash], [script, hash]]));
    await event("install");
    expect(put.mock.calls.map(([url]) => url)).toEqual([scope + "index.html"]);
    caches.match.mockResolvedValueOnce(undefined);
    expect(await (await load(scope + script, "cors"))?.text()).toBe("online");
    expect(fetch.mock.calls.at(-1)?.[0].integrity).toBe("sha256-" + hash);
    expect(put.mock.calls.at(-1)?.[0]).toBe(scope + script);
  });
  it("verifies static files and removes only prior releases of the same app on activation", async () => {
    const { event, put, fetch, caches } = setup();
    await event("install");
    expect(put).toHaveBeenCalledTimes(2);
    for (const [req] of fetch.mock.calls) {
      expect(req.integrity).toBe("sha256-" + hash);
      expect(req.redirect).toBe("error");
      expect(req.credentials).toBe("same-origin");
    }
    expect(caches.delete).not.toHaveBeenCalled();
    await event("activate");
    expect(caches.delete.mock.calls).toEqual([[prefix + "old"]]);
  });
  it("discards a partial install, preserving the previous revision", async () => {
    const { event, fetch, caches } = setup();
    fetch.mockRejectedValueOnce(new Error("integrity mismatch"));
    await expect(event("install")).rejects.toThrow(/complete Based shell/);
    expect(caches.delete.mock.calls).toEqual([[caches.open.mock.calls[0]![0]]]);
  });
  it("honors explicit access denials and opens the local shell only on network failure", async () => {
    const { fetch, load } = setup();
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await load(scope))?.status).toBe(403);
    fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await (await load(scope + "#home"))?.text()).toBe("static shell");
    expect(await (await load(scope + script, "cors"))?.text()).toBe("static shell");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("leaves queries, API calls, other hosts, range and authorization headers untouched", () => {
    const { load } = setup();
    for (const url of [scope + "?code=secret", scope + "api", scope + "guest", "https://other.example/"]) {
      expect(load(url)).toBeUndefined();
    }
    expect(load(scope, "navigate", "POST")).toBeUndefined();
    expect(load(scope + script, "cors", "GET", new Headers({ Authorization: "Bearer token" }))).toBeUndefined();
    expect(load(scope + script, "cors", "GET", new Headers({ Range: "bytes=10-" }))).toBeUndefined();
  });
  it("recognizes Safari on iPhone, iPad in desktop mode and Mac", () => {
    expect(installHint("iPhone", 1)).toContain("Home Screen");
    expect(installHint("Macintosh Safari", 5)).toContain("Home Screen");
    expect(installHint("Macintosh Safari", 0)).toContain("Dock");
    expect(installHint("Linux", 0)).toContain("Chrome");
  });
});
