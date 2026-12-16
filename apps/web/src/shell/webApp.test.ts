// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { renderWorker, shellFiles } from "../../scripts/web-app-shell.js";
import { installHint } from "./webApp.js";

const scope = "https://owner.example/app/";
const script = "assets/entry-abcdefgh.js";
const prefix = "based-shell-v1:" + scope + "|";
const hash = "AQID";

function setup() {
  const handlers = new Map<string, (event: object) => void>();
  const put = vi.fn();
  const caches = {
    open: vi.fn(async (_name: string) => ({ put })),
    keys: async () => [prefix + "old", "another-app", "based-shell-v1:https://owner.example/other/|old"],
    delete: vi.fn(),
    match: vi.fn(async () => new Response("static shell")),
  };
  const fetch = vi.fn(async (_request: Request) => new Response("online"));
  runInNewContext(renderWorker([["index.html", hash], [script, hash]]), {
    Request, URL, caches, fetch, registration: { scope },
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
  it("keeps workspace files, source maps and large optional modules out of the shell", () => {
    const sqlite = "assets/sqlite3-abcdefgh.wasm";
    expect(shellFiles([script, sqlite, "user.json", script + ".map", "assets/ort-abcdefgh.wasm"]))
      .toEqual([...shellFiles([]), script, sqlite]);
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
