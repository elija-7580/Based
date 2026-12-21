// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { chromium } from "playwright-core";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { stationConfig, registry } from "../src/stations/config.js";
import { StationHost } from "../src/stations/host.js";
import { companion, serverStationTools } from "../src/stations/transport.js";
import { resolveSites } from "../src/stations/network.js";
import { Browsers } from "../src/stations/browser.js";
import { get, post, startApp } from "./helpers.js";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "based-station-"));
  dirs.push(directory);
  const path = join(directory, "reports");
  mkdirSync(path);
  const token = "t".repeat(43);
  const config = stationConfig.parse({ directory, token, grants: [
    { id: "chat", vision: true, origins: ["https://unit.test"], folders: [{ id: "reports", path, create: true }],
      commands: [{ id: "version", executable: process.execPath, cwd: path, args: ["--version"] }] },
    { id: "other", origins: ["https://unit.test"] },
  ] });
  return { config, path, token, directory };
}
const signal = new AbortController().signal;

it("rejects untrusted endpoints and credentials and private browser targets", async () => {
  const entry = { id: "a", name: "One", agents: ["chat"], token: "x".repeat(43) };
  for (const url of ["http://remote.test", "https://user@one.test", "https://one.test/path", "file:///tmp", "http://localhost"]) {
    expect(registry.safeParse([{...entry, url}]).success).toBe(false);
  }
  expect(stationConfig.safeParse({ directory: tmpdir(), token: "weak", grants: [] }).success).toBe(false);
  await expect(resolveSites(["https://127.0.0.1"])).rejects.toThrow();
});

it("enforces agent and folder scope, exclusive creation, fixed commands, redacted audit and stop", async () => {
  const { config, path, directory } = fixture();
  const host = new StationHost(config);
  const read = { op: "read", folder: "reports", path: "result.md" } as const;
  const create = { ...read, op: "create", text: "private result" } as const;
  await host.act("chat", create, signal);
  await expect(host.act("chat", create, signal)).rejects.toThrow();
  expect((await host.act("chat", read, signal)).text).toBe(create.text);
  symlinkSync(directory, join(path, "escape"));
  for (const filename of ["../activity.jsonl", "escape/activity.jsonl", "/etc/passwd"]) {
    await expect(host.act("chat", { ...read, path: filename }, signal)).rejects.toThrow();
  }
  await expect(host.act("other", read, signal)).rejects.toThrow();
  await expect(host.act("chat", { op: "run", command: "unknown" }, signal)).rejects.toThrow();
  expect((await host.act("chat", { op: "run", command: "version", text: "unused" }, signal)).text.trim()).toBe(process.version);
  await expect(host.act("chat", { op: "point", app: "Other", x: 0, y: 0 }, signal)).rejects.toThrow();
  await host.act("chat", { op: "stop" }, signal);
  await expect(host.act("chat", read, signal)).rejects.toThrow();
  expect(readFileSync(join(directory, "activity.jsonl"), "utf8")).not.toContain(create.text);
});

it("routes owner and agent requests to a real companion, rechecking revocation", async () => {
  const { config, token, directory } = fixture();
  const server = companion(config, new StationHost(config));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error();
  const url = "http://127.0.0.1:" + addr.port;
  const file = join(directory, "registry");
  writeFileSync(file, JSON.stringify([{ id: "mac", name: "Mac", url, token, agents: ["chat"] }]), {mode: 0o600});
  vi.stubEnv("BASED_STATIONS_FILE", file);
  const app = await startApp();
  try {
    expect((await post(url + "/station/v1", {})).status).toBe(401);
    const route = app.url + "/stations/v1";
    expect((await get(route, {})).status).toBe(401);
    const list = await get(route);
    expect(list.body?.devices).toEqual([{ id: "mac", name: "Mac", agents: ["chat"] }]);
    expect(JSON.stringify(list)).not.toContain(token);
    const body = { device: "mac", agent: "chat", action: { op: "status" } };
    expect((await post(route, body)).body?.text).toContain("reports");
    expect((await post(route, {...body, agent: "other"})).status).toBe(403);
    expect(await serverStationTools(file, "chat", () => false)).toBeUndefined();
    const tools = (await serverStationTools(file, "chat", () => true))!;
    expect((await tools.call("device_status", { device: "mac", op: "stop" })).isError).toBe(true);
    expect((await tools.call("browser_control", { device: "mac", op: "resume" })).isError).toBe(true);
    expect((await tools.call("device_status", { device: "mac", op: "status" })).isError).toBe(false);
    writeFileSync(file, "[]");
    expect((await tools.call("device_status", { device: "mac", op: "status" })).isError).toBe(true);
  } finally { await app.close(); server.close(); }
});

it.runIf(process.env.BASED_TEST_STATION_BROWSER === "1")("uses isolated real Chromium profiles and transfers control without leaking user input", async () => {
  const { config } = fixture();
  const browsers = new Browsers(config, async () => new Map(), async (dir, options) => {
    // Test runner cannot create Linux namespaces. Only a fixed, intercepted document runs here.
    const context = await chromium.launchPersistentContext(dir, { ...options, chromiumSandbox: false });
    await context.pages()[0]!.route("https://unit.test/**", route => route.fulfill({ contentType: "text/html",
      body: '<input id="name"><input id="secret" type="password"><button onclick="document.title=document.querySelector(\'#name\').value;document.querySelector(\'p\').textContent=document.title">Save</button><p></p>' }));
    return context;
  });
  const host = new StationHost(config, browsers);
  const browse = { op: "browse", session: "first", url: "https://unit.test" } as const;
  try {
    await expect(host.act("chat", { ...browse, url: "https://other.test" }, signal)).rejects.toThrow();
    await host.act("chat", browse, signal);
    await host.act("chat", { ...browse, session: "second" }, signal);
    expect(browsers.list("chat")).toHaveLength(2);
    expect(browsers.list("other")).toHaveLength(0);
    const fill = { session: "first", op: "fill", selector: "#name", text: "Vienna" } as const;
    await host.act("chat", fill, signal);
    expect((await host.act("chat", { session: "first", op: "click", selector: "button" }, signal)).text).toContain("Vienna");
    await expect(host.act("chat", { ...fill, selector: "#secret" }, signal)).rejects.toThrow();
    await host.act("chat", { op: "handoff", session: "first" }, signal);
    await expect(host.act("chat", fill, signal)).rejects.toThrow();
    await expect(host.act("chat", { op: "snapshot", session: "first" }, signal)).rejects.toThrow();
    expect((await host.act("chat", { op: "preview", session: "first" }, signal)).jpeg).toMatch(/^\/9j/);
    await host.act("chat", { op: "manualText", session: "first", text: "private input" }, signal);
    await host.act("chat", { op: "resume", session: "first" }, signal);
    expect((await host.act("chat", { op: "snapshot", session: "first" }, signal)).jpeg).toMatch(/^\/9j/);
    await host.act("chat", { op: "stop" }, signal);
    expect(browsers.list("chat")).toEqual([]);
    expect(readFileSync(join(config.directory, "activity.jsonl"), "utf8")).not.toContain("private input");
  } finally { await host.close(); }
}, 45000);
