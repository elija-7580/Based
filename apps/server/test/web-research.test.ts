// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createServer as createTcp } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { guardedGet, isPrivateAddress, readPage, searchProvider, webApi } from "../src/web-research.js";
import { auth, startApp } from "./helpers.js";

let servers: Server[] = [];
let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const s of servers) await new Promise((r) => s.close(r));
  for (const a of apps) await a.close();
  servers = []; apps = [];
});

async function site(): Promise<string> {
  const s = createServer((req, res) => {
    if (req.url === "/moved") { res.writeHead(302, { Location: "/page" }); res.end(); return; }
    if (req.url === "/page") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Encoding": "gzip" });
      res.end(gzipSync("<html><head><title>Hello</title></head><body><nav>menu</nav><p>Größe 42</p></body></html>"));
      return;
    }
    if (req.url === "/bin") { res.writeHead(200, { "Content-Type": "image/png" }); res.end(Buffer.alloc(10)); return; }
    res.writeHead(404); res.end();
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
}

describe("Websuche und Seiten lesen am Server", () => {
  it("erkennt Adressen im eigenen Netz", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.100.1.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::7f00:1", "fec0::1", "64:ff9b::a00:1", "2002:7f00:1::1"]) expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "172.32.0.1"]) expect(isPrivateAddress(a), a).toBe(false);
  });

  it("liest eine Seite (Weiterleitung, gzip, ohne Navigation); lehnt eigenes Netz und Binärdateien ab", async () => {
    const base = await site();
    const page = await readPage(`${base}/moved`, { allowPrivate: true });
    expect(page).toMatchObject({ url: `${base}/page`, title: "Hello", text: "Größe 42" });
    await expect(readPage(`${base}/page`)).rejects.toThrow(/private network/);
    await expect(readPage("http://localhost:1/")).rejects.toThrow(/private network/);
    await expect(readPage("file:///etc/passwd")).rejects.toThrow(/Only http and https/);
    await expect(readPage(`${base}/bin`, { allowPrivate: true })).rejects.toThrow(/no readable text/);
  });

  it("eine Zeitgrenze für alles, auch für langsame Kopfzeilen; Abgebrochenes und zu Großes ist als unvollständig markiert", async () => {
    const page = gzipSync("<p>" + randomBytes(60_000).toString("hex") + "</p>");
    const s = createTcp((socket) => {
      socket.on("error", () => undefined);
      socket.once("data", (d) => {
        const path = d.toString().split(" ")[1];
        if (path === "/slow") { socket.write("HTTP/1.1 200 OK\r\n"); const t = setInterval(() => socket.write("X-A: b\r\n"), 20); socket.on("close", () => clearInterval(t)); return; }
        if (path === "/big") { socket.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n"); socket.end(Buffer.alloc(4 << 20, 97)); return; }
        const body = path === "/gzip" ? page : Buffer.alloc(1000, 97);
        socket.write(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n${path === "/gzip" ? "Content-Encoding: gzip\r\n" : ""}Content-Length: ${body.length}\r\n\r\n`);
        socket.end(body.subarray(0, body.length >> 1));
      });
    });
    servers.push(s as unknown as Server);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    await expect(guardedGet(`${base}/slow`, { allowPrivate: true, totalMs: 200 })).rejects.toThrow(/too long/);
    await expect(guardedGet(`${base}/slow`, { allowPrivate: true, signal: AbortSignal.timeout(100) })).rejects.toThrow();
    const half = await guardedGet(`${base}/half`, { allowPrivate: true });
    expect([half.body.length, half.truncated]).toEqual([500, true]);
    expect((await guardedGet(`${base}/gzip`, { allowPrivate: true })).truncated).toBe(true);
    const big = await guardedGet(`${base}/big`, { allowPrivate: true });
    expect([big.body.length, big.truncated]).toEqual([3 << 20, true]);
    expect((await readPage(`${base}/half`, { allowPrivate: true })).truncated).toBe(true);
  });

  it("Suchanbieter nach Umgebung; DuckDuckGo ohne Schlüssel", async () => {
    expect(searchProvider({})).toBe("duckduckgo");
    expect(searchProvider({ BASED_BRAVE_API_KEY: "k" })).toBe("brave");
    expect(searchProvider({ BASED_SEARXNG_URL: "http://s", BASED_BRAVE_API_KEY: "k" })).toBe("searxng");
    const calls: string[] = [];
    const fake = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(url)} ${String(init?.body ?? "")}`);
      if (String(url).includes("duckduckgo")) return new Response(`<div class="result"><a class="result__a" href="https://x.org/">X</a><a class="result__snippet">s</a></div>`, { status: 200 });
      return new Response(JSON.stringify({ web: { results: [{ title: "B", url: "https://b.org", description: "d" }] } }), { status: 200 });
    }) as typeof fetch;
    expect(await webApi({ env: {}, fetch: fake }).search("hi there", 5)).toEqual([{ title: "X", url: "https://x.org/", snippet: "s" }]);
    expect(calls[0]).toBe("POST https://html.duckduckgo.com/html/ q=hi+there");
    expect(await webApi({ env: { BASED_BRAVE_API_KEY: "k" }, fetch: fake }).search("q", 3)).toEqual([{ title: "B", url: "https://b.org", snippet: "d" }]);
    const limited = (async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    await expect(webApi({ env: {}, fetch: limited }).search("q", 3)).rejects.toThrow(/rate-limiting/);
  });

  it("Routen /web/v1 nur mit Token; Fehler als Meldung", async () => {
    const base = await site();
    const app = await startApp({ web: { allowPrivate: true, env: {} } });
    apps.push(app);
    const post = (path: string, body: unknown, headers: Record<string, string> = auth) => fetch(`${app.url}${path}`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await post("/web/v1/fetch", { url: `${base}/page` }, {})).status).toBe(401);
    const ok = await post("/web/v1/fetch", { url: `${base}/page` });
    expect(await ok.json()).toMatchObject({ title: "Hello", text: "Größe 42" });
    const bad = await post("/web/v1/fetch", { url: "ftp://example.org/x" });
    expect(bad.status).toBe(400);
    expect(((await (await fetch(`${app.url}/web/v1/status`, { headers: auth })).json()) as { search: string }).search).toBe("duckduckgo");
  });
});
