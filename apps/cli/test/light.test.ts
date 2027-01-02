// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die leichten Befehle (`mcp`, `hook`): Die App startet sie aus einem kleinen Bundle, ohne den Server mitzuladen. Sie
// müssen sich dort verhalten wie in der ganzen Kommandozeile, und alles andere muss dorthin weitergehen.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lightMain, type CLIIO } from "../src/light.js";
import { main } from "../src/main.js";

const RUN = "0a1b2c3d-0000-4000-8000-000000000001";
const TOKEN = "light-test-token-0123456789";
let server: Server, url: string, home: string;
const calls: { auth: string | undefined; body: { params: { name: string; arguments: Record<string, unknown> } } }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; }).on("end", () => {
      calls.push({ auth: req.headers.authorization, body: JSON.parse(raw) as (typeof calls)[number]["body"] });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "Updated the run." }] } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "based-light-")); calls.length = 0; });
afterEach(() => rmSync(home, { recursive: true, force: true }));

function io(stdin = "", env: Record<string, string | undefined> = { BASED_URL: url, BASED_TOKEN: TOKEN }) {
  const out: string[] = [], err: string[] = [];
  return { out, err, io: { env, home, out: (s) => out.push(s), err: (s) => err.push(s), stdin: async () => stdin } satisfies CLIIO };
}

describe("Leichte Befehle", () => {
  it("lässt alles andere der ganzen Kommandozeile, auch falsche Eingaben, und gibt dabei nichts aus", async () => {
    for (const argv of [[], ["--help"], ["--version"], ["search", "x"], ["config"], ["login", "--url", url], ["mcp", "--help"], ["mcp", "x"], ["hook"], ["hook", "nobody"], ["nope"], ["mcp", "--token", "abc"]]) {
      const t = io();
      expect(await lightMain(argv, t.io), argv.join(" ")).toBeUndefined();
      expect([...t.out, ...t.err], argv.join(" ")).toEqual([]);
    }
    expect(calls).toEqual([]);
  });

  it("hook meldet den Stand des Laufs, in beiden Wegen gleich", async () => {
    const dir = join(home, ".config", "based", "agent-runs"), file = join(dir, "s1.json");
    for (const start of [lightMain, main]) {
      calls.length = 0;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify({ runs: { [RUN]: "running" } }));
      const t = io(JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }));
      expect(await start(["hook", "claude"], t.io)).toBe(0);
      expect(calls).toMatchObject([{ auth: `Bearer ${TOKEN}`, body: { params: { name: "update_run", arguments: { id: RUN, status: "needsYou" } } } }]);
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ runs: { [RUN]: "needsYou" } });
      expect([...t.out, ...t.err]).toEqual([]);
    }
  });

  it("hook bleibt still, auch bei kaputter Eingabe oder ohne Anmeldung", async () => {
    for (const [text, env] of [["no json", undefined], ["{}", {}]] as const) {
      const t = io(text, ...(env ? [env] : []));
      expect(await lightMain(["hook", "codex"], t.io)).toBe(0);
      expect([...t.out, ...t.err]).toEqual([]);
    }
  });

  it("mcp ohne Server: dieselbe Meldung und derselbe Ausgang wie in der ganzen Kommandozeile", async () => {
    const a = io("", {}), b = io("", {});
    expect(await lightMain(["mcp"], a.io)).toBe(1);
    expect(await main(["mcp"], b.io)).toBe(1);
    expect(a.err).toEqual(b.err);
    expect(a.err.join("\n")).toMatch(/^based: No server configured/);
    expect(a.out).toEqual([]);
  });

  it("mcp schickt den Token nicht unverschlüsselt an fremde Rechner", async () => {
    const t = io("", { BASED_URL: "http://example.com", BASED_TOKEN: TOKEN });
    expect(await lightMain(["mcp"], t.io)).toBe(1);
    expect(t.err.join("\n")).toContain("Use https://");
  });
});
