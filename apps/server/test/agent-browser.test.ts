// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Browser der Agenten mit einem echten Chromium gegen eine eigene Testseite. Ohne Chromium auf dem Rechner laufen
// nur die Tests ohne Fenster.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { DeskAction } from "@based/brain/agent-browser";
import { BrowserDesk, pageURL } from "../src/agent-browser/desk.js";
import { publicTunnel } from "../src/agent-browser/network.js";

const chrome = [process.env.BASED_BROWSER_TEST_EXECUTABLE, "/opt/pw-browsers/chromium", chromium.executablePath()].find((p) => !!p && existsSync(p));

describe("Adressen", () => {
  it("öffnet nur öffentliche https-Adressen", async () => {
    expect(pageURL("example.org/a")).toBe("https://example.org/a");
    expect(pageURL("http://example.org")).toBe("https://example.org/");
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "https://me:pw@example.org", "https://example.org:8443", "chrome://settings", ""]) expect(() => pageURL(bad)).toThrow();
  });

  it("der Tunnel führt nie ins eigene Netz und nur zu Port 443", async () => {
    const { connect } = await import("node:net");
    const tunnel = await publicTunnel();
    const ask = (to: string) => new Promise<string>((done) => {
      const s = connect(Number(new URL(tunnel.server).port), "127.0.0.1", () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`));
      let got = "";
      s.on("data", (d) => { got += String(d); }).on("close", () => done(got)).on("error", () => done(got));
    });
    try {
      for (const to of ["127.0.0.1:443", "localhost:443", "[::1]:443", "169.254.169.254:443", "10.0.0.1:443", "[::ffff:127.0.0.1]:443", "example.org:22", "example.org:80"]) expect(await ask(to), to).not.toContain("200");
    } finally { tunnel.close(); }
  });
});

describe.runIf(chrome)("Browser", () => {
  let site: Server, port = 0, dir = "";
  /** Was wirklich beim Server ankam, außer Lesen. */
  let got: string[] = [];
  const pages: Record<string, string> = {
    "/": `<title>Shop</title><h1>Welcome</h1><a href="/item">See the lamp</a>
      <form action="/search"><input name="q" aria-label="Search"></form>
      <form method="post" action="/contact"><input type="hidden" name="topic" value="lamp"><label>Name <input name="name"></label><label>Message <textarea name="message"></textarea></label><button>Go</button></form>
      <input type="password" aria-label="Password"><input autocomplete="cc-number" aria-label="Card">
      <button id="like" onclick="fetch('/api/like',{method:'POST',body:'liked'})">Heart</button>
      <button id="del" onclick="if(confirm('Really?'))fetch('/api/delete',{method:'POST'})">Delete account</button>
      <button id="beacon" onclick="navigator.sendBeacon('/api/beacon','x');document.title='Tabbed'">Open tab</button>
      <button id="work" onclick="new Worker('/worker.js')">Work</button>
      <button id="late" onclick="setTimeout(()=>{const x=new XMLHttpRequest();x.open('PUT','/api/late');x.send('later')},200)">Later</button>
      <a href="/item" target="_blank">New window</a>
      <script>fetch('/api/view',{method:'POST',body:'own'})</script>`,
    "/item": `<title>Lamp</title><p>A red lamp</p><script>document.cookie='seen=1; Max-Age=9999'</script>`,
    "/login": `<title>Login</title><form method="post" action="/login"><input name="user" aria-label="User" style="position:absolute;left:0;top:0;width:200px;height:40px"><input type="password" name="pw" style="position:absolute;left:0;top:50px;width:200px;height:40px"><button>Log in</button></form>`,
  };
  const desks: BrowserDesk[] = [];
  const desk = (directory = dir) => {
    const d = new BrowserDesk({ directory, ignoreHTTPSErrors: true, connectTo: (h) => (h.endsWith(".test") ? { host: "127.0.0.1", port } : undefined),
      launch: () => chromium.launch({ executablePath: chrome!, chromiumSandbox: false }) });
    desks.push(d);
    return d;
  };
  const refOf = (text: string, label: string) => { const m = [...text.matchAll(/^\[(r[\d.]+)\] \S+ “([^”]*)”/gm)].find((x) => x[2] === label); if (!m) throw new Error(`no “${label}” in\n${text}`); return m[1]!; };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "based-desk-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=shop.test", "-keyout", join(dir, "key"), "-out", join(dir, "cert")], { stdio: "ignore" });
    site = createServer({ key: readFileSync(join(dir, "key")), cert: readFileSync(join(dir, "cert")) }, (req, res) => {
      let body = "";
      req.on("data", (d) => { body += String(d); }).on("end", () => {
        const path = req.url!.split("?")[0]!;
        if (req.method !== "GET") got.push(`${req.method} ${path} ${body}`.trim());
        if (path === "/worker.js") { res.setHeader("content-type", "text/javascript"); return res.end("fetch('/api/worker',{method:'POST',body:'w'})"); }
        res.setHeader("content-type", "text/html");
        if (path === "/login" && req.method === "POST") { res.writeHead(303, { location: "/me", "set-cookie": "sid=secret; Max-Age=9999; HttpOnly" }); return res.end(); }
        if (path === "/me") return res.end(`<title>Me</title>${/sid=secret/.test(req.headers.cookie ?? "") ? "Signed in as Ada" : "Signed out"}`);
        if (path === "/search") return res.end(`<title>Results</title>Results for ${new URL(req.url!, "https://x").searchParams.get("q")}`);
        res.end(pages[path] ?? "<title>Thanks</title>Thanks!");
      });
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    port = (site.address() as AddressInfo).port;
  });
  afterEach(async () => { await Promise.all(desks.splice(0).map((d) => d.close())); got = []; });
  afterAll(() => { site.close(); rmSync(dir, { recursive: true, force: true }); });

  it("liest, folgt Links und sucht ohne Rückfrage", async () => {
    const d = desk(), act = (a: DeskAction) => d.act("main", a);
    const home = await act({ op: "go", url: "shop.test" });
    expect(home.text).toContain("Welcome");
    expect(home.error).toBeUndefined();
    const item = await act({ op: "click", ref: refOf(home.text, "See the lamp") });
    expect(item.text).toContain("A red lamp");
    const back = await act({ op: "back" });
    const found = await act({ op: "type", ref: refOf(back.text, "Search"), text: "blue lamp", enter: true });
    expect(found.text).toContain("Results for blue lamp");
    expect(found.held).toBeUndefined();
    // Die Seite selbst darf beim Laden melden, was sie will.
    expect(got.every((x) => x === "POST /api/view own")).toBe(true);
  });

  it("schickt ein Formular erst nach dem Ja, und genau das gezeigte", async () => {
    const d = desk(), act = (a: DeskAction) => d.act("main", a);
    const home = await act({ op: "go", url: "https://shop.test/" });
    await act({ op: "type", ref: refOf(home.text, "Name"), text: "Ada" });
    const filled = await act({ op: "read" });
    const typed = await act({ op: "type", ref: refOf(filled.text, "Message"), text: "Hello" });
    got = [];
    const asked = await act({ op: "click", ref: refOf(typed.text, "Go") });
    expect(asked.text).toContain("WAITING");
    expect(asked.held).toMatchObject({ site: "https://shop.test", button: "Go", sends: "topic (hidden): lamp\nName: Ada\nMessage: Hello" });
    const held = (await act({ op: "waiting" })).held!;
    expect((await act({ op: "send", held: { ...held, sends: "Name: Ada" } })).error).toBe(true);
    expect(got).toEqual([]);
    const sent = await act({ op: "send", held });
    expect(sent.text).toContain("Thanks!");
    expect(got).toEqual(["POST /contact topic=lamp&name=Ada&message=Hello"]);
    // Ein Ja gilt einmal.
    expect((await act({ op: "send", held })).error).toBe(true);
    expect(got).toHaveLength(1);
  });

  it("hält an, was Skripte nach einem Klick senden, und lässt genau diese Anfrage nach dem Ja durch", async () => {
    const d = desk(), act = (a: DeskAction) => d.act("main", a);
    const home = await act({ op: "go", url: "https://shop.test/" });
    got = [];
    const heart = await act({ op: "click", ref: refOf(home.text, "Heart") });
    expect(heart.held).toMatchObject({ button: "Heart", sends: "POST /api/like\nliked" });
    expect(got).toEqual([]);
    await act({ op: "send", held: heart.held! });
    expect(got).toEqual(["POST /api/like liked"]);
    got = [];
    for (const label of ["Later", "Work", "Open tab"]) {
      const now = await act({ op: "read" });
      await act({ op: "click", ref: refOf(now.text, label) });
      await new Promise((r) => setTimeout(r, 400));
    }
    expect(got).toEqual([]);
  });

  it("drückt Knöpfe wie Löschen gar nicht erst und bejaht die Rückfrage der Seite nur nach dem Ja", async () => {
    const d = desk(), act = (a: DeskAction) => d.act("main", a);
    const home = await act({ op: "go", url: "https://shop.test/" });
    got = [];
    const asked = await act({ op: "click", ref: refOf(home.text, "Delete account") });
    expect(asked.held?.button).toBe("Delete account");
    expect(got).toEqual([]);
    const done = await act({ op: "send", held: asked.held! });
    expect(done.text).toContain("Really?");
    expect(got).toEqual(["POST /api/delete"]);
  });

  it("tippt keine Passwörter und Karten, öffnet neue Fenster und kennt veraltete Verweise", async () => {
    const d = desk(), act = (a: DeskAction) => d.act("main", a);
    const home = await act({ op: "go", url: "https://shop.test/" });
    for (const label of ["Password", "Card"]) expect((await act({ op: "type", ref: refOf(home.text, label), text: "1234" })).text).toContain("typed by the user only");
    const tab = await act({ op: "click", ref: refOf(home.text, "New window") });
    expect(tab.text).toContain("In a new tab");
    expect((await act({ op: "click", ref: refOf(home.text, "Heart") })).error).toBe(true);
    expect((await act({ op: "back" })).text).toContain("Welcome");
    expect((await act({ op: "picture" })).jpeg).toMatch(/^\/9j/);
  });

  it("der Mensch meldet sich an, der Agent arbeitet danach angemeldet weiter, auch nach einem Neustart", async () => {
    const d = desk(), act = (a: DeskAction, agent = "main") => d.act(agent, a);
    await act({ op: "go", url: "https://shop.test/login" });
    await act({ op: "handoff" });
    expect((await act({ op: "read" })).text).toContain("user has control");
    expect((await act({ op: "preview" })).jpeg).toMatch(/^\/9j/);
    for (const step of [{ op: "manualClick", x: 50, y: 20 }, { op: "manualText", text: "ada" }, { op: "manualKey", key: "Tab" }, { op: "manualText", text: "pw" }, { op: "manualKey", key: "Enter" }] as DeskAction[]) expect((await act(step)).error).toBeUndefined();
    const back = await act({ op: "handback" });
    expect(back.text).toContain("Signed in as Ada");
    expect(back.signedIn).toBe(true);
    expect((await act({ op: "manualText", text: "x" })).error).toBe(true);
    // Anmeldungen gehören einem Agenten.
    expect((await act({ op: "go", url: "https://shop.test/me" }, "other")).text).toContain("Signed out");
    await d.close();
    const next = desk();
    expect(await next.act("main", { op: "go", url: "https://shop.test/me" })).toMatchObject({ signedIn: true, text: expect.stringContaining("Signed in as Ada") as string });
    await next.act("", { op: "forget" });
    expect((await next.act("main", { op: "go", url: "https://shop.test/me" })).text).toContain("Signed out");
  });
}, 60_000);
