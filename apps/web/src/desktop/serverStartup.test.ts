// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";

/** Wie die Hülle auf „kill“ reagiert: im Normalfall endet der Prozess, und sie meldet es. */
const shell = vi.hoisted(() => ({ kill: undefined as ((end: () => void) => Promise<void>) | undefined, spawning: undefined as Promise<void> | undefined }));
const children = vi.hoisted(() => [] as { output?: (line: string) => void; close?: (event: { code: number | null }) => void; kills: number; env: Record<string, string> }[]);
vi.mock("../desktop.js", () => ({ isTauri: () => true, DESKTOP_PREVIEW: true }));
vi.mock("../shell/pairing.js", () => ({ pairingLink: vi.fn(), parsePairingLink: vi.fn() }));
vi.mock("../shell/storage.js", () => ({ secretVault: () => ({ getSecret: async () => "stored-in-vault" }) }));
vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: async () => "/preview", homeDir: async () => "/home", documentDir: async () => "/documents", appCacheDir: async () => "/caches",
  resolveResource: async (resource: string) => "/app/" + resource, join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({
  Command: {
    create: (_cmd: string, _args: string[], options: { env: Record<string, string> }) => {
      const child: (typeof children)[number] = { env: options.env, kills: 0 };
      return {
        execute: async () => ({ code: 0, stdout: "/app/node/bin/node\nv24.0.0" }),
        stdout: { on: (_event: string, fn: (line: string) => void) => { child.output = fn; } },
        stderr: { on: () => {} },
        on: (event: string, fn: NonNullable<typeof child.close>) => { if (event === "close") child.close = fn; },
        spawn: async () => {
          children.push(child);
          await shell.spawning;
          const end = () => child.close?.({ code: null });
          return { kill: async () => { child.kills += 1; if (shell.kill) await shell.kill(end); else end(); } };
        },
      };
    },
  },
}));
import { localServer } from "./localServer.js";

const readyLine = 'BASED_LOCAL_READY {"url":"http://127.0.0.1:47823","pid":123}';
afterEach(async () => { shell.kill = shell.spawning = undefined; for (const c of children) c.close?.({ code: null }); await localServer().stop(); children.length = 0; vi.unstubAllGlobals(); });

it("waits for authenticated readiness and ignores close events from a previous server", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  const server = localServer();
  const running = server.autostart();
  await vi.waitFor(() => expect(children).toHaveLength(1));
  expect(server.getState().status).toBe("starting");
  const credentials = server.syncConfig();
  const first = children[0]!;
  expect(first.env).toMatchObject({ BASED_PORT: "47823", BASED_DB: "/preview/local-server.sqlite", BASED_TOKEN: "stored-in-vault", BASED_TAILNET: "0", NODE_COMPILE_CACHE: "/caches/server-code" });
  first.output?.(readyLine);
  await running;
  expect(await credentials).toEqual({ url: "http://127.0.0.1:47823", token: "stored-in-vault" });
  const restart = server.setTailnet(true);
  await vi.waitFor(() => expect(children).toHaveLength(2));
  expect(children[1]!.env.BASED_TAILNET).toBe("1");
  first.close?.({ code: 1 });
  children[1]!.output?.(readyLine);
  await restart;
  expect(server.getState().status).toBe("running");
});

it("rejects an unreachable server instead of handing invalid credentials to Mail", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
  const server = localServer();
  const running = server.setEnabled(true);
  await vi.waitFor(() => expect(children).toHaveLength(1));
  children[0]!.output?.(readyLine);
  await running;
  expect(server.getState().status).toBe("failed");
  expect(await server.syncConfig()).toBeUndefined();
});

const answering = () => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
async function running() {
  answering();
  const server = localServer();
  const up = server.setEnabled(true);
  await vi.waitFor(() => expect(children).toHaveLength(1));
  children[0]!.output?.(readyLine);
  await up;
  expect(server.getState().status).toBe("running");
  return server;
}

it("says Off only once the process has ended", async () => {
  const server = await running();
  let end!: () => void;
  shell.kill = async (e) => { end = e; };
  const off = server.setEnabled(false);
  await vi.waitFor(() => expect(children[0]!.kills).toBe(1));
  expect(server.getState()).toMatchObject({ status: "stopping", url: undefined });
  end();
  await off;
  expect(server.getState()).toMatchObject({ status: "off", error: undefined });
});

it("a process that won't end is said, not reported as off; its late end is noticed", async () => {
  const server = await running();
  vi.useFakeTimers();
  try {
    shell.kill = async () => { throw new Error("not permitted"); };
    const off = server.setEnabled(false);
    await vi.advanceTimersByTimeAsync(20_000);
    await off;
    expect(server.getState()).toMatchObject({ status: "stopping", error: expect.stringContaining("hasn't confirmed") });
    children[0]!.close?.({ code: null });
    expect(server.getState()).toMatchObject({ status: "off", error: undefined });
  } finally { vi.useRealTimers(); }
});

it("turning the server off wins over a restart that is still under way", async () => {
  const server = await running();
  let end!: () => void;
  shell.kill = async (e) => { end = e; };
  const restart = server.setICloud(true);
  await vi.waitFor(() => expect(children[0]!.kills).toBe(1));
  const off = server.setEnabled(false);
  end();
  await Promise.all([restart, off]);
  await new Promise((r) => setTimeout(r, 20));
  expect(children).toHaveLength(1);
  expect(server.getState()).toMatchObject({ status: "off", enabled: false, icloud: true });
});

it("a process created while the server is being turned off is ended too", async () => {
  answering();
  const server = localServer();
  let spawned!: () => void;
  shell.spawning = new Promise((r) => { spawned = r; });
  const up = server.setEnabled(true);
  await vi.waitFor(() => expect(children).toHaveLength(1));
  const off = server.setEnabled(false);
  expect(server.getState().status).toBe("stopping");
  spawned();
  await Promise.all([up, off]);
  expect(children[0]!.kills).toBeGreaterThan(0);
  expect(server.getState().status).toBe("off");
});

it("two changes in a row leave one server, with both settings", async () => {
  const server = await running();
  void server.setICloud(true);
  void server.setBackupDir("/Volumes/T7");
  await vi.waitFor(() => expect(children).toHaveLength(2));
  children[1]!.output?.(readyLine);
  await vi.waitFor(() => expect(server.getState().status).toBe("running"));
  expect(children).toHaveLength(2);
  expect(children[1]!.env).toMatchObject({ BASED_BACKUP_DIR: "/Volumes/T7", BASED_FOLDER_SYNC: expect.stringContaining("CloudDocs") });
});

it("a change that can't be saved is said, and forgotten once saving works again", async () => {
  const full = vi.fn(() => { throw new Error("QuotaExceededError"); });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: full });
  const server = localServer();
  await server.setEnabled(false);
  expect(full).toHaveBeenCalled();
  expect(server.getState()).toMatchObject({ enabled: false, unsaved: true });
  full.mockImplementation(() => undefined as never);
  await server.setEnabled(false);
  expect(server.getState().unsaved).toBe(false);
});

it("a given server address never gets the stored token", async () => {
  const server = localServer();
  server.testPatch({ status: "running", url: "http://127.0.0.1:1" });
  expect((await server.syncConfig())!.token).not.toBe("stored-in-vault");
  server.testPatch({ token: "t" });
  expect((await server.syncConfig())!.token).toBe("t");
});
